// Loopback-only Express + real FastAPI smoke check. Replace only the database.
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const axios = require('axios');

process.env.NODE_ENV = 'test';
delete process.env.DATABASE_URL;
delete process.env.DIRECT_URL;
process.env.JWT_SECRET = randomBytes(48).toString('hex');
const origin = 'http://127.0.0.1:8000';
process.env.ML_API_URL = origin;
const mode = process.argv[2];
assert(['online', 'offline', 'unauthorized', 'risk-missing'].includes(mode));
assert(process.env.ML_SERVICE_TOKEN);
if (mode === 'unauthorized') process.env.ML_SERVICE_TOKEN = randomBytes(48).toString('hex');

const encounter = {
  id: 10, patientId: 1, payerId: 1, providerId: 1, planId: 1,
  plan: { id: 1, payerId: 1, authRequired: false },
  placeOfService: '23', encounterDate: '2026-12-01', status: 'CODING_IN_PROGRESS',
};
const suggestions = [
  { id: 1, codeType: 'ICD10', icd10Code: 'SYN-ICD-308', units: 1, reviewStatus: 'ACCEPTED' },
  { id: 2, codeType: 'ICD10', icd10Code: 'SYN-ICD-402', units: 1, reviewStatus: 'EDITED' },
  { id: 3, codeType: 'CPT', cptCode: 'SYN-CPT-303', units: 1, reviewStatus: 'ACCEPTED',
    modifiers: ['SM1', 'SM2'].map(modifierCode => ({ modifierCode, reviewStatus: 'ACCEPTED' })) },
];
let run;
const results = [], denialRisks = [], audits = [];
const store = list => ({ create: async ({ data }) => {
  const row = { id: list.length + 1, ...data };
  list.push(row);
  return row;
} });
const db = {
  user: { findUnique: async () => ({ id: 1, isActive: true, accountStatus: 'APPROVED',
    role: { name: 'BILLING_SPECIALIST' }, tokenVersion: 0 }) },
  encounter: { findUnique: async () => encounter },
  codingSuggestion: { findMany: async () => suggestions },
  medicalRecord: { findFirst: async () => ({ id: 1 }) },
  payerRule: { findMany: async () => [] },
  claimEditRule: { findMany: async () => [] },
  rateReference: { findMany: async () => [
    { id: 1, code: 'SYN-CPT-303', rate: '10.00', geoArea: '00', effectiveDate: '2026-01-01' },
  ] },
  validationRun: {
    findFirst: async () => run ? { ...run, results, denialRisks } : null,
    create: async ({ data }) => {
      run = { ...data, id: 1 };
      return run;
    },
  },
  $executeRaw: async (_sql, next, id, encounterId, hash, previous) => {
    assert.deepEqual([id, encounterId, hash], [run.id, run.encounterId, run.snapshotHash]);
    assert.deepEqual(JSON.parse(previous), run.mlEvidence);
    run.mlEvidence = JSON.parse(next);
    return 1;
  },
  validationResult: store(results), denialRisk: store(denialRisks), auditLog: store(audits),
  $transaction: async fn => fn(db),
};
globalThis.__medcodeaiPrisma = db;
const app = require('../src/app');
const { signAccessToken } = require('../src/modules/auth/jwt.util');

async function main() {
  if (mode !== 'offline') {
    const ready = await axios.get(`${origin}/ready`, {
      timeout: 3000, proxy: false, maxRedirects: 0, validateStatus: s => s === 200 || s === 503,
    });
    assert.equal(ready.status, mode === 'risk-missing' ? 503 : 200);
    assert.equal(ready.data.compatibility.state, 'loaded');
    console.log('FastAPI /ready', ready.status, ready.data.compatibility.state, ready.data.denial_risk.state);
  }
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const jwt = signAccessToken({ userId: 1, tokenVersion: 0 });
    const response = await axios.post(
      `http://127.0.0.1:${server.address().port}/api/v1/validation/process-encounter`,
      { encounterId: encounter.id },
      { headers: { Authorization: `Bearer ${jwt}` }, proxy: false, maxRedirects: 0, timeout: 25000 }
    );
    const data = response.data.data;
    assert.equal(response.status, 200);
    assert.equal(data.validation.overallStatus, 'PASSED');
    assert.equal(data.reviewRequired, true);
    assert.equal(data.lifecycleUpdated, false);
    assert.deepEqual(run.mlEvidence.risk, data.mlDenialRisk);
    assert.equal(audits.length, 4);
    if (mode === 'online' || mode === 'risk-missing') {
      assert.equal(data.validation.mode, 'RULES_AND_ML');
      assert(data.mlSuggestions.findings.some(f => f.issue_type === 'MODIFIER_COMBINATION'));
    } else {
      assert.equal(data.validation.mode, 'RULE_ONLY');
      assert.equal(data.mlSuggestions.reason, mode === 'unauthorized' ? 'AUTH_FAILED' : 'SERVICE_UNAVAILABLE');
    }
    if (mode === 'online') {
      assert.equal(data.mlDenialRisk.status, 'AVAILABLE');
      assert(data.mlDenialRisk.denial_probability >= 0 && data.mlDenialRisk.denial_probability <= 1);
    } else {
      assert.equal(data.mlDenialRisk.status, 'UNAVAILABLE');
      assert(!('denial_probability' in data.mlDenialRisk || 'risk_level' in data.mlDenialRisk));
      if (mode === 'risk-missing') assert.equal(data.mlDenialRisk.reason, 'MODEL_NOT_READY');
    }
    console.log(mode, response.status, data.validation.mode,
      data.mlSuggestions.findings?.map(f => f.issue_type) || data.mlSuggestions.reason, data.mlDenialRisk);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(err => {
  console.error('HTTP verification failed', mode, err.code || err.name, err.response?.status || '');
  process.exitCode = 1;
});
