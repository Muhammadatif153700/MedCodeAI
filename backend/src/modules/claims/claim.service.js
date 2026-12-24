const HTTP = require('../../constants/httpStatus');
const ApiError = require('../../utils/ApiError');
const { prisma } = require('../../config/prisma');
const { AUDIT_ACTIONS: ACTION, AUDIT_ENTITIES: ENTITY } = require('../audit');
const { markClaimSubmitted } = require('../encounters');
const { transaction, audit, pageOf } = require('./workflow');
const { claimForm, fingerprint } = require('./encounter-data');
const payer = require('./mock-payer');

const needsAttention = Object.freeze(['PENDING_INFO', 'REJECTED']);
const latest = { orderBy: { id: 'desc' }, take: 1 };
const conflict = (code, message) => new ApiError(HTTP.CONFLICT, code, message);

function describe(row) {
  const { statusHistory, ...claim } = row;
  const current = statusHistory[0];
  return {
    ...claim, revision: current?.id ?? null,
    needsFollowUp: needsAttention.includes(claim.status),
    followUpDate: current?.followUpDate ?? null,
    lastChangedAt: current?.changedAt ?? null,
  };
}

async function get(id, tx = prisma) {
  const row = await tx.claim.findUnique({
    where: { id }, include: { statusHistory: { orderBy: { id: 'desc' } } },
  });
  if (!row) throw new ApiError(HTTP.NOT_FOUND, 'CLAIM_NOT_FOUND', 'Claim not found');
  return { ...describe(row), statusHistory: row.statusHistory.reverse() };
}

async function list({ page, limit, encounterId, status, needsFollowUp }) {
  const where = { encounterId, status };
  if (needsFollowUp !== undefined) {
    where.AND = { status: needsFollowUp ? { in: needsAttention } : { notIn: needsAttention } };
  }
  const [rows, total] = await prisma.$transaction([
    prisma.claim.findMany({
      where, orderBy: { id: 'desc' }, skip: (page - 1) * limit, take: limit,
      select: {
        id: true, encounterId: true, status: true, externalRef: true,
        submittedAt: true, submittedBy: true, statusHistory: latest,
      },
    }),
    prisma.claim.count({ where }),
  ], { isolationLevel: 'RepeatableRead' });
  return pageOf(rows.map(describe), total, page, limit);
}

async function current(tx, id, allowed, revision) {
  const row = await tx.claim.findUnique({ where: { id }, include: { statusHistory: latest } });
  if (!row) throw new ApiError(HTTP.NOT_FOUND, 'CLAIM_NOT_FOUND', 'Claim not found');
  if (!allowed.includes(row.status)) {
    throw conflict('INVALID_CLAIM_TRANSITION', 'This action is unavailable for the current status.');
  }
  const claim = describe(row);
  if (revision !== undefined && claim.revision !== revision) {
    throw conflict('STALE_CLAIM', 'The claim has changed. Review the latest version.');
  }
  return claim;
}

async function record(tx, actor, claimId, status, note, action = ACTION.CLAIM_STATUS_CHANGED) {
  const followUpDate = needsAttention.includes(status) ? new Date() : null;
  if (followUpDate) {
    followUpDate.setUTCHours(0, 0, 0, 0);
    followUpDate.setUTCDate(followUpDate.getUTCDate() + 2);
  }
  const event = await tx.claimStatusHistory.create({ data: { claimId, status, note, followUpDate } });
  await audit(tx, actor, action, ENTITY.CLAIM, claimId);
  if (followUpDate) {
    await audit(tx, actor, ACTION.CLAIM_FOLLOW_UP_RECORDED, ENTITY.CLAIM_STATUS_HISTORY, event.id);
  }
}

async function change(tx, actor, claim, data, note, action) {
  const result = await tx.claim.updateMany({
    where: { id: claim.id, status: claim.status }, data,
  });
  if (result.count !== 1) throw conflict('CONCURRENT_MODIFICATION', 'Refresh the claim and retry.');
  await record(tx, actor, claim.id, data.status, note, action);
}

async function reviewedForm(tx, encounterId, expected, submitted) {
  const { form, sourceVersion, missingFields } = await claimForm(tx, encounterId, submitted);
  if (missingFields.length) {
    throw new ApiError(HTTP.UNPROCESSABLE_ENTITY, 'INCOMPLETE_FORM', 'Required fields are missing.', missingFields);
  }
  if (sourceVersion !== expected) {
    throw conflict('STALE_FORM', 'Encounter inputs have changed. Review the auto-filled form again.');
  }
  return { form, sourceVersion };
}

function preview(encounterId) {
  return transaction(tx => claimForm(tx, encounterId));
}

function prepare(encounterId, { sourceVersion, ...edits }, actor) {
  return transaction(async tx => {
    const snapshot = await reviewedForm(tx, encounterId, sourceVersion, false);
    const existing = await tx.claim.findMany({ where: { encounterId }, take: 2 });
    if (existing.length > 1 || (existing.length &&
        (existing[0].status !== 'DRAFT' || existing[0].externalRef || existing[0].submittedAt))) {
      throw conflict('CLAIM_EXISTS', 'Open the existing claim for this encounter.');
    }
    const formDataJson = { ...snapshot, ...edits };
    let claim = existing[0];
    if (!claim) {
      claim = await tx.claim.create({ data: { encounterId, formDataJson, status: 'DRAFT' } });
      await record(tx, actor, claim.id, 'DRAFT', 'Created from encounter', ACTION.CLAIM_CREATED);
    }
    await change(tx, actor, claim, { status: 'VALIDATED', formDataJson }, 'Validation checked');
    await change(tx, actor, { ...claim, status: 'VALIDATED' }, { status: 'READY' }, 'Ready for confirmation');
    return { claim: await get(claim.id, tx), created: !existing.length };
  });
}

function edit(id, { revision, sourceVersion, ...edits }, actor) {
  return transaction(async tx => {
    const claim = await current(tx, id, ['READY', 'REJECTED', 'CORRECTED', 'PENDING_INFO'], revision);
    const snapshot = await reviewedForm(tx, claim.encounterId, sourceVersion, claim.status !== 'READY');
    // Reopening a changed form must not silently reuse the old code checks.
    const previous = claim.formDataJson.form;
    const previousRunId = previous.validationRun?.id ?? null;
    const currentRunId = snapshot.form.validationRun?.id ?? null;
    if (
      fingerprint(previous.codes) !== fingerprint(snapshot.form.codes) &&
      previousRunId !== null &&
      (!currentRunId || currentRunId <= previousRunId)
    ) {
      throw conflict('REVALIDATION_REQUIRED', 'Revalidate the changed codes before editing this claim.');
    }
    const formDataJson = { ...claim.formDataJson, ...snapshot, ...edits };
    let status = claim.status;
    if (status === 'REJECTED') {
      if (!edits.authorizationNumber || edits.authorizationNumber === claim.formDataJson.authorizationNumber) {
        throw new ApiError(HTTP.BAD_REQUEST, 'CORRECTION_REQUIRED', 'Correct the rejected authorization number.');
      }
      status = 'CORRECTED';
    }
    if (status === 'PENDING_INFO') {
      if (!edits.authorizationNumber) {
        throw new ApiError(HTTP.BAD_REQUEST, 'AUTHORIZATION_REQUIRED', 'Supply the requested authorization number.');
      }
      status = 'IN_PROCESS';
    }
    await change(tx, actor, claim, { status, formDataJson }, 'Billing information updated');
    return get(id, tx);
  });
}

// The mock is synchronous and local, so there is no external I/O inside this
// transaction. A future real clearinghouse will need a durable outbox.
function submit(id, { confirmed, revision }, actor) {
  if (confirmed !== true) {
    throw new ApiError(HTTP.BAD_REQUEST, 'CONFIRMATION_REQUIRED', 'Confirm the reviewed claim.');
  }
  return transaction(async tx => {
    const claim = await current(tx, id, ['READY', 'CORRECTED'], revision);
    const retry = claim.status === 'CORRECTED';
    const snapshot = await reviewedForm(tx, claim.encounterId, claim.formDataJson.sourceVersion, retry);
    const formDataJson = { ...claim.formDataJson, ...snapshot };
    let externalRef;
    try {
      externalRef = payer.submit({ ...claim, formDataJson }).externalRef;
      if (!/^MOCK-\d+-\d+$/.test(externalRef)) throw new Error('Invalid receipt');
    } catch {
      throw new ApiError(HTTP.BAD_GATEWAY, 'PAYER_UNAVAILABLE', 'Submission failed. Retry this claim.');
    }
    await change(tx, actor, claim, {
      status: retry ? 'RESUBMITTED' : 'SUBMITTED', externalRef, submittedBy: actor.userId,
      submittedAt: new Date(), formDataJson,
    }, `Mock payer receipt ${externalRef}`, ACTION.CLAIM_SUBMITTED);
    if (!retry) await markClaimSubmitted(claim.encounterId, actor, { tx });
    return get(id, tx);
  });
}

function poll(id, actor, expectedStatus) {
  return transaction(async tx => {
    const claim = await current(tx, id, Object.keys(payer.transitions));
    if (expectedStatus && claim.status !== expectedStatus) return null;
    if (!claim.externalRef?.startsWith('MOCK-')) {
      throw conflict('MOCK_RECEIPT_REQUIRED', 'A mock payer receipt is required.');
    }
    let status;
    try {
      status = payer.checkStatus(claim);
      if (status === claim.status) return expectedStatus ? null : get(id, tx);
      if (!payer.transitions[claim.status].includes(status)) throw new Error('Invalid payer state');
    } catch {
      throw new ApiError(HTTP.BAD_GATEWAY, 'PAYER_UNAVAILABLE', 'Status check failed. Retry later.');
    }
    const notes = {
      PENDING_INFO: 'Provide the prior authorization number',
      REJECTED: 'Correct the authorization number and resubmit',
      DENIED: 'Mock payer denied the claim',
    };
    await change(tx, actor, claim, { status }, notes[status] || 'Mock payer status update');
    if (expectedStatus) return { id, status };
    return get(id, tx);
  });
}

function appeal(id, { revision, reason }, actor) {
  return transaction(async tx => {
    const claim = await current(tx, id, ['DENIED'], revision);
    const encounter = await tx.encounter.findUnique({ where: { id: claim.encounterId }, select: { status: true } });
    if (encounter.status !== 'CLAIM_SUBMITTED' || !claim.externalRef?.startsWith('MOCK-')) {
      throw conflict('APPEAL_UNAVAILABLE', 'Appeals require an open submitted encounter and mock receipt.');
    }
    await change(tx, actor, claim, { status: 'APPEALED' }, reason);
    return get(id, tx);
  });
}

module.exports = { preview, prepare, edit, submit, poll, appeal, get, list, needsAttention };
