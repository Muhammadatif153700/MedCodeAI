process.env.JWT_SECRET =
  process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 32
    ? process.env.JWT_SECRET
    : 'kan6-compatibility-test-jwt-secret-32chars';
process.env.ML_API_URL = 'http://localhost:8000/predict';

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
    process.env.ML_API_URL = '';
  });

  test('Express app starts, /health and /health/db return 200, and ML_API_URL is optional & validated', () => {
    expect(() => validateEnv({})).not.toThrow();
    expect(() => validateEnv({ ML_API_URL: 'http://localhost:8000/predict' })).not.toThrow();
    expect(() => validateEnv({ ML_API_URL: 'not-a-url' })).toThrow(/ML_API_URL/);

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
      payerRule: { findMany: jest.fn().mockResolvedValue(payerRules) },
      claimEditRule: { findMany: jest.fn().mockResolvedValue(claimEditRules) },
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

  test('Validation /process-encounter handles missing encounter, ML failures, failed validation, pending review, and lifecycle transition', async () => {
    // 404 missing encounter
    const coderToken = mockUserAuth('CODER', 2);
    mockPrisma.encounter.findUnique.mockResolvedValueOnce(null);
    const missingEnc = await request(app)
      .post('/api/v1/validation/process-encounter')
      .set('Authorization', `Bearer ${coderToken}`)
      .send({ encounterId: 999, rawText: 'Patient visit clinical text' });
    expect(missingEnc.status).toBe(404);

    // 503 when ML service fails / is unreachable
    const coderToken2 = mockUserAuth('CODER', 2);
    mockPreflight(makeEncounter(), []);
    axios.post.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    const unconfMl = await request(app)
      .post('/api/v1/validation/process-encounter')
      .set('Authorization', `Bearer ${coderToken2}`)
      .send({ encounterId: 10, rawText: 'Patient visit clinical text' });
    expect(unconfMl.status).toBe(503);
    expect(unconfMl.body.error.code).toBe('ML_SERVICE_FAILED');

    // 502 when ML returns invalid payload
    const coderToken3 = mockUserAuth('CODER', 2);
    mockPreflight(makeEncounter(), []);
    axios.post.mockResolvedValueOnce({ data: { unexpected: true } });
    const badMlRes = await request(app)
      .post('/api/v1/validation/process-encounter')
      .set('Authorization', `Bearer ${coderToken3}`)
      .send({ encounterId: 10, rawText: 'Patient visit clinical text' });
    expect(badMlRes.status).toBe(502);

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
    axios.post.mockResolvedValueOnce({
      data: { cpt_codes: [{ code: '99213' }], icd10_codes: [{ code: 'I10' }] },
    });
    const failedTx = makeProcessTx({
      encounter: makeEncounter(),
      suggestions: encodingSuggestions,
      claimEditRules: denyRules,
    });
    mockPrisma.$transaction.mockImplementationOnce(async (fn) => fn(failedTx));
    const failedValRes = await request(app)
      .post('/api/v1/validation/process-encounter')
      .set('Authorization', `Bearer ${coderToken4}`)
      .send({ encounterId: 10, rawText: 'Patient visit clinical text' });
    expect(failedValRes.status).toBe(200);
    expect(failedValRes.body.data.validation.overallStatus).toBe('FAILED');
    expect(failedValRes.body.data.validation.runId).toBe(1);
    expect(failedValRes.body.data.validation.snapshotHash).toMatch(/^[a-f0-9]{64}$/);
    expect(failedValRes.body.data.lifecycleUpdated).toBe(false);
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
    axios.post.mockResolvedValueOnce({
      data: { cpt_codes: [{ code: '99213' }], icd10_codes: [{ code: 'I10' }] },
    });
    const incompleteTx = makeProcessTx({
      encounter: makeEncounter(),
      suggestions: pendingSuggestions,
    });
    mockPrisma.$transaction.mockImplementationOnce(async (fn) => fn(incompleteTx));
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
    axios.post.mockResolvedValueOnce({
      data: { cpt_codes: [{ code: '99213' }], icd10_codes: [{ code: 'I10' }] },
    });
    const okTx = makeProcessTx({
      encounter: makeEncounter(),
      suggestions: completeSuggestions,
      rates,
    });
    mockPrisma.$transaction.mockImplementationOnce(async (fn) => fn(okTx));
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
    axios.post.mockResolvedValueOnce({
      data: { cpt_codes: [{ code: '99213' }], icd10_codes: [{ code: 'I10' }] },
    });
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
