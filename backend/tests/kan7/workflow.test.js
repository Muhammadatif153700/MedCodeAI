process.env.JWT_SECRET = require('node:crypto').randomBytes(32).toString('hex');

const request = require('supertest');
const { fixture, syncValidation } = require('./fixtures');
const mockPrisma = {
  user: { findUnique: jest.fn() },
  encounter: { findUnique: jest.fn(), updateMany: jest.fn() },
  codingSuggestion: { findMany: jest.fn() },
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
jest.mock('../../src/config/prisma', () => ({ prisma: mockPrisma }));
// Exercise the actual app, production router, auth, validation, error handlers and lifecycle code.
const app = require('../../src/app');
const { signAccessToken } = require('../../src/modules/auth/jwt.util');
const { pollBatch } = require('../../src/modules/claims/claim.worker');
const payer = require('../../src/modules/claims/mock-payer');
const { renderReport } = require('../../src/modules/reports/report.pdf');
const token = signAccessToken({ userId: 4 });
const db = mockPrisma;
let state;

beforeEach(() => {
  state = fixture();
  db.user.findUnique.mockImplementation(() => state.user);
  db.encounter.findUnique.mockImplementation(() => state.encounter);
  db.encounter.updateMany.mockImplementation(({ data }) => {
    Object.assign(state.encounter, data);
    return { count: 1 };
  });
  db.codingSuggestion.findMany.mockImplementation(() => state.codes);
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
const formPath = '/encounters/11/claim-form';
const createPath = '/encounters/11/claims';
const reportPath = '/encounters/11/reports';
const poll = () => api('post', '/claims/8/poll');
const preview = async () => (await api('get', formPath).expect(200)).body.data;
const prepare = async (edits = {}) => {
  const { sourceVersion } = await preview();
  return (await api('post', createPath, { sourceVersion, ...edits }).expect(201)).body.data.claim;
};
const submit = claim => api('post', '/claims/8/submit', { confirmed: true, revision: claim.revision });
const edit = (claim, edits) => api('patch', '/claims/8', {
  revision: claim.revision, sourceVersion: claim.formDataJson.sourceVersion, ...edits,
});

describe('KAN-7 access control and input contracts', () => {
  test.each([
    ['get', formPath], ['post', createPath], ['get', '/claims'], ['get', '/claims/8'],
    ['patch', '/claims/8'], ['post', '/claims/8/submit'], ['post', '/claims/8/appeal'],
    ['post', '/claims/8/poll'], ['get', '/reports'], ['get', '/reports/1'],
    ['post', reportPath], ['get', '/reports/1/export'],
  ])('%s %s requires a valid JWT', async (method, path) => {
    await request(app)[method]('/api/v1' + path).expect(401);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  test('unrelated routes still work', async () => {
    await request(app).get('/api/v1/health').expect(200);
    await request(app).get('/api/v1/payers/rates').expect(401);
  });

  test.each(['ADMIN', 'REVIEWER', 'CODER'])('%s cannot read or mutate claims', async name => {
    state.user.role.name = name;
    await api('get', formPath).expect(403);
    await api('get', '/claims').expect(403);
    await api('post', '/claims/8/submit', {}).expect(403);
    await poll().expect(403);
    expect(db.claim.findUnique).not.toHaveBeenCalled();
  });

  test('reviewers can view a saved report but cannot generate or export', async () => {
    state.user.role.name = 'REVIEWER';
    state.report = { id: 1, status: 'GENERATED' };
    await api('get', '/reports/1').expect(200);
    await api('post', reportPath).expect(403);
    await api('get', '/reports/1/export').expect(403);
  });

  test.each(['/claims/-2', '/claims/2147483648', '/claims?status=X', '/claims?needsFollowUp=1',
    '/reports?limit=101', '/reports/1/export?print=1', '/claims?page=1&page=2'])('rejects %s', async path => {
    await api('get', path).expect(400);
  });

  test('client cannot set status, codes, user identity or a mock receipt', async () => {
    await api('post', createPath, { sourceVersion: 'f'.repeat(64), codes: [], status: 'PAID' }).expect(400);
    await api('post', '/claims/8/submit', { revision: 3, confirmed: true, submittedBy: 1 }).expect(400);
    await api('post', '/claims/8/poll', { status: 'PAID', externalRef: 'bad' }).expect(400);
    await api('post', reportPath, { generatedBy: 1 }).expect(400);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  test('unknown IDs and raw persistence errors are handled safely', async () => {
    await api('get', '/claims/8').expect(404);
    await api('get', '/reports/1').expect(404);
    db.encounter.findUnique.mockResolvedValueOnce(null);
    await api('get', formPath).expect(404);
    db.report.findUnique.mockRejectedValueOnce(new Error('private database text'));
    const response = await api('get', '/reports/1').expect(500);
    expect(response.text).not.toContain('private database text');
  });
});

describe('UC-25 and UC-26 claim preparation and submission', () => {
  test('preview is read-only and includes only reviewed codes and modifiers', async () => {
    const { form, sourceVersion, missingFields } = await preview();
    expect(sourceVersion).toMatch(/^[0-9a-f]{64}$/);
    expect(missingFields).toEqual([]);
    expect(form.codes[1]).toMatchObject({ code: 'SYN-CPT-001', units: 2, modifiers: ['SM1'] });
    expect(form.patient.memberId).toBe('DEMO-77');
    expect(db.claim.create).not.toHaveBeenCalled();
    expect(db.codingSuggestion.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { analysis: { record: { encounterId: 11 } }, reviewStatus: { not: 'REJECTED' } },
    }));
  });

  test('missing fields are identified, and cannot be masked by client input', async () => {
    state.encounter.patient.memberId = ' ';
    const { sourceVersion, missingFields } = await preview();
    expect(missingFields).toEqual(['patient.memberId']);
    await api('post', createPath, { sourceVersion }).expect(422);
    expect(state.claim).toBeNull();
  });

  test.each([
    ['no validation', s => { s.encounter.validationResults = []; }],
    ['failed check', s => { s.encounter.validationResults.push({ status: 'FAILED' }); }],
    ['unvalidated encounter', s => { s.encounter.status = 'CODING_IN_PROGRESS'; }],
    ['high risk', s => { s.encounter.denialRisks[0].riskLevel = 'HIGH'; }],
    ['no approved codes', s => { s.codes = []; }],
    ['pending code', s => { s.codes[1].reviewStatus = 'SUGGESTED'; }],
    ['pending modifier', s => { s.codes[1].modifiers[0].reviewStatus = 'SUGGESTED'; }],
  ])('rechecks %s before sending', async (_label, invalidate) => {
    const claim = await prepare();
    invalidate(state);
    await submit(claim).expect(400);
    expect(state.claim.status).toBe('READY');
    expect(state.claim.externalRef).toBeUndefined();
  });

  test('draft from synthetic seed can be prepared without creating another claim', async () => {
    state.claim = { id: 8, status: 'DRAFT', encounterId: 11 };
    const { sourceVersion } = await preview();
    await api('post', createPath, { sourceVersion }).expect(200);
    expect(db.claim.create).not.toHaveBeenCalled();
    expect(state.claim.status).toBe('READY');
    await api('post', createPath, { sourceVersion }).expect(409);
  });

  test('changes to the underlying form or a later edit invalidate confirmation', async () => {
    const claim = await prepare();
    state.codes[1].units++;
    await submit(claim).expect(409);
    await api('get', formPath).expect(409);
    state.encounter.validationResults.push({ id: 2, status: 'PASSED', ruleType: 'CLAIM_EDIT', message: 'Rechecked' });
    syncValidation(state, { newRun: true });
    const { sourceVersion } = await preview();
    const updated = (await edit(claim, { sourceVersion, billingNote: 'Reviewed' }).expect(200)).body.data.claim;
    expect(updated.formDataJson.form.codes[1].units).toBe(3);
    await submit(claim).expect(409);
    await submit(updated).expect(200);
  });

  test('a newer validation run never authorizes a claim with different codes, modifiers or units', async () => {
    const claim = await prepare();
    // Coding changes and is revalidated with a newer run ID. The old claim was
    // prepared from different inputs and must not reuse the newer evidence.
    state.codes[1].cptCode = 'SYN-CPT-002';
    state.codes[1].modifiers = [{ modifierCode: 'SM1', reviewStatus: 'ACCEPTED' }];
    syncValidation(state, { newRun: true });
    expect(state.validationRun.id).toBe(2);
    await submit(claim).expect(409);
    expect(state.claim.status).toBe('READY');
    expect(state.claim.externalRef).toBeUndefined();

    // A tampered stored claim payload cannot smuggle different codes past the
    // fresh validation gate: submission re-derives and persists validated data.
    state.claim = null;
    state.events = [];
    const fresh = await prepare();
    state.claim.formDataJson.form.codes[1].units = 99;
    state.claim.formDataJson.form.codes[1].code = 'SYN-CPT-999';
    const submitted = (await submit(fresh).expect(200)).body.data.claim;
    expect(submitted.formDataJson.form.codes[1]).toMatchObject({
      code: 'SYN-CPT-002',
      units: 2,
      modifiers: ['SM1'],
    });
  });

  test('explicit confirmation, reference, history and shared encounter transition are atomic', async () => {
    const claim = await prepare({ billingNote: 'Synthetic note for test' });
    expect(claim.statusHistory.map(e => e.status)).toEqual(['DRAFT', 'VALIDATED', 'READY']);
    await api('post', '/claims/8/submit', { revision: claim.revision, confirmed: false }).expect(400);
    const result = (await submit(claim).expect(200)).body.data.claim;
    expect(result).toMatchObject({ submittedBy: 4, externalRef: 'MOCK-8-3', status: 'SUBMITTED' });
    expect(state.encounter.status).toBe('CLAIM_SUBMITTED');
    expect(db.encounter.updateMany).toHaveBeenCalledWith({
      where: { id: 11, status: 'VALIDATED' }, data: { status: 'CLAIM_SUBMITTED' },
    });
    expect(state.logs.map(l => l.action)).toEqual(expect.arrayContaining([
      'CLAIM_CREATED', 'CLAIM_SUBMITTED', 'ENCOUNTER_UPDATED',
    ]));
    expect(JSON.stringify(state.logs)).not.toMatch(/Sample Patient|DEMO-77|Synthetic note/);
    await submit(claim).expect(409);
    expect(db.encounter.updateMany).toHaveBeenCalledTimes(1);
    await api('get', '/claims/8').expect(200);
  });

  test('mock payer failure leaves READY and supports retry', async () => {
    const claim = await prepare();
    jest.spyOn(payer, 'submit').mockImplementationOnce(() => { throw new Error('private failure'); });
    const response = await submit(claim).expect(502);
    expect(response.text).not.toMatch(/private failure/);
    expect(state.claim.status).toBe('READY');
    await submit(claim).expect(200);
  });

  test('audit or shared lifecycle failure rolls back all submission writes', async () => {
    const claim = await prepare();
    db.auditLog.create.mockRejectedValueOnce(new Error('audit failed'));
    await submit(claim).expect(500);
    expect(state.claim.status).toBe('READY');
    db.encounter.updateMany.mockResolvedValueOnce({ count: 0 });
    await submit(claim).expect(409);
    expect(state.encounter.status).toBe('VALIDATED');
    expect(state.claim.status).toBe('READY');
    expect(state.events).toHaveLength(3);
    expect(state.logs.some(l => l.action === 'CLAIM_SUBMITTED')).toBe(false);
  });

  test('serialization failures and lost conditional writes return conflict', async () => {
    db.$transaction.mockRejectedValueOnce({ code: 'P2034' });
    await api('get', formPath).expect(409);
    const claim = await prepare();
    db.claim.updateMany.mockResolvedValueOnce({ count: 0 });
    await submit(claim).expect(409);
    expect(state.claim.status).toBe('READY');
  });
});

describe('UC-27 tracking, scheduled polling, follow-up and appeals', () => {
  test('the worker advances a claim once per pass until paid', async () => {
    await submit(await prepare()).expect(200);
    for (const status of ['IN_PROCESS', 'ACCEPTED', 'PAID']) {
      await expect(pollBatch(4)).resolves.toEqual({ updated: 1, failed: 0 });
      expect(state.claim.status).toBe(status);
    }
    expect(db.claim.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ status: { in: Object.keys(payer.transitions) } }),
    }));
    await poll().expect(409);
  });

  test('an unapproved worker actor cannot poll', async () => {
    state.user.isActive = false;
    await expect(pollBatch(4)).rejects.toThrow(/approved billing account/);
    expect(db.claim.findMany).not.toHaveBeenCalled();
  });

  test('a failed status check does not advance the claim', async () => {
    await submit(await prepare()).expect(200);
    jest.spyOn(payer, 'checkStatus').mockReturnValueOnce('PAID');
    await poll().expect(502);
    expect(state.claim.status).toBe('SUBMITTED');
  });

  test('pending authorization triggers dated follow-up and requires a response', async () => {
    state.encounter.plan.authRequired = true;
    state.encounter.validationResults[0].status = 'WARNING';
    syncValidation(state);
    await submit(await prepare()).expect(200);
    await poll().expect(200);
    const pending = (await poll().expect(200)).body.data.claim;
    expect(pending).toMatchObject({ status: 'PENDING_INFO', needsFollowUp: true });
    expect(pending.followUpDate.slice(0, 10)).toBe(new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10));
    expect(state.logs.at(-1)).toMatchObject({ action: 'CLAIM_FOLLOW_UP_RECORDED', entity: 'CLAIM_STATUS_HISTORY' });
    await edit(pending, { billingNote: 'Still missing' }).expect(400);
    const response = await edit(pending, { authorizationNumber: 'TEST-AUTH' }).expect(200);
    expect(response.body.data.claim).toMatchObject({ status: 'IN_PROCESS', needsFollowUp: false, followUpDate: null });
    await poll().expect(200);
    expect(state.claim.status).toBe('ACCEPTED');
  });

  test('rejected claims are corrected and resubmitted with a new receipt', async () => {
    const claim = await prepare({ authorizationNumber: 'MOCK-REJECT' });
    const first = (await submit(claim).expect(200)).body.data.claim;
    await poll().expect(200);
    const rejected = (await poll().expect(200)).body.data.claim;
    expect(rejected).toMatchObject({ needsFollowUp: true, status: 'REJECTED' });
    await submit(rejected).expect(409);
    await edit(rejected, { authorizationNumber: 'MOCK-REJECT' }).expect(400);
    const corrected = (await edit(rejected, { authorizationNumber: 'CORRECT' }).expect(200)).body.data.claim;
    expect(corrected.status).toBe('CORRECTED');
    const next = (await submit(corrected).expect(200)).body.data.claim;
    expect(next.status).toBe('RESUBMITTED');
    expect(next.externalRef).not.toBe(first.externalRef);
    expect(db.encounter.updateMany).toHaveBeenCalledTimes(1);
    await poll().expect(200);
    expect(state.claim.status).toBe('IN_PROCESS');
  });

  test('denied claims stop polling, allow an explicit appeal and then close', async () => {
    await submit(await prepare({ authorizationNumber: 'MOCK-DENY' })).expect(200);
    await poll().expect(200);
    const { status, revision } = (await poll().expect(200)).body.data.claim;
    expect(status).toBe('DENIED');
    await poll().expect(409);
    await api('post', '/claims/8/appeal', { revision, reason: 'Synthetic appeal' }).expect(200);
    expect(state.claim.status).toBe('APPEALED');
    await poll().expect(200);
    expect(state.claim.status).toBe('CLOSED');
    await poll().expect(409);
  });

  test('status table supports follow-up filtering and omits form content', async () => {
    db.claim.findMany.mockResolvedValueOnce([{ id: 8, status: 'REJECTED', statusHistory: [{ id: 3 }] }]);
    db.claim.count.mockResolvedValueOnce(11);
    const response = await api('get', '/claims?needsFollowUp=true&limit=5&page=2&encounterId=11').expect(200);
    expect(response.body.meta).toEqual({ total: 11, limit: 5, page: 2, totalPages: 3 });
    expect(response.body.data[0].needsFollowUp).toBe(true);
    const query = db.claim.findMany.mock.calls[0][0];
    expect(query.where).toMatchObject({ encounterId: 11, AND: { status: { in: ['PENDING_INFO', 'REJECTED'] } } });
    expect(query.select.formDataJson).toBeUndefined();
  });
});

describe('UC-23 and UC-24 report snapshots, export and print', () => {
  test.each(['ADMIN', 'BILLING_SPECIALIST', 'CODER'])('%s may generate and export an immutable report', async name => {
    state.user.role.name = name;
    const res = await api('post', reportPath).expect(201);
    expect(res.body.data.report).toMatchObject({
      generatedBy: 4, status: 'GENERATED', encounterId: 11,
      contentJson: { patientId: 7, rates: [{ rate: '125.00' }], requirements: [{ ruleType: 'POLICY' }] },
    });
    expect(res.text).not.toMatch(/memberId|Sample Patient|supportingText|extractedJson/);
    expect(db.payerRule.findMany.mock.calls[0][0].where).toMatchObject({
      payerId: 1, OR: [{ planId: null }, { planId: 2 }], effectiveDate: { lte: new Date('2026-10-12') },
    });
    expect(db.rateReference.findMany.mock.calls[0][0]).toMatchObject({
      where: { payerId: 1, code: { in: ['SYN-CPT-001'] }, placeOfService: '11' },
      distinct: ['code', 'geoArea'],
    });
    state.encounter.provider.name = 'Later edit';
    const exported = await api('get', '/reports/1/export')
      .expect('Content-Type', /pdf/).expect('Cache-Control', 'no-store')
      .expect('Content-Disposition', /attachment/).expect(200);
    expect(exported.body.toString('ascii', 0, 8)).toBe('%PDF-1.4');
    expect(exported.body.toString('ascii')).toContain(Buffer.from('Sample Clinic').toString('hex'));
    expect(state.report.status).toBe('EXPORTED');
    expect(state.logs.map(l => l.action)).toEqual(['REPORT_GENERATED', 'REPORT_EXPORTED']);
    await api('get', '/reports/1/export?print=true').expect('Content-Disposition', /inline/).expect(200);
  });

  test('report needs recorded validation and a matching payer/plan', async () => {
    state.encounter.status = 'OPEN';
    await api('post', reportPath).expect(400);
    state.encounter.status = 'VALIDATED';
    state.encounter.plan.payerId = 8;
    await api('post', reportPath).expect(409);
    expect(state.report).toBeNull();
  });

  test('report listing is paginated without returning the full snapshot', async () => {
    db.report.findMany.mockResolvedValueOnce([{ id: 1 }]);
    db.report.count.mockResolvedValueOnce(1);
    const res = await api('get', '/reports?encounterId=11').expect(200);
    expect(res.body.meta).toMatchObject({ page: 1, total: 1, limit: 20 });
    expect(db.report.findMany.mock.calls[0][0].select.contentJson).toBeUndefined();
  });

  test('rendering and audit failures never mark a report exported', async () => {
    await api('post', reportPath).expect(201);
    db.auditLog.create.mockRejectedValueOnce(new Error('audit unavailable'));
    await api('get', '/reports/1/export').expect(500);
    expect(state.report.status).toBe('GENERATED');
    state.report.contentJson = null;
    const failed = await api('get', '/reports/1/export').expect(500);
    expect(failed.body.error.code).toBe('REPORT_RENDER_FAILED');
    expect(state.report.status).toBe('GENERATED');
    expect(state.logs).toHaveLength(1);
  });

  test('long reports paginate with correct page numbers, xref and safe text encoding', async () => {
    await api('post', reportPath).expect(201);
    state.report.contentJson.validationResults = Array(60).fill({
      status: 'WARNING', ruleType: 'TEST', message: '() endstream /JavaScript ' + 'W'.repeat(95),
    });
    const pdf = renderReport(state.report).toString('ascii');
    expect(pdf).not.toContain('/JavaScript');
    expect(pdf).toContain(Buffer.from('Page 1').toString('hex'));
    expect(pdf).toContain(Buffer.from('Page 2').toString('hex'));
    expect(pdf).not.toContain(Buffer.from('Page 0').toString('hex'));
    const xref = Number(pdf.match(/startxref\n(\d+)/)[1]);
    expect(pdf.slice(xref, xref + 4)).toBe('xref');
    const offsets = [...pdf.matchAll(/(\d{10}) 00000 n /g)];
    offsets.forEach(([, position], i) => expect(pdf.slice(Number(position))).toMatch(new RegExp('^' + (i + 1) + ' 0 obj')));
  });
});

test('Postman walkthrough reaches PAID on the shared Express app with synthetic Prisma fixtures', async () => {
  const newman = require('newman');
  const { once } = require('node:events');
  const collection = require('../../../postman/MedCodeAI-KAN7.postman_collection.json');
  db.report.findMany.mockImplementation(() => [{ id: state.report.id }]);
  db.report.count.mockResolvedValue(1);
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const summary = await new Promise((resolve, reject) => {
      newman.run({
        collection: structuredClone(collection),
        envVar: [
          { key: 'baseUrl', value: 'http://127.0.0.1:' + server.address().port + '/api/v1' },
          { key: 'billingToken', value: token },
          { key: 'encounterId', value: '11' },
        ],
        reporters: [], timeoutRequest: 5000,
      }, (error, result) => error ? reject(error) : resolve(result));
    });
    expect(summary.run.failures.map(f => f.error.message)).toEqual([]);
    expect(summary.run.stats.requests.total).toBe(collection.item.length);
    expect(summary.run.stats.assertions.total).toBe(39);
    expect(state.claim.status).toBe('PAID');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}, 25000);
