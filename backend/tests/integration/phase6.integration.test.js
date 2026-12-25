// Only the guarded integration runner should execute these synthetic fixtures.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const axios = require('axios');
const uploads = fs.mkdtempSync(path.join(os.tmpdir(), 'medcodeai-it-'));
process.env.MEDICAL_UPLOAD_DIR = uploads;
jest.mock('../../src/modules/coding/llm.service', () => ({
  analyze: jest.fn(), analyzePdf: jest.fn(), requestStructured: jest.fn(),
}));
const llm = require('../../src/modules/coding/llm.service');
const {
  app, prisma, request, createTracker, cleanupTracked, createSyntheticUser,
  loginUser, uniqueTag, disconnectPrisma,
} = require('./helpers');
const { pollBatch } = require('../../src/modules/claims/claim.worker');
const { assess, assertCompatible, readCatalog } = require('../../scripts/database-contract');

const tracker = createTracker();
const staff = {};
const tag = uniqueTag('phase6');
const code = `SYN-6-${tag.slice(-6).toUpperCase()}`;
const serviceDate = '2030-02-01';
const dashboard = `/dashboard/summary?startDate=${serviceDate}&endDate=${serviceDate}`;

function api(role, method, url, body) {
  const call = request(app)[method]('/api/v1' + url).set('Authorization', `Bearer ${staff[role].token}`);
  return body === undefined ? call : call.send(body);
}

beforeAll(async () => {
  assertCompatible(assess(await readCatalog(prisma, 'medcodeai_test')));
  for (const role of ['ADMIN', 'BILLING_SPECIALIST', 'REVIEWER', 'CODER']) {
    const { user, password } = await createSyntheticUser(tracker, role);
    const login = await loginUser(user.email, password);
    expect(login.status).toBe(200);
    staff[role] = { id: user.id, token: login.body.data.token };
  }
});

afterAll(async () => {
  try { await cleanupTracked(tracker); }
  finally {
    fs.rmSync(uploads, { recursive: true, force: true });
    await disconnectPrisma();
  }
});

test('chat ownership, durable fallback and one persisted retry with metadata-only audit', async () => {
  const session = (await api('CODER', 'post', '/chat/sessions', {}).expect(201)).body.data.session;
  tracker.chatSessionIds.push(session.id);
  const url = `/chat/sessions/${session.id}/messages`;
  const content = 'Explain SYN-CPT-001';
  await api('ADMIN', 'get', url).expect(404);
  await api('REVIEWER', 'post', url, { content }).expect(404);
  llm.requestStructured.mockRejectedValueOnce(new Error('mock timeout'))
    .mockResolvedValueOnce({ references: [0], guidance: 'VERIFY' });
  const first = (await api('CODER', 'post', url, { content }).expect(201)).body.data;
  expect(first.source).toBe('FALLBACK');
  const retry = { retryMessageId: first.userMessage.id };
  await api('BILLING_SPECIALIST', 'post', url, retry).expect(404);
  const second = (await api('CODER', 'post', url, retry).expect(200)).body.data;
  expect(second.assistantMessage.id).toBe(first.assistantMessage.id);
  expect(second.assistantMessage.content).toContain('[Synthetic fixture]');
  const history = (await api('CODER', 'get', url).expect(200)).body;
  expect(history.meta.total).toBe(2);
  expect(history.data.map(m => m.sender)).toEqual(['USER', 'ASSISTANT']);
  expect(await prisma.chatMessage.count({ where: { sessionId: session.id, sender: 'USER', content } })).toBe(1);
  const events = await prisma.auditLog.findMany({
    where: { entity: 'CHAT_SESSION', entityId: session.id, userId: staff.CODER.id }, orderBy: { id: 'asc' },
  });
  expect(events.map(e => e.action)).toEqual([
    'CHAT_SESSION_CREATED', 'CHAT_MESSAGE_SENT', 'CHAT_RESPONSE_UNAVAILABLE', 'CHAT_RESPONSE_SAVED',
  ]);
  expect(JSON.stringify(events)).not.toContain(content);
});

test('review, failed validation, revalidation, stale evidence, submission and scoped worker queue', async () => {
  const adminPost = async (url, body) => (await api('ADMIN', 'post', url, body).expect(201)).body.data;
  const billing = (method, url, body) => api('BILLING_SPECIALIST', method, url, body);
  const baseline = (await billing('get', dashboard).expect(200)).body.data;
  const payer = await adminPost('/payers', { name: `Synthetic ${tag}` });
  tracker.payerIds.push(payer.id);
  const plan = await adminPost('/payers/plans', { payerId: payer.id, name: 'Synthetic Basic', authRequired: false });
  tracker.insurancePlanIds.push(plan.id);
  await adminPost('/payers/cpt', { code, description: 'Synthetic procedure' });
  tracker.cptCodes.push(code);
  const amount = { payerId: payer.id, code, placeOfService: '11', geoArea: 'SYN', rate: '12.50', effectiveDate: serviceDate };
  const rate = await adminPost('/payers/rates', amount);
  tracker.rateReferenceIds.push(rate.id);
  const duplicate = await api('ADMIN', 'post', '/payers/rates', { ...amount, rate: '15.00' }).expect(409);
  expect(duplicate.body.error.code).toBe('RATE_CONFLICT');
  expect(await prisma.rateReference.count({ where: { payerId: payer.id } })).toBe(1);
  const edit = await adminPost('/payers/claim-edits', {
    ruleType: 'SYNTHETIC', codeA: code, action: 'REQUIRE_MODIFIER', modifierCode: 'SM1',
    effectiveDate: serviceDate, endDate: serviceDate,
  });
  tracker.claimEditRuleIds.push(edit.id);
  const encounter = await prisma.encounter.create({ data: {
    patientId: (await prisma.patient.findFirstOrThrow()).id,
    providerId: (await prisma.provider.findFirstOrThrow()).id,
    payerId: payer.id, planId: plan.id, encounterDate: new Date(serviceDate), placeOfService: '11',
  } });
  const encounterId = encounter.id;
  tracker.encounterIds.push(encounterId);
  const latest = `/validation/encounters/${encounterId}/latest`;
  await api('REVIEWER', 'get', latest).expect(403);
  await api('CODER', 'get', '/validation/encounters/0/latest').expect(400);
  expect((await billing('get', latest).expect(200)).body.data.outcome).toBeNull();
  const rawText = 'Synthetic diagnosis and synthetic procedure.';
  const record = (await api('CODER', 'post', '/records', {
    encounterId, fileName: 'fixture.txt', mimeType: 'text/plain', contentBase64: Buffer.from(rawText).toString('base64'),
  }).expect(201)).body.data.record;
  tracker.medicalRecordIds.push(record.id);
  const candidate = { supportingText: rawText, units: 1, description: 'Synthetic fixture', reason: 'Synthetic fixture' };
  llm.analyze.mockResolvedValueOnce({ model: 'synthetic', output: {
    clinical: { summary: rawText }, icd10: [{ ...candidate, code: 'SYN-ICD-001' }],
    cpt: [{ ...candidate, code, modifiers: ['SM1'] }], hcpcs: [],
  } });
  const analysis = (await api('CODER', 'post', `/coding/records/${record.id}/analyze`).expect(201)).body.data.analysis;
  expect(analysis.codingSuggestions).toHaveLength(2);
  const pending = (await billing('get', dashboard).expect(200)).body.data;
  expect(pending.totalEncounters).toBe(baseline.totalEncounters + 1);
  expect(pending.recordsAnalyzed).toBe(baseline.recordsAnalyzed + 1);
  expect(pending.pendingReviews).toBe(baseline.pendingReviews + 2);
  for (const item of analysis.codingSuggestions) {
    await api('REVIEWER', 'patch', `/coding/suggestions/${item.id}/review`, { status: 'ACCEPTED' }).expect(200);
  }
  async function validate() {
    // The unique local fixture code is outside v1. Exercise reviewed rule-only validation.
    const result = (await billing('post', '/validation/process-encounter', { encounterId }).expect(200)).body.data;
    expect(result.validation.mode).toBe('RULE_ONLY');
    expect(result.mlDenialRisk).toEqual({ status: 'UNAVAILABLE', reason: 'UNSUPPORTED_INPUT' });
    expect(axios.post).not.toHaveBeenCalled();
    if (result.validation.overallStatus === 'FAILED') return result;
    return (await billing('post', '/validation/process-encounter', {
      encounterId, reviewRunId: result.validation.runId,
    }).expect(200)).body.data;
  }
  const failed = await validate();
  const saved = await api('CODER', 'get', latest).expect(200);
  expect(saved.headers['cache-control']).toBe('no-store');
  expect(saved.body.data.outcome.validation).toEqual(failed.validation);
  expect(JSON.stringify(saved.body.data)).not.toMatch(/reviewedBy|mlEvidence|snapshotJson/);
  expect(failed.validation.overallStatus).toBe('FAILED');
  expect(failed.encounterStatus).toBe('CODING_IN_PROGRESS');
  expect(failed.denialRisks.some(r => r.riskLevel === 'HIGH')).toBe(true);
  await billing('post', '/validation/process-encounter', {
    encounterId, reviewRunId: failed.validation.runId,
  }).expect(409);
  const procedure = analysis.codingSuggestions.find(item => item.codeType === 'CPT');
  await api('REVIEWER', 'patch', `/coding/suggestions/${procedure.id}/modifiers/SM1/review`, { status: 'ACCEPTED' }).expect(200);
  expect((await billing('get', latest).expect(200)).body.data.staleReason).toBeTruthy();
  const passed = await validate();
  const fresh = (await api('ADMIN', 'get', latest).expect(200)).body.data;
  expect(fresh.staleReason).toBeNull();
  expect(fresh.outcome.validation.runId).toBe(passed.validation.runId);
  expect(fresh.outcome.reviewed).toBe(true);
  expect(passed.encounterStatus).toBe('VALIDATED');
  expect(passed.validation.overallStatus).toBe('PASSED');
  const runs = await prisma.validationRun.findMany({
    where: { encounterId }, orderBy: { id: 'asc' }, include: { results: true, denialRisks: true },
  });
  expect(runs.map(r => r.id)).toEqual([failed.validation.runId, passed.validation.runId]);
  for (const run of runs) {
    expect(run.results.length).toBeGreaterThan(0);
    expect(run.results.every(r => r.encounterId === encounterId && r.codingSnapshotHash === run.snapshotHash)).toBe(true);
    expect(run.denialRisks.length).toBeGreaterThan(0);
  }
  expect(runs[0].denialRisks.some(r => r.riskLevel === 'HIGH')).toBe(true);
  expect((await billing('get', dashboard).expect(200)).body.data.potentialDenialRisks).toBe(baseline.potentialDenialRisks);
  const policy = await adminPost('/payers/rules', {
    payerId: payer.id, planId: plan.id, ruleType: 'PRIOR_AUTH', ruleJson: { required: false }, effectiveDate: serviceDate,
  });
  tracker.payerRuleIds.push(policy.id);
  const formUrl = `/encounters/${encounterId}/claim-form`;
  const stale = await billing('get', formUrl).expect(409);
  expect(stale.body.error.code).toBe('VALIDATION_STALE');
  await validate();
  const { sourceVersion } = (await billing('get', formUrl).expect(200)).body.data;
  const { claim } = (await billing('post', `/encounters/${encounterId}/claims`, {
    sourceVersion, authorizationNumber: 'MOCK-REJECT',
  }).expect(201)).body.data;
  tracker.claimIds.push(claim.id);
  await billing('post', `/claims/${claim.id}/submit`, { confirmed: true, revision: claim.revision }).expect(200);
  const poll = () => pollBatch(staff.BILLING_SPECIALIST.id, undefined, claim.id);
  expect(await poll()).toEqual({ updated: 1, failed: 0 });
  expect(await poll()).toEqual({ updated: 1, failed: 0 });
  expect(await poll()).toEqual({ updated: 0, failed: 0 });
  const queue = await billing('get', `/claims/follow-up?encounterId=${encounterId}`).expect(200);
  expect(queue.body.data).toEqual([expect.objectContaining({
    id: claim.id, status: 'REJECTED', needsFollowUp: true, followUpDate: expect.any(String),
  })]);
  const event = await prisma.claimStatusHistory.findFirstOrThrow({ where: { claimId: claim.id, status: 'REJECTED' } });
  expect(await prisma.auditLog.count({ where: {
    userId: staff.BILLING_SPECIALIST.id, action: 'CLAIM_FOLLOW_UP_RECORDED',
    entity: 'CLAIM_STATUS_HISTORY', entityId: event.id, ipAddress: null,
  } })).toBe(1);
  const summary = (await billing('get', dashboard).expect(200)).body.data;
  expect(summary.claimsRequiringFollowUp).toBe(baseline.claimsRequiringFollowUp + 1);
  expect((await api('CODER', 'get', dashboard).expect(200)).body.data).not.toHaveProperty('claimsRequiringFollowUp');
});
