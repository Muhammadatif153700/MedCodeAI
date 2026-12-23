process.env.JWT_SECRET = require('node:crypto').randomBytes(32).toString('hex');
const request = require('supertest');
const mockDb = {
  user: { findUnique: jest.fn() }, auditLog: { create: jest.fn() },
  claim: { findMany: jest.fn(), findUnique: jest.fn(), updateMany: jest.fn(), count: jest.fn() },
  claimStatusHistory: { create: jest.fn() }, $transaction: jest.fn(),
};
jest.mock('../src/config/prisma', () => ({ prisma: mockDb }));
const db = mockDb;
const app = require('../src/app');
const { signAccessToken } = require('../src/modules/auth/jwt.util');
const { validateEnv } = require('../src/config/env');
const { startWorker, pollBatch } = require('../src/modules/claims/claim.worker');
const payer = require('../src/modules/claims/mock-payer');
const config = validateEnv({
  NODE_ENV: 'test', CLAIM_WORKER_ENABLED: 'true', CLAIM_WORKER_INTERVAL_MS: '1000', CLAIM_WORKER_USER_ID: '4',
});
let state;
let worker;

beforeEach(() => {
  jest.clearAllMocks();
  state = {
    user: { id: 4, isActive: true, accountStatus: 'APPROVED', role: { name: 'BILLING_SPECIALIST' } },
    claim: {
      id: 8, status: 'IN_PROCESS', externalRef: 'MOCK-8-1',
      formDataJson: { form: { plan: { authRequired: true } } },
    },
    history: [], audit: [],
  };
  db.user.findUnique.mockImplementation(() => state.user);
  db.claim.findMany.mockImplementation(({ where }) => {
    const { id, status, externalRef } = state.claim;
    if (where.AND) return [{ id, status, statusHistory: state.history.slice(-1) }];
    return where.status.in.includes(status) && externalRef.startsWith(where.externalRef.startsWith) ? [{ id, status }] : [];
  });
  db.claim.count.mockResolvedValue(1);
  db.claim.findUnique.mockImplementation(() => ({ ...state.claim, statusHistory: state.history.slice(-1) }));
  db.claim.updateMany.mockImplementation(({ where, data }) => {
    if (where.status !== state.claim.status) return { count: 0 };
    Object.assign(state.claim, data);
    return { count: 1 };
  });
  db.claimStatusHistory.create.mockImplementation(({ data }) => {
    const event = { ...data, id: state.history.length + 1 };
    state.history.push(event);
    return event;
  });
  db.auditLog.create.mockImplementation(({ data }) => state.audit.push(data));
  db.$transaction.mockImplementation(async work => {
    if (Array.isArray(work)) return Promise.all(work);
    const before = structuredClone(state);
    try { return await work(db); }
    catch (error) { state = before; throw error; }
  });
});

afterEach(async () => {
  await worker?.stop();
  worker = undefined;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('disabled by default, explicit enablement and approved billing actor required', async () => {
  expect(startWorker(validateEnv({ NODE_ENV: 'test' }))).toBeNull();
  expect(() => startWorker({ ...config, NODE_ENV: 'production' })).toThrow('Development only');
  expect(() => validateEnv({ CLAIM_WORKER_INTERVAL_MS: '0' })).toThrow();
  expect(() => startWorker({ ...config, CLAIM_WORKER_USER_ID: undefined })).toThrow();
  state.user.role.name = 'ADMIN';
  await expect(pollBatch(4)).rejects.toThrow(/billing/);
  expect(db.claim.findMany).not.toHaveBeenCalled();
});

test.each([['PENDING_INFO', undefined], ['REJECTED', 'MOCK-REJECT']])(
  '%s creates one follow-up two UTC days later with billing actor and no payload', async (status, authorizationNumber) => {
    jest.useFakeTimers({ now: new Date('2026-12-30T23:45:00Z') });
    state.claim.formDataJson.authorizationNumber = authorizationNumber;
    expect(await pollBatch(4)).toEqual({ updated: 1, failed: 0 });
    expect(await pollBatch(4)).toEqual({ updated: 0, failed: 0 });
    expect(state.history).toEqual([expect.objectContaining({
      status, claimId: 8, followUpDate: new Date('2027-01-01'),
    })]);
    expect(state.audit).toEqual([
      { userId: 4, entity: 'CLAIM', entityId: 8, action: 'CLAIM_STATUS_CHANGED', ipAddress: null },
      { userId: 4, entity: 'CLAIM_STATUS_HISTORY', entityId: 1, action: 'CLAIM_FOLLOW_UP_RECORDED', ipAddress: null },
    ]);
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'Serializable' });
  });

test.each(['PAID', 'DENIED', 'CLOSED'])('%s never reaches gateway', async status => {
  state.claim.status = status;
  const check = jest.spyOn(payer, 'checkStatus');
  await pollBatch(4);
  expect(check).not.toHaveBeenCalled();
  expect(state.history).toEqual([]);
});

test('polls on schedule, retries a gateway failure without history, drains on stop', async () => {
  jest.useFakeTimers();
  const check = jest.spyOn(payer, 'checkStatus').mockImplementationOnce(() => { throw Error('gateway'); });
  const report = jest.fn();
  worker = startWorker(config, { report });
  await jest.advanceTimersByTimeAsync(999);
  expect(report).toHaveBeenCalledWith({ updated: 0, failed: 1 });
  expect(state.history).toHaveLength(0);
  await jest.advanceTimersByTimeAsync(1);
  expect(check).toHaveBeenCalledTimes(2);
  expect(state.history).toHaveLength(1);
  await worker.stop();
  await jest.advanceTimersByTimeAsync(5000);
  expect(db.claim.findMany).toHaveBeenCalledTimes(2);
});

test('a slow pass cannot overlap or start another claim after shutdown', async () => {
  jest.useFakeTimers();
  let release;
  db.claim.findMany.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  worker = startWorker(config);
  expect(() => startWorker(config)).toThrow(/already running/);
  await jest.advanceTimersByTimeAsync(5000);
  expect(db.claim.findMany).toHaveBeenCalledTimes(1);
  const done = worker.stop();
  release([{ id: 8, status: 'IN_PROCESS' }]);
  await done;
  expect(db.claim.findUnique).not.toHaveBeenCalled();
});

test('unchanged payer states and stale selections do not create transitions', async () => {
  jest.spyOn(payer, 'checkStatus').mockReturnValueOnce('IN_PROCESS');
  expect(await pollBatch(4)).toEqual({ updated: 0, failed: 0 });
  db.claim.findMany.mockResolvedValueOnce([{ id: 8, status: 'SUBMITTED' }]);
  expect(await pollBatch(4)).toEqual({ updated: 0, failed: 0 });
  expect(state.history).toEqual([]);
  expect(state.audit).toEqual([]);
});

test('a fixture-scoped worker pass limits the selection to exactly one claim', async () => {
  await expect(pollBatch(4, undefined, 0)).rejects.toThrow();
  expect(db.claim.findMany).not.toHaveBeenCalled();
  await pollBatch(4, undefined, 8);
  expect(db.claim.findMany.mock.calls[0][0].where.id).toEqual({ gt: 0, equals: 8 });
});

test('audit failure rolls back history and status, then a single pass can retry', async () => {
  db.auditLog.create.mockRejectedValueOnce(Error('failed'));
  expect(await pollBatch(4)).toEqual({ updated: 0, failed: 1 });
  expect(state.claim.status).toBe('IN_PROCESS');
  expect(state.history).toEqual([]);
  worker = startWorker(config, { once: true });
  await expect(worker.done).resolves.toEqual({ updated: 1, failed: 0 });
  expect(state.history).toHaveLength(1);
});

test('billing-only follow-up list enforces the status filter and omits form data', async () => {
  const path = '/api/v1/claims/follow-up';
  const get = (query = '') => request(app).get(path + query)
    .set('Authorization', 'Bearer ' + signAccessToken({ userId: 4 }));
  await request(app).get(path).expect(401);
  for (const role of ['ADMIN', 'CODER', 'REVIEWER']) {
    state.user.role.name = role;
    await get().expect(403);
  }
  state.user.role.name = 'BILLING_SPECIALIST';
  await get('?needsFollowUp=false').expect(400);
  await pollBatch(4);
  const { body } = await get('?limit=1').expect(200);
  expect(body.data[0]).toMatchObject({ needsFollowUp: true, status: 'PENDING_INFO', followUpDate: expect.any(String) });
  expect(body.meta.total).toBe(1);
  const query = db.claim.findMany.mock.calls.at(-1)[0];
  expect(query.where.AND.status.in).toEqual(['PENDING_INFO', 'REJECTED']);
  expect(query.select.formDataJson).toBeUndefined();
});
