// Direct execution always mocks coding. Only the separate live CLI supplies a provider.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const axios = require('axios');
const { target, verify } = require('./phase6c-target');

const origin = 'http://127.0.0.1:8000';
const provider = 'http://127.0.0.1:1/mock-coding';
const modelDir = path.resolve(__dirname, '../../ml-service');
const billing = 'BILLING_SPECIALIST';
const validation = '/validation/process-encounter';
const note = 'Synthetic classroom encounter. Diagnosis example. Right-side service example. Equipment example.';
let stage = 'guard';

// The provider request still goes through the normal schema, evidence and reference checks.
// This fixture has no access to the benchmark or to any external transport.
async function mockProvider(url, request) {
  assert.equal(url, provider);
  assert.equal(JSON.parse(request.body).messages[1].content, note);
  const example = (code, supportingText) => ({
    code, supportingText, description: 'Synthetic identifier', reason: 'Classroom fixture', units: 1,
  });
  const output = {
    clinical: { diagnoses: [], procedures: [], medications: [], summary: 'Synthetic classroom exercise' },
    icd10: [example('I10', 'Diagnosis example')],
    cpt: [{ ...example('73562', 'Right-side service example'), modifiers: ['RT'] }],
    hcpcs: [{ ...example('E0135', 'Equipment example'), modifiers: [] }],
  };
  return { status: 200, ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(output) } }] }) };
}

async function withModels(env, token, work, pins = {
  compatibility: 'd089923d7437d388a62992d66c5f02439ac155a9782e49d48297d6d2c403196f',
  denial_risk: '8f95883b0707ad2a48d9c3195f03aafe252d547834894bd9e113186831280dfc',
}) {
  // Use the existing Uvicorn context manager. Closing stdin requests graceful shutdown.
  const launcher = `
import asyncio, sys
from training.verify import running
from app.main import app
async def main():
    async with running(app):
        print("listening", flush=True)
        await asyncio.to_thread(sys.stdin.readline)
asyncio.run(main())
`;
  const python = path.join(modelDir, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const runtime = Object.fromEntries(Object.entries(env).filter(([key]) =>
    /^(path|pathext|systemroot|windir|temp|tmp|home|userprofile|appdata|localappdata|lang)$/i.test(key)));
  const child = spawn(python, ['-I', '-c', `import sys;sys.path.insert(0,${JSON.stringify(modelDir)})\n${launcher}`], {
    cwd: modelDir, stdio: ['pipe', 'pipe', 'inherit'], env: {
      ...runtime, ML_SERVICE_TOKEN: token, ML_SERVICE_HOST: '127.0.0.1', ML_SERVICE_PORT: '8000',
      ML_COMPATIBILITY_MANIFEST_SHA256: pins.compatibility,
      ML_DENIAL_RISK_MANIFEST_SHA256: pins.denial_risk,
    },
  });
  const closed = once(child, 'close');
  const lines = createInterface({ input: child.stdout });
  try {
    const [signal] = await Promise.race([once(lines, 'line'), closed]);
    assert.equal(signal, 'listening');
    const ready = await axios.get(`${origin}/ready`, { timeout: 5000, proxy: false, maxRedirects: 0 });
    assert.equal(ready.data.ready, true);
    assert.equal(ready.data.compatibility.model_version, 'synthetic-compatibility-v1');
    assert.equal(ready.data.denial_risk.model_version, 'synthetic-denial_risk-v1');
    console.log('FastAPI ready: both pinned v1 models loaded');
    await work();
  } finally {
    child.stdin.end();
    const [code] = await closed;
    assert.equal(code, 0);
    console.log('Uvicorn stopped');
  }
}

async function main(live) {
  const env = target({ coldStart: Boolean(live) });
  await verify(env);
  const token = randomBytes(48).toString('base64url');
  Object.assign(process.env, env, live ? live.settings : {
    MEDCODE_LLM_PROVIDER: 'openai', MEDCODE_LLM_URL: provider,
    MEDCODE_LLM_MODEL: 'synthetic-transport', MEDCODE_LLM_API_KEY: randomBytes(32).toString('hex'),
  });
  const upload = fs.mkdtempSync(path.join(os.tmpdir(), 'phase6c-smoke-'));
  Object.assign(process.env, { MEDICAL_UPLOAD_DIR: upload, ML_API_URL: origin, ML_SERVICE_TOKEN: token });
  if (!live) global.fetch = mockProvider;
  const calls = [];
  axios.interceptors.request.use(config => {
    const url = new URL(config.url);
    assert.equal(url.origin, origin);
    assert.equal(config.proxy, false);
    assert.equal(config.maxRedirects, 0);
    if (url.pathname !== '/ready') {
      assert(['/v1/validate', '/v1/denial-risk'].includes(url.pathname));
      assert(config.headers.Authorization === `Bearer ${token}`);
      calls.push(url.pathname);
    }
    return config;
  });
  const { app, prisma, request, createTracker, cleanupTracked, disconnectPrisma,
    createSyntheticUser, loginUser, uniqueTag, uniqueNpi } = require('../tests/integration/helpers');
  const tracker = createTracker();
  const actors = {};
  const tag = uniqueTag('ml');
  const day = '2030-06-11';
  const dashboard = `/dashboard/summary?startDate=${day}&endDate=${day}`;
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  async function api(role, method, url, body, expected = 200) {
    stage = `${method} ${url.split('?')[0]}`;
    const call = request(server)[method](`/api/v1${url}`).set('Authorization', `Bearer ${actors[role].token}`);
    const res = await (body === undefined ? call : call.send(body));
    if (res.status !== expected) {
      console.error('Unexpected API status', res.status, res.body.error?.code);
      throw Error('Request failed');
    }
    return Buffer.isBuffer(res.body) ? res.body : res.body.data;
  }
  const create = (role, url, body) => api(role, 'post', url, body, 201);
  async function createEncounter(patientId, providerId, plan) {
    const { encounter } = await create('CODER', '/encounters', {
      patientId, providerId, payerId: plan.payerId, planId: plan.id, encounterDate: day, placeOfService: '11',
    });
    const encounterId = encounter.id;
    tracker.encounterIds.push(encounterId);
    return encounterId;
  }
  async function reviewedEncounter(patientId, providerId, plan) {
    const encounterId = await createEncounter(patientId, providerId, plan);
    const { record } = await create('CODER', '/records', {
      encounterId, fileName: 'academic.txt', mimeType: 'text/plain', contentBase64: Buffer.from(note).toString('base64'),
    });
    tracker.medicalRecordIds.push(record.id);
    const { analysis } = await create('CODER', `/coding/records/${record.id}/analyze`, {});
    tracker.aiAnalysisIds.push(analysis.id);
    const codes = analysis.codingSuggestions;
    assert.deepEqual(codes.map(c => c.icd10Code || c.cptCode || c.hcpcsCode).sort(), ['73562', 'E0135', 'I10']);
    for (const item of codes) {
      const base = `/coding/suggestions/${item.id}`;
      if (item.codeType === 'CPT') {
        assert.equal(item.modifiers[0].modifierCode, 'RT');
        await api('REVIEWER', 'patch', `${base}/modifiers/RT/review`, { status: 'ACCEPTED' });
      }
      await api('REVIEWER', 'patch', `${base}/review`, { status: 'ACCEPTED' });
    }
    assert.equal(await prisma.codingSuggestion.count({
      where: { analysisId: analysis.id, reviewStatus: 'ACCEPTED', reviewedBy: actors.REVIEWER.id },
    }), 3);
    return encounterId;
  }
  try {
    stage = 'authenticate';
    for (const role of ['ADMIN', 'CODER', 'REVIEWER', billing]) {
      const { user, password } = await createSyntheticUser(tracker, role, { password: randomBytes(32).toString('hex') });
      const result = await loginUser(user.email, password);
      assert.equal(result.status, 200);
      actors[role] = { id: user.id, token: result.body.data.token };
    }
    const context = { api, create, actors, tracker, prisma };
    if (live?.chat) return await live.chat(context);
    const before = await api(billing, 'get', dashboard);
    const { patient } = await create('CODER', '/patients', {
      name: `Synthetic ${tag}`, gender: 'Female', dob: '1990-01-01', memberId: `DEMO-${tag}`,
    });
    tracker.patientIds.push(patient.id);
    const { provider: clinician } = await create('ADMIN', '/providers', {
      name: `Synthetic ${tag}`, npi: uniqueNpi(), specialty: 'Academic demonstration',
    });
    tracker.providerIds.push(clinician.id);
    const plan = await prisma.insurancePlan.findFirstOrThrow({
      where: { authRequired: false }, orderBy: { id: 'asc' },
    });
    const encounterId = live ? await createEncounter(patient.id, clinician.id, plan)
      : await reviewedEncounter(patient.id, clinician.id, plan);
    const approved = live && await live.document({ ...context, encounterId });
    if (live?.documentOnly) return;
    const base = `/encounters/${encounterId}`;
    stage = 'model startup';
    await withModels(env, token, async () => {
      const data = await api(billing, 'post', validation, { encounterId });
      const runId = data.validation.runId;
      assert.equal(data.validation.mode, 'RULES_AND_ML');
      assert(['PASSED', 'WARNING'].includes(data.validation.overallStatus));
      assert.equal(data.mlDenialRisk.status, 'AVAILABLE');
      assert.equal(data.mlSuggestions.model_version, 'synthetic-compatibility-v1');
      assert.equal(data.mlDenialRisk.model_version, 'synthetic-denial_risk-v1');
      const run = await prisma.validationRun.findUniqueOrThrow({
        where: { id: runId }, include: { results: true, denialRisks: true },
      });
      assert.equal(run.encounterId, encounterId);
      assert.equal(run.snapshotHash, data.validation.snapshotHash);
      assert(run.results.length && run.denialRisks.length);
      assert(run.results.every(row => row.runId === runId && row.codingSnapshotHash === run.snapshotHash));
      assert(run.denialRisks.every(row => row.runId === runId && row.encounterId === encounterId));
      assert.deepEqual(run.mlEvidence.compatibility, data.mlSuggestions);
      assert.deepEqual(run.mlEvidence.risk, data.mlDenialRisk);
      assert(!JSON.stringify(run.mlEvidence).includes(note));
      console.log('Persisted', run.overallStatus, run.mlEvidence.indicators,
        data.mlSuggestions.findings.map(f => f.issue_type), data.mlDenialRisk);
      if (data.reviewRequired) {
        assert.equal(data.lifecycleUpdated, false);
        await api('CODER', 'post', validation, { encounterId, reviewRunId: runId }, 403);
        const review = await api(billing, 'post', validation, { encounterId, reviewRunId: runId });
        assert.equal(review.reviewed, true);
        assert.equal(review.encounterStatus, 'VALIDATED');
        const saved = await prisma.validationRun.findUniqueOrThrow({ where: { id: runId } });
        assert.equal(saved.mlEvidence.reviewedBy, actors[billing].id);
        assert.deepEqual(saved.mlEvidence.risk, data.mlDenialRisk);
        assert.equal(await prisma.auditLog.count({ where: {
          userId: actors[billing].id, entity: 'VALIDATION_RUN', entityId: runId, action: 'ML_EVIDENCE_REVIEWED',
        } }), 1);
        console.log('Billing acknowledgment persisted; coder denied');
      }
      const checked = await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId } });
      assert.equal(checked.status, 'VALIDATED');
    });

    const { report } = await create(billing, `${base}/reports`, {});
    tracker.reportIds.push(report.id);
    if (live) assert.deepEqual(report.contentJson.codes.map(c => c.code).sort(), approved);
    else assert.equal(report.contentJson.codes.length, 3);
    const pdf = await api(billing, 'get', `/reports/${report.id}/export`);
    assert(Buffer.isBuffer(pdf) && pdf.subarray(0, 5).toString() === '%PDF-');
    assert.equal((await prisma.report.findUniqueOrThrow({ where: { id: report.id } })).status, 'EXPORTED');
    const form = await api(billing, 'get', `${base}/claim-form`);
    assert.deepEqual(form.missingFields, []);
    const { claim } = await create(billing, `${base}/claims`, {
      sourceVersion: form.sourceVersion, authorizationNumber: 'MOCK-REJECT',
    });
    tracker.claimIds.push(claim.id);
    const sent = await api(billing, 'post', `/claims/${claim.id}/submit`, {
      confirmed: true, revision: claim.revision,
    });
    assert(sent.claim.externalRef.startsWith('MOCK-'));
    assert.equal((await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId } })).status, 'CLAIM_SUBMITTED');
    for (const next of ['IN_PROCESS', 'REJECTED']) {
      assert.equal((await api(billing, 'post', `/claims/${claim.id}/poll`, {})).claim.status, next);
    }
    const history = await prisma.claimStatusHistory.findMany({ where: { claimId: claim.id }, orderBy: { id: 'asc' } });
    assert.deepEqual(history.map(row => row.status), ['DRAFT', 'VALIDATED', 'READY', 'SUBMITTED', 'IN_PROCESS', 'REJECTED']);
    assert(history.at(-1).followUpDate);
    const queue = await api(billing, 'get', `/claims/follow-up?encounterId=${encounterId}`);
    assert.equal(queue.length, 1);
    assert.equal(queue[0].id, claim.id);
    assert.equal(queue[0].needsFollowUp, true);
    assert.equal(await prisma.auditLog.count({ where: {
      userId: actors[billing].id, action: 'CLAIM_FOLLOW_UP_RECORDED',
      entity: 'CLAIM_STATUS_HISTORY', entityId: history.at(-1).id,
    } }), 1);
    const after = await api(billing, 'get', dashboard);
    for (const k of ['totalEncounters', 'recordsAnalyzed', 'claimsRequiringFollowUp']) {
      assert.equal(after[k], before[k] + 1);
    }
    assert.equal(after.pendingReviews, before.pendingReviews);
    console.log('PDF bytes', pdf.length, 'claim history', history.map(row => row.status).join(' -> '),
      'follow-up and dashboard verified');

    if (!live) {
      // A different reviewed encounter exercises real connection refusal with the same Express client.
      const other = await reviewedEncounter(patient.id, clinician.id, plan);
      const offline = await api(billing, 'post', validation, { encounterId: other });
      assert.equal(offline.validation.mode, 'RULE_ONLY');
      assert.equal(offline.reviewRequired, true);
      assert.equal(offline.encounterStatus, 'CODING_IN_PROGRESS');
      const pending = await prisma.validationRun.findUniqueOrThrow({ where: { id: offline.validation.runId } });
      assert.deepEqual(pending.mlEvidence.risk, { status: 'UNAVAILABLE', reason: 'SERVICE_UNAVAILABLE' });
      assert.equal(pending.mlEvidence.compatibility.reason, 'SERVICE_UNAVAILABLE');
      console.log('Offline RULE_ONLY / UNAVAILABLE, no probability or band');
    }
    const pair = ['/v1/validate', '/v1/denial-risk'];
    assert.deepEqual(calls, live ? pair : pair.concat(pair));
    const logs = await prisma.auditLog.findMany({ where: { userId: { in: tracker.userIds } }, select: { action: true } });
    for (const action of ['USER_LOGIN_SUCCESS', 'RECORD_UPLOADED', 'AI_ANALYSIS_COMPLETED', 'CODING_SUGGESTION_ACCEPTED',
      'CLAIM_VALIDATED', 'DENIAL_RISK_ASSESSED', 'ML_VALIDATION_COMPLETED', 'ML_RISK_COMPLETED',
      ...(live ? ['CODING_SUGGESTION_REJECTED', 'CODING_SUGGESTION_EDITED']
        : ['ML_VALIDATION_RULE_ONLY', 'ML_RISK_UNAVAILABLE']), 'REPORT_GENERATED', 'REPORT_EXPORTED',
      'CLAIM_SUBMITTED', 'CLAIM_FOLLOW_UP_RECORDED']) {
      assert(logs.some(row => row.action === action), `Missing audit: ${action}`);
    }
    console.log(logs.length, 'fixture audits checked');
  } finally {
    await new Promise(resolve => server.close(resolve));
    try {
      await cleanupTracked(tracker);
      console.log('Temporary database fixtures removed; Express stopped');
    } finally {
      fs.rmSync(upload, { recursive: true, force: true });
      await disconnectPrisma();
    }
  }
}

function failure(err) {
  const location = err.stack?.split('\n').find(line => /phase6[cd]-.*\.js:\d+/.test(line));
  console.error('Smoke failed:', stage, err.code || err.name, location?.trim());
  process.exitCode = 1;
}

if (require.main === module) main().catch(failure);
module.exports = { main, failure, withModels };
