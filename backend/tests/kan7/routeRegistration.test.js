process.env.JWT_SECRET = require('node:crypto').randomBytes(32).toString('hex');

const request = require('supertest');
const { fixture } = require('./fixtures');

const mockPrisma = {
  user: { findUnique: jest.fn() },
  patient: { findMany: jest.fn(), count: jest.fn() },
  encounter: { findUnique: jest.fn(), updateMany: jest.fn(), findMany: jest.fn(), count: jest.fn() },
  codingSuggestion: { findMany: jest.fn(), count: jest.fn() },
  payerRule: { findMany: jest.fn() },
  claimEditRule: { findMany: jest.fn() },
  validationRun: { findFirst: jest.fn(), create: jest.fn() },
  validationResult: { create: jest.fn() },
  rateReference: { findMany: jest.fn() },
  auditLog: { create: jest.fn() },
  claim: { findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn(), updateMany: jest.fn(), count: jest.fn() },
  claimStatusHistory: { create: jest.fn() },
  report: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), findMany: jest.fn(), count: jest.fn() },
  $transaction: jest.fn(),
};

jest.mock('../../src/config/prisma', () => ({
  prisma: mockPrisma,
  checkDatabaseHealth: jest.fn().mockResolvedValue(undefined),
  disconnectPrisma: jest.fn().mockResolvedValue(undefined),
}));

const app = require('../../src/app');
const claimRoutes = require('../../src/modules/claims/claim.routes');
const reportRoutes = require('../../src/modules/reports/report.routes');
const { signAccessToken } = require('../../src/modules/auth/jwt.util');

const token = signAccessToken({ userId: 4 });
const db = mockPrisma;
let state;

beforeEach(() => {
  state = fixture();
  db.user.findUnique.mockImplementation(() => state.user);
  db.patient.findMany.mockResolvedValue([]);
  db.patient.count.mockResolvedValue(0);
  db.encounter.findUnique.mockImplementation(() => ({
    ...state.encounter, patientId: 7, providerId: 9, payerId: 1, planId: 2,
  }));
  db.encounter.findMany.mockResolvedValue([]);
  db.encounter.count.mockResolvedValue(0);
  db.encounter.updateMany.mockImplementation(({ data }) => {
    Object.assign(state.encounter, data);
    return { count: 1 };
  });
  db.codingSuggestion.findMany.mockImplementation(() => state.codes);
  db.codingSuggestion.count.mockResolvedValue(state.codes.length);
  db.payerRule.findMany.mockImplementation(() => state.rules);
  db.claimEditRule.findMany.mockImplementation(() => state.claimEditRules);
  db.validationRun.findFirst.mockImplementation(() => state.validationRun && ({
    ...state.validationRun,
    results: state.encounter.validationResults,
    denialRisks: state.encounter.denialRisks,
  }));
  db.rateReference.findMany.mockImplementation(() => state.rates);
  db.auditLog.create.mockImplementation(({ data }) => state.logs.push(data));
  db.claim.findMany.mockImplementation(({ select }) => {
    if (!state.claim) return [];
    if (select?.statusHistory) {
      const { formDataJson, ...fields } = state.claim;
      return [{ ...fields, statusHistory: state.events.slice(-1) }];
    }
    return [{ ...state.claim }];
  });
  db.claim.findUnique.mockImplementation(() => state.claim && {
    ...state.claim, statusHistory: [...state.events].reverse(),
  });
  db.claim.count.mockImplementation(() => state.claim?.externalRef ? 1 : 0);
  db.claim.create.mockImplementation(({ data }) => {
    state.claim = { id: 8, ...structuredClone(data) };
    return { ...state.claim };
  });
  db.claim.updateMany.mockImplementation(({ where, data }) => {
    if (where.status !== state.claim.status) return { count: 0 };
    Object.assign(state.claim, structuredClone(data));
    return { count: 1 };
  });
  db.claimStatusHistory.create.mockImplementation(({ data }) => {
    const row = { id: state.events.length + 1, ...data, changedAt: new Date() };
    state.events.push(row);
    return row;
  });
  db.report.create.mockImplementation(({ data }) => {
    state.report = { id: 1, ...structuredClone(data) };
    return state.report;
  });
  db.report.findUnique.mockImplementation(() => state.report);
  db.report.findMany.mockImplementation(() => (state.report
    ? [{ id: state.report.id, encounterId: state.report.encounterId, status: state.report.status, generatedBy: state.report.generatedBy }]
    : []));
  db.report.count.mockImplementation(() => (state.report ? 1 : 0));
  db.report.update.mockImplementation(({ data }) => Object.assign(state.report, data));
  db.$transaction.mockImplementation(async (work) => {
    if (Array.isArray(work)) return Promise.all(work);
    const before = structuredClone(state);
    try {
      return await work(db);
    } catch (error) {
      state = before;
      throw error;
    }
  });
});

afterEach(() => jest.restoreAllMocks());

function api(method, path, body) {
  const req = request(app)[method]('/api/v1' + path).set('Authorization', 'Bearer ' + token);
  return body === undefined ? req : req.send(body);
}

function collectOperations(layers, prefix = '') {
  const operations = [];
  for (const layer of layers) {
    if (layer.route) {
      const routePath = layer.route.path === '/' ? '' : layer.route.path;
      const fullPath = (prefix + routePath).replace(/\/+$/, '') || '/';
      for (const method of Object.keys(layer.route.methods)) {
        operations.push({ method: method.toUpperCase(), path: fullPath });
      }
    } else if (layer.handle && layer.handle.stack) {
      const mountPath = layer.rawPath && layer.rawPath !== '/' ? layer.rawPath : '';
      operations.push(...collectOperations(layer.handle.stack, prefix + mountPath));
    }
  }
  return operations;
}

const expectedKan7Operations = [
  'PATCH /api/v1/encounters/:id/close',
  'POST /api/v1/validation/reimbursement-estimate',
  'GET /api/v1/encounters/:id/claim-form',
  'POST /api/v1/encounters/:id/claims',
  'GET /api/v1/claims',
  'GET /api/v1/claims/:id',
  'PATCH /api/v1/claims/:id',
  'POST /api/v1/claims/:id/submit',
  'POST /api/v1/claims/:id/poll',
  'POST /api/v1/claims/:id/appeal',
  'POST /api/v1/encounters/:id/reports',
  'GET /api/v1/reports',
  'GET /api/v1/reports/:id',
  'GET /api/v1/reports/:id/export',
];

const expectedKan6ManagementOperations = [
  'GET /api/v1/payers',
  'POST /api/v1/payers',
  'GET /api/v1/payers/:id',
  'PATCH /api/v1/payers/:id',
  'DELETE /api/v1/payers/:id',
  'GET /api/v1/payers/plans',
  'POST /api/v1/payers/plans',
  'GET /api/v1/payers/plans/:id',
  'PATCH /api/v1/payers/plans/:id',
  'DELETE /api/v1/payers/plans/:id',
  'GET /api/v1/payers/rules',
  'GET /api/v1/payers/rules/:payerId',
  'POST /api/v1/payers/rules',
  'PATCH /api/v1/payers/rules/:id',
  'DELETE /api/v1/payers/rules/:id',
  'GET /api/v1/payers/claim-edits',
  'POST /api/v1/payers/claim-edits',
  'GET /api/v1/payers/claim-edits/:id',
  'PATCH /api/v1/payers/claim-edits/:id',
  'DELETE /api/v1/payers/claim-edits/:id',
  'GET /api/v1/payers/icd10',
  'POST /api/v1/payers/icd10',
  'GET /api/v1/payers/icd10/:code',
  'PATCH /api/v1/payers/icd10/:code',
  'DELETE /api/v1/payers/icd10/:code',
  'GET /api/v1/payers/cpt',
  'POST /api/v1/payers/cpt',
  'GET /api/v1/payers/cpt/:code',
  'PATCH /api/v1/payers/cpt/:code',
  'DELETE /api/v1/payers/cpt/:code',
  'GET /api/v1/payers/hcpcs',
  'POST /api/v1/payers/hcpcs',
  'GET /api/v1/payers/hcpcs/:code',
  'PATCH /api/v1/payers/hcpcs/:code',
  'DELETE /api/v1/payers/hcpcs/:code',
  'GET /api/v1/payers/modifiers',
  'POST /api/v1/payers/modifiers',
  'GET /api/v1/payers/modifiers/:code',
  'PATCH /api/v1/payers/modifiers/:code',
  'DELETE /api/v1/payers/modifiers/:code',
  'GET /api/v1/payers/rates',
  'POST /api/v1/payers/rates',
  'GET /api/v1/payers/rates/:id',
  'PATCH /api/v1/payers/rates/:id',
  'DELETE /api/v1/payers/rates/:id',
];

describe('Production app route registration (KAN-7 integration)', () => {
  test('mounts all expected 117 API operations without duplicates', () => {
    const apiLayer = app.router.stack.find(layer => layer.rawPath === '/api/v1');
    expect(apiLayer).toBeDefined();
    const operations = collectOperations(apiLayer.handle.stack, '/api/v1').map(
      operation => `${operation.method} ${operation.path}`
    );

    expect(operations).toHaveLength(117);
    expect(operations).toEqual(expect.arrayContaining([
      'POST /api/v1/auth/logout',
      'GET /api/v1/health/redis',
      'GET /api/v1/health/bloom',
      'POST /api/v1/payers/bloom/refresh',
      'GET /api/v1/validation/encounters/:id/latest',
      'POST /api/v1/chat/sessions',
      'GET /api/v1/chat/sessions',
      'GET /api/v1/chat/sessions/:id',
      'GET /api/v1/chat/sessions/:id/messages',
      'POST /api/v1/chat/sessions/:id/messages',
      'GET /api/v1/dashboard/summary',
      'GET /api/v1/dashboard/recent-activity',
      'GET /api/v1/dashboard/statistics',
      'GET /api/v1/claims/follow-up',
    ]));
    expect(new Set(operations).size).toBe(operations.length);
    expect(operations).toEqual(expect.arrayContaining(expectedKan7Operations));
    expect(operations).toEqual(expect.arrayContaining(expectedKan6ManagementOperations));
  });

  test('mounts claims and reports before the generic encounters router', () => {
    const apiLayer = app.router.stack.find(layer => layer.rawPath === '/api/v1');
    const stack = apiLayer.handle.stack;
    const claimsIndex = stack.findIndex(layer => layer.handle === claimRoutes);
    const reportsIndex = stack.findIndex(layer => layer.handle === reportRoutes);
    const encountersIndex = stack.findIndex(layer => layer.rawPath === '/encounters');

    expect(claimsIndex).toBeGreaterThanOrEqual(0);
    expect(reportsIndex).toBeGreaterThanOrEqual(0);
    expect(encountersIndex).toBeGreaterThan(reportsIndex);
    expect(encountersIndex).toBeGreaterThan(claimsIndex);
  });

  test('all 12 KAN-7 operations require authentication before any controller runs', async () => {
    const cases = [
      ['get', '/encounters/11/claim-form'],
      ['post', '/encounters/11/claims'],
      ['get', '/claims'],
      ['get', '/claims/8'],
      ['patch', '/claims/8'],
      ['post', '/claims/8/submit'],
      ['post', '/claims/8/poll'],
      ['post', '/claims/8/appeal'],
      ['post', '/encounters/11/reports'],
      ['get', '/reports'],
      ['get', '/reports/1'],
      ['get', '/reports/1/export'],
    ];
    for (const [method, path] of cases) {
      const response = await request(app)[method]('/api/v1' + path).expect(401);
      expect(response.body).toMatchObject({
        success: false,
        error: { code: 'AUTHENTICATION_REQUIRED' },
      });
    }
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.claim.findUnique).not.toHaveBeenCalled();
    expect(db.report.findUnique).not.toHaveBeenCalled();
  });

  test('claims endpoints reject authenticated non-billing roles with 403', async () => {
    state.user.role.name = 'CODER';
    const cases = [
      ['get', '/encounters/11/claim-form'],
      ['post', '/encounters/11/claims'],
      ['get', '/claims'],
      ['get', '/claims/8'],
      ['patch', '/claims/8'],
      ['post', '/claims/8/submit'],
      ['post', '/claims/8/poll'],
      ['post', '/claims/8/appeal'],
    ];
    for (const [method, path] of cases) {
      const response = await api(method, path).expect(403);
      expect(response.body).toMatchObject({ success: false, error: { code: 'FORBIDDEN' } });
    }
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.claim.findUnique).not.toHaveBeenCalled();
  });

  test('reviewers can list/view reports but cannot generate or export them', async () => {
    state.user.role.name = 'REVIEWER';
    state.report = { id: 1, status: 'GENERATED' };

    await api('get', '/reports').expect(200);
    await api('get', '/reports/1').expect(200);
    await api('post', '/encounters/11/reports').expect(403);
    await api('get', '/reports/1/export').expect(403);
    expect(db.report.create).not.toHaveBeenCalled();
  });

  test('client errors use validation and shared ApiError envelopes', async () => {
    const invalidParam = await api('get', '/claims/not-an-id').expect(400);
    expect(invalidParam.body).toMatchObject({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: 'Request validation failed' },
    });
    expect(Array.isArray(invalidParam.body.error.details)).toBe(true);

    const malformedJson = await request(app)
      .post('/api/v1/encounters/11/reports')
      .set('Authorization', 'Bearer ' + token)
      .set('Content-Type', 'application/json')
      .send('{"broken":')
      .expect(400);
    expect(malformedJson.body).toEqual({
      success: false,
      error: { code: 'INVALID_JSON', message: 'Malformed JSON payload in request body' },
    });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  test('claim routes are reachable end to end with mocked Prisma', async () => {
    const preview = await api('get', '/encounters/11/claim-form').expect(200);
    expect(preview.body.data).toMatchObject({
      form: expect.any(Object),
      sourceVersion: expect.stringMatching(/^[0-9a-f]{64}$/),
    });

    const prepared = await api('post', '/encounters/11/claims', {
      sourceVersion: preview.body.data.sourceVersion,
    }).expect(201);
    const claim = prepared.body.data.claim;
    expect(claim).toMatchObject({ id: 8, status: 'READY' });

    const list = await api('get', '/claims').expect(200);
    expect(Array.isArray(list.body.data)).toBe(true);

    const detail = await api('get', '/claims/8').expect(200);
    expect(detail.body.data.claim.id).toBe(8);

    const edited = await api('patch', '/claims/8', {
      revision: claim.revision,
      sourceVersion: preview.body.data.sourceVersion,
      billingNote: 'Synthetic billing note',
    }).expect(200);
    expect(edited.body.data.claim.revision).toBeGreaterThan(claim.revision);

    const submitted = await api('post', '/claims/8/submit', {
      revision: edited.body.data.claim.revision,
      confirmed: true,
    }).expect(200);
    expect(submitted.body.data.claim.status).toBe('SUBMITTED');

    const polled = await api('post', '/claims/8/poll').expect(200);
    expect(polled.body.data.claim.status).toBe('IN_PROCESS');

    state.claim.status = 'DENIED';
    const appealed = await api('post', '/claims/8/appeal', {
      revision: polled.body.data.claim.revision,
      reason: 'Synthetic appeal',
    }).expect(200);
    expect(appealed.body.data.claim.status).toBe('APPEALED');
  });

  test('report routes generate, list, read and export a PDF through the real app', async () => {
    const generated = await api('post', '/encounters/11/reports').expect(201);
    expect(generated.body.data.report).toMatchObject({
      id: 1, encounterId: 11, status: 'GENERATED', generatedBy: 4,
    });

    const list = await api('get', '/reports').expect(200);
    expect(list.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: 1 })]));

    const detail = await api('get', '/reports/1').expect(200);
    expect(detail.body.data.report.id).toBe(1);

    const exported = await api('get', '/reports/1/export').expect(200);
    expect(exported.headers['content-type']).toMatch(/pdf/);
    expect(exported.headers['content-disposition']).toMatch(/attachment/);
    expect(exported.body.subarray(0, 8).toString('ascii')).toBe('%PDF-1.4');
    expect(state.report.status).toBe('EXPORTED');
  });

  test('claim and report paths do not shadow each other or generic encounters', async () => {
    await api('get', '/encounters/11/claim-form').expect(200);
    const encounter = await api('get', '/encounters/11').expect(200);
    expect(encounter.body.data.encounter.id).toBe(11);

    const unknownSubroute = await api('get', '/encounters/11/not-a-route').expect(404);
    expect(unknownSubroute.body.error.code).toBe('ROUTE_NOT_FOUND');

    const unknownReport = await api('get', '/reports/999').expect(404);
    expect(unknownReport.body.error.code).toBe('REPORT_NOT_FOUND');
  });
});

describe('Existing route families remain reachable', () => {
  test('health, auth, patients, encounters, coding, validation and payers still respond', async () => {
    await request(app).get('/api/v1/health').expect(200);
    await request(app).get('/api/v1/health/db').expect(200);

    const me = await api('get', '/auth/me').expect(200);
    expect(me.body.data.user.id).toBe(4);

    await api('get', '/patients').expect(200);
    const encounter = await api('get', '/encounters/11').expect(200);
    expect(encounter.body.data.encounter.id).toBe(11);
    await api('get', '/coding/suggestions').expect(200);

    const validation = await api('post', '/validation/process-encounter', {}).expect(400);
    expect(validation.body.error.code).toBe('VALIDATION_ERROR');

    await request(app).get('/api/v1/payers/rates').expect(401);
  });
});
