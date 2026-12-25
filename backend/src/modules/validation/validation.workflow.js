const { prisma } = require('../../config/prisma');
const HTTP = require('../../constants/httpStatus');
const { ROLES } = require('../../constants/roles');
const ApiError = require('../../utils/ApiError');
const { AuditService, AUDIT_ACTIONS: ACTION, AUDIT_ENTITIES: ENTITY } = require('../audit');
const { markValidated } = require('../encounters');
const { getLatestValidationRun, loadCurrentValidationSnapshot } = require('./validation.snapshot');
const { validateClaim, analyzeDenialRisk } = require('./validation.service');
const { context, sameIndicators } = require('./validation.context');
const { infer, project, evidenceSchema, needsReview } = require('./validation.ml');

function conflict() {
  throw new ApiError(HTTP.CONFLICT, 'CONCURRENT_MODIFICATION',
    'Validation inputs or latest run changed. Repeat validation before billing.');
}

async function transaction(fn) {
  try {
    return await prisma.$transaction(fn, { isolationLevel: 'Serializable', timeout: 30000 });
  } catch (err) {
    if (err.code === 'P2034') conflict();
    throw err;
  }
}

function audit(tx, actor, action, entityId, entity = ENTITY.VALIDATION_RUN) {
  return AuditService.log({
    userId: actor.userId, ipAddress: actor.ipAddress, action, entity, entityId,
  }, { tx });
}

async function latestId(db, encounterId) {
  const last = await db.validationRun.findFirst({
    where: { encounterId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true },
  });
  return last?.id ?? null;
}

async function start(encounterId, placeOfService, actor) {
  const previousId = await latestId(prisma, encounterId);
  const before = await loadCurrentValidationSnapshot(prisma, encounterId);
  if (placeOfService && placeOfService !== before.encounter.placeOfService) {
    throw new ApiError(HTTP.CONFLICT, 'PLACE_OF_SERVICE_MISMATCH',
      'Use the saved encounter place of service or update the encounter before validation.');
  }
  const { indicators } = await context(prisma, before);
  const input = project(before, indicators);
  const compatibility = await infer('validate', input);
  const available = compatibility.status === 'AVAILABLE';
  const mlEvidence = evidenceSchema.parse({
    version: 1, mode: available ? 'RULES_AND_ML' : 'RULE_ONLY',
    indicators, compatibility, risk: { status: 'PENDING' }, reviewedBy: null,
  });

  // UC-20 commits even if UC-21 never completes. PENDING cannot satisfy a claim gate.
  const runId = await transaction(async tx => {
    const current = await loadCurrentValidationSnapshot(tx, encounterId);
    if (current.snapshotHash !== before.snapshotHash || current.encounterStatus !== before.encounterStatus ||
        await latestId(tx, encounterId) !== previousId) conflict();
    const checked = await context(tx, current);
    if (!sameIndicators(indicators, checked.indicators)) conflict();

    const validation = await validateClaim(encounterId, null, tx, { current, mlEvidence });
    const risks = await analyzeDenialRisk(encounterId, validation.overallStatus, null, tx, {
      runId: validation.runId, snapshot: validation.snapshot,
      validationResults: validation.results, estimate: checked.estimate,
    });
    await audit(tx, actor, ACTION.CLAIM_VALIDATED, encounterId, ENTITY.ENCOUNTER);
    await audit(tx, actor, available ? ACTION.ML_VALIDATION_COMPLETED : ACTION.ML_VALIDATION_RULE_ONLY,
      validation.runId);
    for (const risk of risks) {
      await audit(tx, actor, ACTION.DENIAL_RISK_ASSESSED, risk.id, ENTITY.DENIAL_RISK);
    }
    return validation.runId;
  });

  const risk = await infer('denial-risk', input);
  return finish(encounterId, runId, actor, { risk, before });
}

// The review operation acknowledges existing evidence only. It cannot supply or
// replace a prediction, resolve pending coding, or override mandatory rules.
async function finish(encounterId, runId, actor, prediction) {
  return transaction(async tx => {
    const run = await getLatestValidationRun(tx, encounterId);
    if (run?.id !== runId) conflict();
    const current = await loadCurrentValidationSnapshot(tx, encounterId);
    const parsed = evidenceSchema.safeParse(run.mlEvidence);
    if (!parsed.success || run.snapshotHash !== current.snapshotHash) conflict();
    const evidence = parsed.data;
    const { estimate, indicators } = await context(tx, current);
    if (!sameIndicators(evidence.indicators, indicators)) conflict();
    const eligible = run.results.length > 0 && ['PASSED', 'WARNING'].includes(run.overallStatus) &&
      !run.results.some(r => r.status === 'FAILED') && !run.denialRisks.some(r => r.riskLevel === 'HIGH') &&
      current.approvedItems.length > 0 && !current.pendingReview;
    let action;
    if (prediction) {
      if (evidence.risk.status !== 'PENDING' ||
          current.encounterStatus !== prediction.before.encounterStatus ||
          current.snapshotHash !== prediction.before.snapshotHash) conflict();
      evidence.risk = prediction.risk;
      action = evidence.risk.status === 'AVAILABLE' ? ACTION.ML_RISK_COMPLETED : ACTION.ML_RISK_UNAVAILABLE;
    } else {
      if (evidence.risk.status === 'PENDING' || !needsReview(evidence) || !eligible ||
          !['CODING_IN_PROGRESS', 'VALIDATED'].includes(current.encounterStatus)) conflict();
      evidence.reviewedBy = actor.userId;
      action = ACTION.ML_EVIDENCE_REVIEWED;
    }
    // Prisma 6 can round JSON numbers during object serialization. Bind JSON text
    // for both sides of the compare-and-set so review preserves the exact prediction.
    const next = JSON.stringify(evidenceSchema.parse(evidence));
    const changed = await tx.$executeRaw`
      UPDATE "validation_runs" SET "ml_evidence" = ${next}::jsonb
      WHERE "id" = ${runId} AND "encounter_id" = ${encounterId}
        AND "snapshot_hash" = ${current.snapshotHash}
        AND "ml_evidence" = ${JSON.stringify(run.mlEvidence)}::jsonb`;
    if (changed !== 1) conflict();
    await audit(tx, actor, action, runId);

    const reviewRequired = needsReview(evidence);
    let encounterStatus = current.encounterStatus;
    const lifecycleUpdated = eligible && !reviewRequired && encounterStatus === 'CODING_IN_PROGRESS';
    if (lifecycleUpdated) encounterStatus = (await markValidated(encounterId, actor, { tx })).status;
    return outcome(run, evidence, estimate, encounterStatus, lifecycleUpdated);
  });
}

// Reuse the public projection. Never send the stored snapshot, reviewer ID or
// model inputs. Read rules, coding, prices and the latest run in one snapshot.
function latestEvidence(encounterId) {
  return transaction(async tx => {
    const current = await loadCurrentValidationSnapshot(tx, encounterId);
    const run = await getLatestValidationRun(tx, encounterId);
    if (!run) return { outcome: null, staleReason: null };
    const parsed = evidenceSchema.safeParse(run.mlEvidence);
    if (!parsed.success || !run.results.length) {
      return { outcome: null, staleReason: 'Incomplete validation evidence. Run validation again.' };
    }
    const { indicators, estimate } = await context(tx, current);
    const stale = run.snapshotHash !== current.snapshotHash || !sameIndicators(parsed.data.indicators, indicators);
    return {
      outcome: outcome(run, parsed.data, stale ? null : estimate, current.encounterStatus, false),
      staleReason: stale ? 'Validation inputs changed.' : null,
      savedAt: run.createdAt,
    };
  });
}

function outcome(run, evidence, estimate, encounterStatus, lifecycleUpdated) {
    const runId = run.id;
    const reviewRequired = needsReview(evidence);
    const warnings = [];
    if (evidence.mode === 'RULE_ONLY') warnings.push({
      code: 'RULE_ONLY', reason: evidence.compatibility.reason,
      message: 'Compatibility inference unavailable. Only deterministic checks were performed.',
    });
    if (evidence.risk.status === 'UNAVAILABLE') warnings.push({
      code: 'RISK_UNAVAILABLE', reason: evidence.risk.reason,
      message: 'Denial prediction unavailable. Deterministic risks are separate.',
    });
    if (reviewRequired) warnings.push({
      code: 'ML_REVIEW_REQUIRED', message: 'Review the advisory findings or unavailable predictions before billing.',
    });
    return {
      validation: {
        runId, snapshotHash: run.snapshotHash, modelVersion: run.modelVersion,
        overallStatus: run.overallStatus, mode: evidence.mode,
        results: run.results.map(({ id, ruleType, status, message, modelVersion }) =>
          ({ id, runId, ruleType, status, message, modelVersion, source: 'DETERMINISTIC' })),
      },
      denialRisks: run.denialRisks.map(({ id, issue, riskLevel, recommendedAction }) =>
        ({ id, runId, issue, riskLevel, recommendedAction, source: 'DETERMINISTIC' })),
      mlSuggestions: evidence.compatibility, mlDenialRisk: evidence.risk,
      reviewRequired, reviewed: evidence.reviewedBy !== null, warnings,
      financialEstimate: estimate, encounterStatus, lifecycleUpdated,
    };
}

async function processEncounter({ encounterId, placeOfService, reviewRunId }, actor) {
  if (!reviewRunId) return start(encounterId, placeOfService, actor);
  if (![ROLES.ADMIN, ROLES.BILLING_SPECIALIST].includes(actor.role)) {
    throw new ApiError(HTTP.FORBIDDEN, 'FORBIDDEN', 'Billing or administrator review required.');
  }
  return finish(encounterId, reviewRunId, actor);
}

module.exports = { processEncounter, latestEvidence };
