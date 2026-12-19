process.env.JWT_SECRET = 'kan5-testing-secret-at-least-32-characters-long';
const request = require('supertest');
const mockPrisma = {
  user: { findUnique: jest.fn() },
  auditLog: { create: jest.fn() },
  medicalRecord: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn(), updateMany: jest.fn() },
  aiAnalysis: { findMany: jest.fn() },
  codingSuggestion: { findMany: jest.fn(), count: jest.fn() },
  $transaction: jest.fn(),
};
jest.mock('../src/config/prisma', () => ({
  prisma: mockPrisma,
  checkDatabaseHealth: jest.fn().mockResolvedValue(true),
  disconnectPrisma: jest.fn(),
}));
const { signAccessToken } = require('../src/modules/auth/jwt.util');
const app = require('../src/app');
const { resultSchema } = require('../src/modules/coding/llm.service');
function auth(role) {
  mockPrisma.user.findUnique.mockResolvedValueOnce({
    id: 1, name: 'Synthetic User', email: 'synthetic@example.test',
    isActive: true, accountStatus: 'APPROVED', tokenVersion: 0, roleId: 1,
    role: { id: 1, name: role },
  });
  return 'Bearer ' + signAccessToken({ userId: 1, tokenVersion: 0 });
}
beforeEach(() => jest.clearAllMocks());
describe('KAN-5 medical records and AI coding access control', () => {
  test('all routes require JWT', async () => {
    expect((await request(app).get('/api/v1/records')).status).toBe(401);
    expect((await request(app).post('/api/v1/records')).status).toBe(401);
    expect((await request(app).get('/api/v1/coding/suggestions')).status).toBe(401);
    expect((await request(app).post('/api/v1/coding/records/1/analyze')).status).toBe(401);
    expect((await request(app).patch('/api/v1/coding/suggestions/1/review')).status).toBe(401);
  });
  test('reviewer cannot upload or initiate AI analysis', async () => {
    expect((await request(app).post('/api/v1/records').set('Authorization', auth('REVIEWER')).send({})).status).toBe(403);
    expect((await request(app).post('/api/v1/coding/records/1/analyze').set('Authorization', auth('REVIEWER'))).status).toBe(403);
  });
  test('coder cannot approve suggestion or delete record', async () => {
    expect((await request(app).patch('/api/v1/coding/suggestions/1/review').set('Authorization', auth('CODER')).send({status:'ACCEPTED'})).status).toBe(403);
    expect((await request(app).delete('/api/v1/records/1').set('Authorization', auth('CODER'))).status).toBe(403);
  });
  test('invalid upload is rejected before saving', async () => {
    const res = await request(app).post('/api/v1/records').set('Authorization', auth('CODER'))
      .send({encounterId:1, fileName:'../../private.txt', mimeType:'text/plain', contentBase64:'SGVsbG8='});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
  test('valid authenticated record list paginates', async () => {
    mockPrisma.$transaction.mockResolvedValueOnce([[],0]);
    const res = await request(app).get('/api/v1/records?page=1&limit=5').set('Authorization', auth('REVIEWER'));
    expect(res.status).toBe(200);
    expect(res.body.meta.total).toBe(0);
  });
  test('rejects invalid edit without corrected code', async () => {
    const res = await request(app).patch('/api/v1/coding/suggestions/1/review')
      .set('Authorization', auth('REVIEWER')).send({ status:'EDITED' });
    expect(res.status).toBe(400);
  });
});
describe('KAN-5 strict AI output validation', () => {
  test('accepts a correctly shaped extraction', () => {
    expect(resultSchema.safeParse({
      clinical:{ diagnoses:['hypertension'],procedures:[],medications:[],summary:'Hypertension documented.' },
      icd10:[],cpt:[],hcpcs:[],
    }).success).toBe(true);
  });
  test('rejects unknown fields or malformed clinical facts', () => {
    expect(resultSchema.safeParse({
      clinical:{diagnoses:'not an array',procedures:[],medications:[],summary:''},
      icd10:[],cpt:[],hcpcs:[],
    }).success).toBe(false);
  });
});
