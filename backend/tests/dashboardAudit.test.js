process.env.JWT_SECRET = require('node:crypto').randomBytes(32).toString('hex');
const request = require('supertest');
const mockDb = {
  user: { findUnique: jest.fn(), count: jest.fn() }, encounter: { count: jest.fn(), groupBy: jest.fn() },
  claim: { count: jest.fn(), groupBy: jest.fn() }, aiAnalysis: { findMany: jest.fn() },
  medicalRecord: { count: jest.fn() }, codingSuggestion: { count: jest.fn() },
  auditLog: { findMany: jest.fn(), count: jest.fn() }, $queryRaw: jest.fn(),
};
jest.mock('../src/config/prisma', () => ({ prisma: mockDb }));
const app = require('../src/app');
const { signAccessToken } = require('../src/modules/auth/jwt.util');
const db = mockDb;
const token = signAccessToken({ userId: 7 });
const get = path => request(app).get('/api/v1/' + path).set('Authorization', 'Bearer ' + token);
const roles = ['ADMIN', 'BILLING_SPECIALIST', 'REVIEWER', 'CODER'];
let role;

beforeEach(() => {
  jest.resetAllMocks();
  role = 'REVIEWER';
  db.user.findUnique.mockImplementation(() => ({
    id: 7, role: { name: role }, accountStatus: 'APPROVED', isActive: true,
  }));
  db.user.count.mockResolvedValue(2);
  db.encounter.count.mockResolvedValue(8);
  db.claim.count.mockResolvedValue(3);
  db.medicalRecord.count.mockResolvedValue(6);
  db.codingSuggestion.count.mockResolvedValue(4);
  db.$queryRaw.mockResolvedValue([{ total: 1 }]);
  db.encounter.groupBy.mockResolvedValue([{ status: 'OPEN', _count: { _all: 8 } }]);
  db.claim.groupBy.mockResolvedValue([{ status: 'REJECTED', _count: { _all: 3 } }]);
  db.aiAnalysis.findMany.mockResolvedValue([]);
  db.auditLog.findMany.mockResolvedValue([]);
  db.auditLog.count.mockResolvedValue(0);
});

test.each(['dashboard/summary', 'dashboard/statistics', 'dashboard/recent-activity', 'audit-logs'])(
  '%s requires authentication', async path => {
    await request(app).get('/api/v1/' + path).expect(401);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

test.each(roles)('%s sees only permitted counts, groups and actions', async name => {
  role = name;
  const summary = await get('dashboard/summary').expect(200);
  const stats = await get('dashboard/statistics').expect(200);
  expect(summary.headers['cache-control']).toBe('no-store');
  expect(summary.body.data).toEqual({
    totalEncounters: 8, recordsAnalyzed: 6, pendingReviews: 4, potentialDenialRisks: 1,
    ...(name === 'ADMIN' && { pendingApprovals: 2 }),
    ...(name === 'BILLING_SPECIALIST' && { claimsRequiringFollowUp: 3 }),
    quickActions: expect.arrayContaining(['OPEN_CHAT', {
      ADMIN: 'REVIEW_ACCOUNTS', BILLING_SPECIALIST: 'FOLLOW_UP_CLAIMS',
      REVIEWER: 'REVIEW_SUGGESTIONS', CODER: 'ANALYZE_RECORD',
    }[name]]),
  });
  expect(stats.body.data).toEqual({
    encounterStatus: { OPEN: 8 }, ...(name === 'BILLING_SPECIALIST' && { claimStatus: { REJECTED: 3 } }),
  });
  expect(db.medicalRecord.count.mock.calls[0][0].where.status).toBe('ANALYZED');
  expect(db.codingSuggestion.count.mock.calls[0][0].where.reviewStatus).toBe('SUGGESTED');
  if (name !== 'ADMIN') {
    expect(db.user.count).not.toHaveBeenCalled();
    expect(summary.body.data.quickActions).not.toContain('VIEW_AUDIT_LOGS');
  } else expect(db.user.count.mock.calls[0][0].where.accountStatus).toBe('PENDING');
  if (name !== 'BILLING_SPECIALIST') {
    expect(db.claim.count).not.toHaveBeenCalled();
    expect(db.claim.groupBy).not.toHaveBeenCalled();
    expect(summary.body.data.quickActions).not.toContain('FOLLOW_UP_CLAIMS');
  } else {
    expect(db.claim.count.mock.calls[0][0].where.status).toEqual({ in: ['PENDING_INFO', 'REJECTED'] });
  }
});

test('risk query selects latest run including a newer clean run before joining non-low risks', async () => {
  db.$queryRaw.mockImplementation((parts, ...values) => {
    const sql = parts.join('?').replace(/\s+/g, ' ');
    expect(sql).toMatch(/DISTINCT ON \(v.encounter_id\).*ORDER BY v.encounter_id, v.created_at DESC, v.id DESC.*JOIN denial_risks r ON r.run_id = latest.id AND r.encounter_id = latest.encounter_id WHERE r.risk_level IN \('MEDIUM', 'HIGH'\)/);
    expect(values).toEqual([new Date('2026-02-01'), new Date('2026-02-01'), new Date('2026-02-28'), new Date('2026-02-28')]);
    return [{ total: 0 }];
  });
  const { body } = await get('dashboard/summary?startDate=2026-02-01&endDate=2026-02-28').expect(200);
  expect(body.data.potentialDenialRisks).toBe(0);
  expect(db.encounter.count.mock.calls[0][0].where.encounterDate).toEqual({
    gte: new Date('2026-02-01'), lt: new Date('2026-03-01'),
  });
});

test('recent activity projects only public analysis metadata, honors dates and bounds', async () => {
  const item = { id: 1, status: 'ANALYZED', createdAt: '2026-02-01T12:00:00.000Z' };
  db.aiAnalysis.findMany.mockResolvedValue([item]);
  const { body } = await get('dashboard/recent-activity?limit=2&endDate=2026-02-01').expect(200);
  expect(body.data).toEqual({ analyses: [item] });
  expect(db.aiAnalysis.findMany).toHaveBeenCalledWith({
    take: 2, where: { createdAt: { lt: new Date('2026-02-02') } },
    select: { id: true, status: true, createdAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
});

test('empty dashboard and strict date and role filters', async () => {
  for (const table of [db.encounter, db.medicalRecord, db.codingSuggestion]) table.count.mockResolvedValue(0);
  db.$queryRaw.mockResolvedValue([{ total: 0 }]);
  db.encounter.groupBy.mockResolvedValue([]);
  expect((await get('dashboard/summary').expect(200)).body.data).toMatchObject({
    totalEncounters: 0, recordsAnalyzed: 0, pendingReviews: 0, potentialDenialRisks: 0,
  });
  expect((await get('dashboard/statistics').expect(200)).body.data).toEqual({ encounterStatus: {} });
  expect((await get('dashboard/recent-activity').expect(200)).body.data.analyses).toEqual([]);
  for (const path of ['summary?startDate=2026-02-29', 'statistics?startDate=2025-01-01&endDate=2024-01-01',
    'summary?role=ADMIN', 'recent-activity?limit=51']) await get('dashboard/' + path).expect(400);
});

test.each(roles.slice(1))('%s cannot retrieve audit events', async name => {
  role = name;
  await get('audit-logs').expect(403);
  expect(db.auditLog.findMany).not.toHaveBeenCalled();
});

test('admin audit filters, safe actor projection, deterministic pagination and empty results', async () => {
  role = 'ADMIN';
  const { body } = await get('audit-logs?page=2&limit=5&userId=7&action=CHAT_MESSAGE_SENT&startDate=2026-01-01&endDate=2026-01-31').expect(200);
  expect(body.data).toEqual([]);
  expect(body.meta).toEqual({ page: 2, limit: 5, total: 0, totalPages: 0 });
  const query = db.auditLog.findMany.mock.calls[0][0];
  expect(query).toMatchObject({
    take: 5, skip: 5, orderBy: [{ timestamp: 'desc' }, { id: 'desc' }],
    where: { userId: 7, action: 'CHAT_MESSAGE_SENT', timestamp: { gte: new Date('2026-01-01'), lte: new Date('2026-01-31') } },
  });
  expect(db.auditLog.count).toHaveBeenCalledWith({ where: query.where });
  expect(JSON.stringify(query.select)).not.toMatch(/password|tokenVersion|content|extractedJson/i);
  await get('audit-logs?startDate=2026-01-31&endDate=2026-01-01').expect(400);
  await get('audit-logs?action=UNRECOGNIZED').expect(400);
});
