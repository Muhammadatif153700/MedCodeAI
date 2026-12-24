process.env.JWT_SECRET =
  process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 32
    ? process.env.JWT_SECRET
    : 'kan6-compatibility-test-jwt-secret-32chars';
process.env.ML_API_URL = 'http://localhost:8000/predict';
process.env.ML_SERVICE_TOKEN = require('node:crypto').randomBytes(32).toString('hex');

const request = require('supertest');
const axios = require('axios');

jest.mock('axios');

const mockPrisma = {
  user: { findUnique: jest.fn() },
  auditLog: { create: jest.fn() },
  icd10Code: { findMany: jest.fn(), create: jest.fn() },
  cptCode: { findMany: jest.fn(), create: jest.fn() },
  modifier: { findMany: jest.fn() },
  payerRule: { findMany: jest.fn(), create: jest.fn() },
  claimEditRule: { findMany: jest.fn() },
  rateReference: { findMany: jest.fn(), create: jest.fn(), findFirst: jest.fn() },
  encounter: { findUnique: jest.fn(), updateMany: jest.fn() },
  medicalRecord: { findFirst: jest.fn().mockResolvedValue({ id: 42 }) },
  validationRun: { findFirst: jest.fn().mockResolvedValue(null) },
  validationResult: { create: jest.fn(), count: jest.fn() },
  denialRisk: { create: jest.fn() },
  codingSuggestion: { count: jest.fn(), findMany: jest.fn() },
  $transaction: jest.fn(),
  $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
};

jest.mock('../src/config/prisma', () => ({
  prisma: mockPrisma,
  checkDatabaseHealth: jest.fn().mockResolvedValue(true),
  disconnectPrisma: jest.fn().mockResolvedValue(undefined),
}));

const { validateEnv } = require('../src/config/env');
const { signAccessToken } = require('../src/modules/auth/jwt.util');
const app = require('../src/app');

function mockUserAuth(roleName, id = 1) {
  mockPrisma.user.findUnique.mockResolvedValueOnce({
    id,
    name: `Test ${roleName}`,
    email: `${roleName.toLowerCase()}@medcodeai.test`,
    isActive: true,
    accountStatus: 'APPROVED',
    tokenVersion: 0,
    role: { id: 1, name: roleName },
  });
  return signAccessToken({ userId: id, tokenVersion: 0 });
}

describe('KAN-6 Compatibility & Integration Repairs (Mocked)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.rateReference.findMany.mockReset();
    mockPrisma.$transaction.mockReset();
    axios.post.mockReset();
    process.env.ML_API_URL = '';
  });

  test('Express app starts, /health and /health/db return 200, and ML_API_URL is optional & validated', () => {
    expect(() => validateEnv({})).not.toThrow();
    expect(() => validateEnv({ ML_API_URL: 'http://localhost:8000/predict' })).not.toThrow();
    expect(() => validateEnv({ ML_API_URL: 'not-a-url' })).toThrow(/ML_API_URL/);
    expect(() => validateEnv({ ML_API_URL: 'http://remote.invalid' })).toThrow(/ML_API_URL/);
    expect(() => validateEnv({ ML_API_URL: 'https://remote.invalid/?key=invalid' })).toThrow(/ML_API_URL/);
    expect(() => validateEnv({ ML_SERVICE_TOKEN: 'short' })).toThrow(/ML_SERVICE_TOKEN/);
    expect(() => validateEnv({ ML_API_TIMEOUT_MS: '0' })).toThrow(/ML_API_TIMEOUT_MS/);

    return Promise.all([
      request(app).get('/api/v1/health').expect(200),
      request(app).get('/api/v1/health/db').expect(200),
    ]);
  });

  test('KAN-6 routes enforce authentication and variadic RBAC permissions', async () => {
    expect((await request(app).get('/api/v1/payers/icd10')).status).toBe(401);
    expect(
      (
        await request(app)
          .get('/api/v1/payers/icd10')
          .set('Authorization', 'Bearer invalid.jwt.token')
      ).status
    ).toBe(401);

    // CODER allowed on GET /payers/icd10, forbidden on POST /payers/icd10 (ADMIN only)
    const coderToken = mockUserAuth('CODER', 2);
    mockPrisma.icd10Code.findMany.mockResolvedValueOnce([{ code: 'I10', description: 'HTN' }]);
    const coderGet = await request(app)
      .get('/api/v1/payers/icd10')
      .set('Authorization', `Bearer ${coderToken}`);
    expect(coderGet.status).toBe(200);

    const coderPostToken = mockUserAuth('CODER', 2);
    const coderPost = await request(app)
      .post('/api/v1/payers/icd10')
      .set('Authorization', `Bearer ${coderPostToken}`)
      .send({ code: 'E11', description: 'T2DM' });
    expect(coderPost.status).toBe(403);

    // REVIEWER forbidden on GET /payers/rates
    const revToken = mockUserAuth('REVIEWER', 3);
    const revRates = await request(app)
      .get('/api/v1/payers/rates')
      .set('Authorization', `Bearer ${revToken}`);
    expect(revRates.status).toBe(403);

    // BILLING_SPECIALIST allowed on GET /payers/rates
    const billingToken = mockUserAuth('BILLING_SPECIALIST', 4);
    mockPrisma.rateReference.findMany.mockResolvedValueOnce([]);
    const billRates = await request(app)
      .get('/api/v1/payers/rates')
      .set('Authorization', `Bearer ${billingToken}`);
    expect(billRates.status).toBe(200);
  });

  test('Payers mutations validate input, persist atomic AuditService logs, and roll back on audit failure', async () => {
    const adminToken = mockUserAuth('ADMIN', 1);
    const badReq = await request(app)
      .post('/api/v1/payers/icd10')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: '' });
    expect(badReq.status).toBe(400);

    // createIcd10Code logs CODE_LIBRARY_UPDATED with entityId: null
    const adminToken2 = mockUserAuth('ADMIN', 1);
    const auditCreateMock = jest.fn().mockResolvedValueOnce({ id: 10 });
    mockPrisma.$transaction.mockImplementationOnce(async (fn) =>
      fn({
        icd10Code: { create: jest.fn().mockResolvedValueOnce({ code: 'J06', description: 'URI' }) },
        auditLog: { create: auditCreateMock },
      })
    );
    const okIcd = await request(app)
      .post('/api/v1/payers/icd10')
      .set('Authorization', `Bearer ${adminToken2}`)
      .send({ code: 'J06', description: 'URI' });
    expect(okIcd.status).toBe(201);
    expect(auditCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 1,
          action: 'CODE_LIBRARY_UPDATED',
          entity: 'CODE_LIBRARY',
          entityId: null,
        }),
      })
    );

    // Transaction rollback when audit fails on createPayerRule
    const adminToken3 = mockUserAuth('ADMIN', 1);
    mockPrisma.$transaction.mockImplementationOnce(async (fn) =>
      fn({
        payer: { findUnique: jest.fn().mockResolvedValueOnce({ id: 1, name: 'Demo Payer' }) },
        payerRule: { create: jest.fn().mockResolvedValueOnce({ id: 55 }) },
        auditLog: { create: jest.fn().mockRejectedValueOnce(new Error('Audit write failed')) },
      })
    );
    const failRule = await request(app)
      .post('/api/v1/payers/rules')
      .set('Authorization', `Bearer ${adminToken3}`)
      .send({
        payerId: 1,
        ruleType: 'PRIOR_AUTH',
        ruleJson: { required: true },
        effectiveDate: '2026-01-01',
      });
    expect(failRule.status).toBe(500);
    expect(failRule.body.error.code).toBe('AUDIT_LOG_FAILED');
  });

  function makeEncounter(overrides = {}) {
    return {
      id: 10, patientId: 1, providerId: 1, payerId: 1, planId: 1,
      encounterDate: new Date('2026-10-01T00:00:00.000Z'),
      placeOfService: '11', status: 'CODING_IN_PROGRESS',
      patient: { id: 1 }, provider: { id: 1 },
      payer: { id: 1, name: 'Demo Payer' },
      plan: { id: 1, payerId: 1, name: 'Standard Plan', authRequired: false },
      ...overrides,
    };
  }

  function makeSuggestion(id, codeType, code, reviewStatus = 'ACCEPTED', modifiers = []) {
    return {
      id,
      codeType,
      icd10Code: codeType === 'ICD10' ? code : null,
      cptCode: codeType === 'CPT' ? code : null,
      hcpcsCode: codeType === 'HCPCS' ? code : null,
      units: 1,
      reviewStatus,
      modifiers,
    };
  }

  function mockPreflight(encounter, suggestions, claimEditRules = [], payerRules = []) {
    mockPrisma.encounter.findUnique.mockResolvedValueOnce(encounter);
    mockPrisma.codingSuggestion.findMany.mockResolvedValueOnce(suggestions);
    mockPrisma.payerRule.findMany.mockResolvedValueOnce(payerRules);
    mockPrisma.claimEditRule.findMany.mockResolvedValueOnce(claimEditRules);
  }

  function makeProcessTx({
    encounter = makeEncounter(),
    suggestions = [],
    claimEditRules = [],
    payerRules = [],
    rates = [],
  } = {}) {
    let currentStatus = encounter.status;
    let runSeq = 1;
    const runs = [];
    const results = [];
    const risks = [];
    return {
      encounter: {
        findUnique: jest.fn(async () => ({ ...encounter, status: currentStatus })),
        updateMany: jest.fn(async ({ where, data }) => {
          if (where && where.status && where.status !== currentStatus) return { count: 0 };
          currentStatus = data.status ?? currentStatus;
          return { count: 1 };
        }),
      },
      codingSuggestion: { findMany: jest.fn().mockResolvedValue(suggestions) },
      medicalRecord: { findFirst: jest.fn().mockResolvedValue({ id: 42 }) },
      payerRule: { findMany: jest.fn().mockResolvedValue(payerRules) },
      claimEditRule: { findMany: jest.fn().mockResolvedValue(claimEditRules) },
      $executeRaw: jest.fn(async (_sql, next, id, encounterId, hash, previous) => {
        const run = runs.find(row => row.id === id && row.encounterId === encounterId && row.snapshotHash === hash);
        if (!run) return 0;
        expect(JSON.parse(previous)).toEqual(run.mlEvidence);
        run.mlEvidence = JSON.parse(next);
        return 1;
      }),
      validationRun: {
        create: jest.fn(async ({ data }) => {
          const run = { id: runSeq++, ...data, createdAt: new Date('2026-10-01T01:00:00.000Z') };
          runs.push(run);
          return run;
        }),
        findFirst: jest.fn(async () => {
          if (!runs.length) return null;
          const run = runs[runs.length - 1];
          return {
            ...run,
            results: results.filter((row) => row.runId === run.id),
            denialRisks: risks.filter((row) => row.runId === run.id),
          };
        }),
      },
      validationResult: {
        create: jest.fn(async ({ data }) => {
          const row = { id: results.length + 1, ...data };
          results.push(row);
          return row;
        }),
        count: jest.fn().mockResolvedValue(0),
      },
      denialRisk: {
        create: jest.fn(async ({ data }) => {
          const row = { id: risks.length + 1, ...data };
          risks.push(row);
          return row;
        }),
        count: jest.fn().mockResolvedValue(0),
      },
      rateReference: { findMany: jest.fn().mockResolvedValue(rates) },
      auditLog: { create: jest.fn(async ({ data }) => ({ id: 500, ...data })) },
      _runs: runs,
      _results: results,
      _risks: risks,
    };
  }

  const compatibility = { status: 200, data: {
    schema_version: '1.0', model_version: 'compatibility-test', findings: [],
  } };
  const risk = { status: 200, data: {
    schema_version: '1.0', model_version: 'risk-test', risk_level: 'LOW', denial_probability: 0.08,
    contributing_factors: [], recommended_actions: [],
  } };
  const route = '/api/v1/validation/process-encounter';
  const post = (role = 'CODER', body = {}) => request(app).post(route)
    .set('Authorization', `Bearer ${mockUserAuth(role)}`).send({ encounterId: 10, ...body });

  function useTx(tx) {
    mockPrisma.$transaction.mockImplementation(async (fn, options) => {
      expect(options.isolationLevel).toBe('Serializable');
      return fn(tx);
    });
  }

  function reviewedTx(options = {}) {
    const suggestions = options.suggestions || [makeSuggestion(1, 'ICD10', 'I10'), makeSuggestion(2, 'CPT', '99213')];
    const encounter = options.encounter || makeEncounter();
    mockPreflight(encounter, suggestions, options.claimEditRules, options.payerRules);
    // Diagnosis-only estimates skip the rate query. Never queue a result for a later test.
    mockPrisma.rateReference.findMany.mockResolvedValue(options.rates || []);
    const tx = makeProcessTx({ ...options, suggestions, encounter });
    useTx(tx);
    return tx;
  }

  test('Validation /process-encounter handles missing encounter, ML failures, failed validation, pending review, and lifecycle transition', async () => {
    // 404 missing encounter
    const coderToken = mockUserAuth('CODER', 2);
    mockPrisma.encounter.findUnique.mockResolvedValueOnce(null);
    const missingEnc = await request(app)
      .post('/api/v1/validation/process-encounter')
      .set('Authorization', `Bearer ${coderToken}`)
      .send({ encounterId: 999, rawText: 'Patient visit clinical text' });
    expect(missingEnc.status).toBe(404);

    // UC-20 keeps deterministic validation during outages or malformed responses.
    reviewedTx();
    axios.post.mockRejectedValueOnce(new Error('connect ECONNREFUSED')).mockResolvedValueOnce(risk);
    const unconfMl = await post().expect(200);
    expect(unconfMl.body.data.validation.mode).toBe('RULE_ONLY');
    expect(unconfMl.body.data.warnings[0].reason).toBe('SERVICE_UNAVAILABLE');
    reviewedTx();
    axios.post.mockResolvedValueOnce({ status: 200, data: { unexpected: true } }).mockResolvedValueOnce(risk);
    const badMlRes = await post().expect(200);
    expect(badMlRes.body.data.warnings[0].reason).toBe('INVALID_RESPONSE');

    // Validation FAILED (DENY claim-edit conflict) -> lifecycleUpdated: false
    const coderToken4 = mockUserAuth('CODER', 2);
    const encodingSuggestions = [
      makeSuggestion(1, 'ICD10', 'I10'),
      makeSuggestion(2, 'CPT', '99213'),
    ];
    const denyRules = [
      {
        id: 1, ruleType: 'NON_PRODUCTION_BUNDLING', codeA: '99213', codeB: '',
        action: 'DENY', effectiveDate: null, endDate: null, modifierCode: null,
      },
    ];
    mockPreflight(makeEncounter(), encodingSuggestions, denyRules);
    axios.post.mockResolvedValueOnce(compatibility).mockResolvedValueOnce(risk);
    const failedTx = makeProcessTx({
      encounter: makeEncounter(),
      suggestions: encodingSuggestions,
      claimEditRules: denyRules,
    });
    useTx(failedTx);
    const failedValRes = await request(app)
      .post('/api/v1/validation/process-encounter')
      .set('Authorization', `Bearer ${coderToken4}`)
      .send({ encounterId: 10, rawText: 'Patient visit clinical text' });
    expect(failedValRes.status).toBe(200);
    expect(failedValRes.body.data.validation.overallStatus).toBe('FAILED');
    expect(failedValRes.body.data.validation.runId).toBe(1);
    expect(failedValRes.body.data.validation.snapshotHash).toMatch(/^[a-f0-9]{64}$/);
    expect(failedValRes.body.data.lifecycleUpdated).toBe(false);
    expect(failedValRes.body.data.mlDenialRisk.risk_level).toBe('LOW');
    expect(failedValRes.body.data.denialRisks[0].riskLevel).toBe('HIGH');
    expect(failedTx.auditLog.create.mock.calls.some(([arg]) => arg.data.action === 'CLAIM_VALIDATED')).toBe(true);
    expect(failedTx.auditLog.create.mock.calls.some(([arg]) => arg.data.action === 'DENIAL_RISK_ASSESSED')).toBe(true);

    // Passing validation + unreviewed SUGGESTED suggestion -> lifecycleUpdated: false
    const coderToken5 = mockUserAuth('CODER', 2);
    const pendingSuggestions = [
      makeSuggestion(1, 'ICD10', 'I10'),
      makeSuggestion(2, 'CPT', '99213'),
      makeSuggestion(3, 'CPT', '99999', 'SUGGESTED'),
    ];
    mockPreflight(makeEncounter(), pendingSuggestions);
    axios.post.mockResolvedValueOnce(compatibility).mockResolvedValueOnce(risk);
    const incompleteTx = makeProcessTx({
      encounter: makeEncounter(),
      suggestions: pendingSuggestions,
    });
    useTx(incompleteTx);
    const incompleteCodingRes = await request(app)
      .post('/api/v1/validation/process-encounter')
      .set('Authorization', `Bearer ${coderToken5}`)
      .send({ encounterId: 10, rawText: 'Patient visit clinical text' });
    expect(incompleteCodingRes.status).toBe(200);
    expect(incompleteCodingRes.body.data.lifecycleUpdated).toBe(false);
    expect(incompleteCodingRes.body.data.encounterStatus).toBe('CODING_IN_PROGRESS');

    // Passing validation + all coding reviewed + no high risk -> transitions to VALIDATED
    const billingToken = mockUserAuth('BILLING_SPECIALIST', 4);
    const completeSuggestions = [
      makeSuggestion(1, 'ICD10', 'I10'),
      makeSuggestion(2, 'CPT', '99213', 'EDITED', [
        { modifierCode: '25', reviewStatus: 'ACCEPTED' },
      ]),
    ];
    const rates = [
      {
        id: 1, payerId: 1, code: '99213', placeOfService: '11', geoArea: '00',
        rate: '120.00', effectiveDate: new Date('2026-01-01T00:00:00.000Z'),
      },
    ];
    mockPreflight(makeEncounter(), completeSuggestions);
    mockPrisma.rateReference.findMany.mockResolvedValueOnce(rates);
    axios.post.mockResolvedValueOnce(compatibility).mockResolvedValueOnce(risk);
    const okTx = makeProcessTx({
      encounter: makeEncounter(),
      suggestions: completeSuggestions,
      rates,
    });
    useTx(okTx);
    const okLifecycleRes = await request(app)
      .post('/api/v1/validation/process-encounter')
      .set('Authorization', `Bearer ${billingToken}`)
      .send({ encounterId: 10, rawText: 'Patient visit clinical text' });
    expect(okLifecycleRes.status).toBe(200);
    expect(okLifecycleRes.body.data.encounterStatus).toBe('VALIDATED');
    expect(okLifecycleRes.body.data.lifecycleUpdated).toBe(true);
    expect(okLifecycleRes.body.data.financialEstimate.totalAmount).toBe('120.00');
    const validationService = require('../src/modules/validation/validation.service');
    expect(validationService).toBeDefined();
  });

  test('Validation rejects mid-flight coding/encounter changes with 409 and persists no run', async () => {
    const coderToken = mockUserAuth('CODER', 2);
    const suggestions = [
      makeSuggestion(1, 'ICD10', 'I10'),
      makeSuggestion(2, 'CPT', '99213'),
    ];
    mockPreflight(makeEncounter(), suggestions);
    axios.post.mockResolvedValueOnce(compatibility);
    const changedTx = makeProcessTx({
      encounter: makeEncounter({ placeOfService: '02' }),
      suggestions,
    });
    mockPrisma.$transaction.mockImplementationOnce(async (fn) => fn(changedTx));
    const res = await request(app)
      .post('/api/v1/validation/process-encounter')
      .set('Authorization', `Bearer ${coderToken}`)
      .send({ encounterId: 10, rawText: 'Patient visit clinical text' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONCURRENT_MODIFICATION');
    expect(changedTx._runs).toHaveLength(0);
    expect(changedTx.auditLog.create).not.toHaveBeenCalled();
  });

  test('only reviewed fields leave Express; risk call follows committed validation and both requests are bounded', async () => {
    const encounter = makeEncounter();
    encounter.plan.authRequired = true;
    const tx = reviewedTx({ encounter, suggestions: [
      makeSuggestion(1, 'ICD10', 'I10', 'EDITED'),
      { ...makeSuggestion(2, 'CPT', '73562', 'ACCEPTED', [
        { modifierCode: 'RT', reviewStatus: 'EDITED' }, { modifierCode: 'LT', reviewStatus: 'REJECTED' },
      ]), units: 3 },
      makeSuggestion(3, 'HCPCS', 'E0135'), makeSuggestion(4, 'ICD10', 'R42', 'SUGGESTED'),
      makeSuggestion(5, 'CPT', '99213', 'REJECTED'),
    ] });
    axios.post.mockResolvedValueOnce(compatibility).mockImplementationOnce(async () => {
      if (tx._runs[0]?.mlEvidence.risk.status !== 'PENDING' || !tx._results.length) throw Error('wrong order');
      return risk;
    });
    const { body: { data } } = await post('CODER', { rawText: 'private text', memberId: 'private id' }).expect(200);
    expect(data.mlDenialRisk.status).toBe('AVAILABLE');
    expect(data.lifecycleUpdated).toBe(false);
    expect(axios.post).toHaveBeenCalledTimes(2);
    for (const [i, [url, body, config]] of axios.post.mock.calls.entries()) {
      expect(url).toBe(`http://localhost:8000/v1/${i ? 'denial-risk' : 'validate'}`);
      expect(body).toEqual({
        schema_version: '1.0', place_of_service: '11', diagnoses: ['I10'],
        procedures: [
          { code_type: 'CPT', code: '73562', modifiers: ['RT'], units: 3 },
          { code_type: 'HCPCS', code: 'E0135', modifiers: [], units: 1 },
        ],
        plan_auth_required: true, review_complete: false, has_medical_record: true, rates_complete: false,
      });
      expect(config.timeout).toBeGreaterThan(0);
      expect(config.proxy).toBe(false);
      expect(config.maxRedirects).toBe(0);
      expect(config.headers.Authorization === `Bearer ${process.env.ML_SERVICE_TOKEN}`).toBe(true);
    }
    expect(JSON.stringify(tx._runs)).not.toMatch(/private text|private id/);
  });

  test.each([
    [{ response: { status: 401 } }, 'AUTH_FAILED'],
    [{ code: 'ECONNABORTED' }, 'TIMEOUT'],
    [{ response: { status: 503, data: { code: 'MODEL_NOT_READY' } } }, 'MODEL_NOT_READY'],
  ])('UC-20 and UC-21 report unavailable service without fabricated risk: %s', async (error, reason) => {
    const tx = reviewedTx();
    axios.post.mockRejectedValueOnce(error).mockRejectedValueOnce(error);
    const { body: { data } } = await post().expect(200);
    expect(data.validation).toMatchObject({ mode: 'RULE_ONLY', overallStatus: 'PASSED' });
    expect(data.mlDenialRisk).toEqual({ status: 'UNAVAILABLE', reason });
    expect(data.lifecycleUpdated).toBe(false);
    expect(data.reviewRequired).toBe(true);
    expect(tx._runs[0].mlEvidence.risk).toEqual(data.mlDenialRisk);
    expect(tx.auditLog.create.mock.calls.map(([a]) => a.data.action)).toEqual([
      'CLAIM_VALIDATED', 'ML_VALIDATION_RULE_ONLY', 'DENIAL_RISK_ASSESSED', 'ML_RISK_UNAVAILABLE',
    ]);
    expect((await require('../src/modules/validation/validation.snapshot').getValidationFreshness(tx, 10)).state)
      .toBe('INCOMPLETE');
  });

  test('malformed risk cannot erase successful compatibility or appear as LOW', async () => {
    const tx = reviewedTx();
    axios.post.mockResolvedValueOnce(compatibility)
      .mockResolvedValueOnce({ status: 200, data: { ...risk.data, denial_probability: -1 } });
    const { body: { data } } = await post().expect(200);
    expect(data.validation.mode).toBe('RULES_AND_ML');
    expect(data.mlDenialRisk).toEqual({ status: 'UNAVAILABLE', reason: 'INVALID_RESPONSE' });
    expect(tx._runs[0].mlEvidence.compatibility.model_version).toBe('compatibility-test');
    expect(tx._results.length).toBeGreaterThan(0);
  });

  test('review is explicit, role protected, audited and bound to the latest evidence', async () => {
    const tx = reviewedTx();
    const finding = { issue_type: 'DOCUMENTATION', severity: 'WARNING',
      explanation: 'Review documentation.', recommended_action: 'Check the record.' };
    axios.post.mockResolvedValueOnce({ status: 200, data: { ...compatibility.data, findings: [finding] } })
      .mockResolvedValueOnce({ status: 200, data: { ...risk.data, risk_level: 'HIGH', denial_probability: 0.51,
        contributing_factors: ['DOCUMENTATION'], recommended_actions: ['Review the record.'] } });
    const { body: { data } } = await post().expect(200);
    expect(data.mlSuggestions.findings).toEqual([finding]);
    expect(data.validation.overallStatus).toBe('PASSED');
    expect(data.lifecycleUpdated).toBe(false);
    expect(data.reviewRequired).toBe(true);
    await post('CODER', { reviewRunId: 1 }).expect(403);
    await post('ADMIN', { reviewRunId: 2 }).expect(409);
    const reviewed = await post('BILLING_SPECIALIST', { reviewRunId: 1 }).expect(200);
    expect(reviewed.body.data.encounterStatus).toBe('VALIDATED');
    expect(reviewed.body.data.mlDenialRisk.risk_level).toBe('HIGH');
    expect(tx.auditLog.create.mock.calls.map(([a]) => a.data.action)).toContain('ML_EVIDENCE_REVIEWED');
    expect(axios.post).toHaveBeenCalledTimes(2);
    await post('ADMIN', { reviewRunId: 1 }).expect(409);
    tx.medicalRecord.findFirst.mockResolvedValue(null);
    expect((await require('../src/modules/validation/validation.snapshot').getValidationFreshness(tx, 10)).state)
      .toBe('STALE');
  });

  test.each(['coding', 'record', 'rates', 'superseded'])('late risk after %s change cannot attach', async change => {
    const tx = reviewedTx();
    axios.post.mockResolvedValueOnce(compatibility).mockImplementationOnce(async () => {
      if (change === 'coding') tx.codingSuggestion.findMany.mockResolvedValue([makeSuggestion(1, 'ICD10', 'R42')]);
      if (change === 'record') tx.medicalRecord.findFirst.mockResolvedValue(null);
      if (change === 'rates') tx.rateReference.findMany.mockResolvedValue([
        { id: 3, code: '99213', rate: '80.00', effectiveDate: '2025-01-01', geoArea: '00' },
      ]);
      if (change === 'superseded') tx._runs.push({ ...tx._runs[0], id: 2 });
      return risk;
    });
    const response = await post().expect(409);
    expect(response.body.error.code).toBe('CONCURRENT_MODIFICATION');
    expect(tx.$executeRaw).not.toHaveBeenCalled();
    expect(tx._runs[0].mlEvidence.risk.status).toBe('PENDING');
    expect(tx.encounter.updateMany).not.toHaveBeenCalled();
  });

  test('unsafe reference content cannot cross the HTTP boundary; payer failures cannot be acknowledged away', async () => {
    const tx = reviewedTx({
      suggestions: [makeSuggestion(1, 'ICD10', 'invalid private content')],
      payerRules: [{ id: 9, payerId: 1, ruleType: 'UNSUPPORTED', ruleJson: {}, effectiveDate: '2026-01-01' }],
    });
    const { body: { data } } = await post().expect(200);
    expect(data.validation.overallStatus).toBe('FAILED');
    expect(data.mlDenialRisk.reason).toBe('UNSUPPORTED_INPUT');
    expect(axios.post).not.toHaveBeenCalled();
    await post('ADMIN', { reviewRunId: 1 }).expect(409);
    expect(tx.encounter.updateMany).not.toHaveBeenCalled();
  });

  test('audit failure propagates inside validation transaction and prevents the second call', async () => {
    const tx = reviewedTx();
    tx.auditLog.create.mockRejectedValueOnce(new Error('storage error'));
    axios.post.mockResolvedValueOnce(compatibility);
    const response = await post().expect(500);
    expect(response.body.error.code).toBe('AUDIT_LOG_FAILED');
    expect(axios.post).toHaveBeenCalledTimes(1);
    expect(tx.encounter.updateMany).not.toHaveBeenCalled();
  });

  test('Reimbursement estimate endpoint is BILLING-only and returns decimal-safe itemized totals', async () => {
    const body = {
      payerId: 1,
      placeOfService: '11',
      serviceDate: '2026-10-01',
      items: [
        { code: '99213', codeType: 'CPT', units: 3 },
        { code: '99214', codeType: 'CPT', units: 1 },
      ],
    };
    const coderToken = mockUserAuth('CODER', 2);
    const forbidden = await request(app)
      .post('/api/v1/validation/reimbursement-estimate')
      .set('Authorization', `Bearer ${coderToken}`)
      .send(body);
    expect(forbidden.status).toBe(403);

    const badToken = mockUserAuth('BILLING_SPECIALIST', 4);
    const invalid = await request(app)
      .post('/api/v1/validation/reimbursement-estimate')
      .set('Authorization', `Bearer ${badToken}`)
      .send({ ...body, items: [{ code: '99213', units: 0 }] });
    expect(invalid.status).toBe(400);

    const billingToken = mockUserAuth('BILLING_SPECIALIST', 4);
    mockPrisma.rateReference.findMany.mockResolvedValueOnce([
      {
        id: 1,
        payerId: 1,
        code: '99213',
        placeOfService: '11',
        geoArea: '00',
        rate: '10.05',
        effectiveDate: new Date('2026-01-01T00:00:00.000Z'),
      },
    ]);
    const ok = await request(app)
      .post('/api/v1/validation/reimbursement-estimate')
      .set('Authorization', `Bearer ${billingToken}`)
      .send(body);
    expect(ok.status).toBe(200);
    expect(ok.body.data.estimate.totalAmount).toBe('30.15');
    expect(ok.body.data.estimate.missingRates).toEqual(['99214']);
    expect(ok.body.data.estimate.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'MISSING_RATE', itemCode: '99214' }),
      ])
    );
  });
});
