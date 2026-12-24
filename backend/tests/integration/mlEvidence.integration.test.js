// The guarded integration setup replaces Axios only. All evidence and gates use PostgreSQL.
const axios = require('axios');
const {
  app, request, prisma, disconnectPrisma, createTracker, cleanupTracked,
  createSyntheticUser, loginUser, uniqueTag,
} = require('./helpers');
const { AuditService } = require('../../src/modules/audit');
const { getValidationFreshness } = require('../../src/modules/validation/validation.snapshot');
const tracker = createTracker();
const staff = {};
const path = '/api/v1/validation/process-encounter';
const finding = {
  issue_type: 'RATE_COVERAGE', severity: 'WARNING',
  explanation: 'Synthetic missing rate.', recommended_action: 'Review the rate.',
};
const compatibility = { status: 200, data: {
  model_version: 'integration-compatibility', schema_version: '1.0', findings: [finding],
} };
const risk = { status: 200, data: {
  model_version: 'integration-risk', schema_version: '1.0', denial_probability: 0.37289245271365057,
  risk_level: 'HIGH', contributing_factors: ['RATE_COVERAGE'], recommended_actions: ['Review the rate.'],
} };

function validate(encounterId, role = 'CODER', reviewRunId) {
  return request(app).post(path).set('Authorization', `Bearer ${staff[role].token}`)
    .send({ encounterId, reviewRunId });
}

async function fixture() {
  const plan = await prisma.insurancePlan.findFirstOrThrow({ where: { authRequired: false } });
  const encounter = await prisma.encounter.create({ data: {
    patientId: (await prisma.patient.findFirstOrThrow()).id,
    providerId: (await prisma.provider.findFirstOrThrow()).id,
    payerId: plan.payerId, planId: plan.id, encounterDate: new Date('2026-12-01'),
    status: 'CODING_IN_PROGRESS', placeOfService: '11',
  } });
  tracker.encounterIds.push(encounter.id);
  const record = await prisma.medicalRecord.create({ data: {
    encounterId: encounter.id, uploadedBy: staff.CODER.id, status: 'ANALYZED',
    filePath: `synthetic/${uniqueTag('evidence')}.txt`, fileType: 'text/plain',
  } });
  tracker.medicalRecordIds.push(record.id);
  const analysis = await prisma.aiAnalysis.create({ data: {
    recordId: record.id, runBy: staff.CODER.id, modelName: 'fixture', extractedJson: {}, status: 'ANALYZED',
    codingSuggestions: { create: {
      codeType: 'ICD10', icd10Code: 'SYN-ICD-001', description: 'Fixture', units: 1,
      reason: 'Synthetic check', supportingText: 'Synthetic', reviewStatus: 'ACCEPTED', reviewedBy: staff.REVIEWER.id,
    } },
  } });
  tracker.aiAnalysisIds.push(analysis.id);
  return encounter.id;
}

beforeAll(async () => {
  for (const role of ['ADMIN', 'CODER', 'REVIEWER', 'BILLING_SPECIALIST']) {
    const { user, password } = await createSyntheticUser(tracker, role);
    const login = await loginUser(user.email, password);
    expect(login.status).toBe(200);
    staff[role] = { id: user.id, token: login.body.data.token };
  }
}, 120000);

afterAll(async () => {
  try { await cleanupTracked(tracker); } finally { await disconnectPrisma(); }
}, 120000);

afterEach(() => {
  jest.restoreAllMocks();
  axios.post.mockReset().mockRejectedValue(new Error('No synthetic ML response'));
});

test('scoped evidence, role checks, stale acknowledgment and one audited administrator review', async () => {
  const id = await fixture();
  axios.post.mockResolvedValueOnce(compatibility).mockResolvedValueOnce(risk);
  const data = (await validate(id).expect(200)).body.data;
  expect(data.lifecycleUpdated).toBe(false);
  const runId = data.validation.runId;
  const run = await prisma.validationRun.findUniqueOrThrow({
    where: { id: runId }, include: { results: true, denialRisks: true },
  });
  expect(run.mlEvidence.compatibility.findings).toEqual([finding]);
  expect(run.mlEvidence.risk).toEqual({ ...risk.data, status: 'AVAILABLE' });
  for (const rows of [run.results, run.denialRisks]) {
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every(r => r.runId === runId && r.encounterId === id)).toBe(true);
  }
  expect((await getValidationFreshness(prisma, id)).state).toBe('INCOMPLETE');
  await validate(id, 'CODER', runId).expect(403);
  await validate(id, 'REVIEWER', runId).expect(403);
  const reviewed = (await validate(id, 'ADMIN', runId).expect(200)).body.data;
  expect(reviewed.encounterStatus).toBe('VALIDATED');
  expect(reviewed.mlDenialRisk.risk_level).toBe('HIGH');
  expect(reviewed.mlDenialRisk.denial_probability).toBe(risk.data.denial_probability);
  const [persisted] = await prisma.$queryRaw`
    SELECT ml_evidence -> 'risk' ->> 'denial_probability' AS probability
    FROM validation_runs WHERE id = ${runId}`;
  expect(persisted.probability).toBe(String(risk.data.denial_probability));
  await validate(id, 'ADMIN', runId).expect(409);
  const audits = await prisma.auditLog.findMany({
    where: { entity: 'VALIDATION_RUN', entityId: runId }, orderBy: { id: 'asc' },
  });
  expect(audits.map(a => a.action)).toEqual(['ML_VALIDATION_COMPLETED', 'ML_RISK_COMPLETED', 'ML_EVIDENCE_REVIEWED']);
  expect(audits.at(-1).userId).toBe(staff.ADMIN.id);
  await prisma.encounter.update({ where: { id }, data: { placeOfService: '22' } });
  expect((await getValidationFreshness(prisma, id)).state).toBe('STALE');
  await validate(id, 'BILLING_SPECIALIST', runId).expect(409);
}, 120000);

test('rule-only and independent risk outage retain distinct evidence; billing review preserves absence', async () => {
  const id = await fixture();
  axios.post.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'));
  const first = (await validate(id).expect(200)).body.data;
  expect(first.validation.mode).toBe('RULE_ONLY');
  expect(first.warnings[0].code).toBe('RULE_ONLY');
  axios.post.mockResolvedValueOnce(compatibility).mockRejectedValueOnce({ code: 'ETIMEDOUT' });
  const second = (await validate(id).expect(200)).body.data;
  expect(second.validation.mode).toBe('RULES_AND_ML');
  await validate(id, 'ADMIN', first.validation.runId).expect(409);
  const reviewed = (await validate(id, 'BILLING_SPECIALIST', second.validation.runId).expect(200)).body.data;
  expect(reviewed.encounterStatus).toBe('VALIDATED');
  const rows = await prisma.validationRun.findMany({ where: { encounterId: id }, orderBy: { id: 'asc' } });
  expect(rows).toHaveLength(2);
  expect(rows[0].mlEvidence.risk).toEqual({ status: 'UNAVAILABLE', reason: 'SERVICE_UNAVAILABLE' });
  expect(rows[1].mlEvidence.risk).toEqual({ status: 'UNAVAILABLE', reason: 'TIMEOUT' });
  expect(rows[1].mlEvidence.reviewedBy).toBe(staff.BILLING_SPECIALIST.id);
  expect(rows[1].mlEvidence.compatibility.findings).toEqual([finding]);
}, 120000);

test('late risk after concurrent encounter mutation leaves the committed run pending and ineligible', async () => {
  const id = await fixture();
  axios.post.mockResolvedValueOnce(compatibility).mockImplementationOnce(async () => {
    await prisma.encounter.update({ where: { id }, data: { placeOfService: '23' } });
    return risk;
  });
  await validate(id).expect(409);
  const run = await prisma.validationRun.findFirstOrThrow({ where: { encounterId: id } });
  expect(run.mlEvidence.risk).toEqual({ status: 'PENDING' });
  expect((await getValidationFreshness(prisma, id)).state).toBe('STALE');
  expect(await prisma.auditLog.count({ where: {
    entity: 'VALIDATION_RUN', entityId: run.id, action: 'ML_RISK_COMPLETED',
  } })).toBe(0);
}, 120000);

test('failure of the ML audit rolls back the first transaction including deterministic rows and audits', async () => {
  const id = await fixture();
  axios.post.mockResolvedValueOnce(compatibility);
  const log = AuditService.log.bind(AuditService);
  jest.spyOn(AuditService, 'log').mockImplementation((entry, options) =>
    log(entry.action === 'ML_VALIDATION_COMPLETED' ? { ...entry, userId: null } : entry, options));
  await validate(id).expect(400);
  for (const table of ['validationRun', 'validationResult', 'denialRisk']) {
    expect(await prisma[table].count({ where: { encounterId: id } })).toBe(0);
  }
  expect(await prisma.auditLog.count({ where: {
    entity: 'ENCOUNTER', entityId: id, action: 'CLAIM_VALIDATED',
  } })).toBe(0);
  expect(axios.post).toHaveBeenCalledTimes(1);
}, 120000);
