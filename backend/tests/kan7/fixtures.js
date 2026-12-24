// All identities, policy details and medical codes are synthetic.
const { buildValidationSnapshot } = require('../../src/modules/validation/validation.snapshot');

function buildRun(state, overrides = {}) {
  const { snapshot, snapshotHash } = buildValidationSnapshot({
    encounter: state.encounter,
    suggestions: state.codes,
    payerRules: state.rules,
    claimEditRules: state.claimEditRules || [],
  });
  const results = state.encounter.validationResults;
  const denialRisks = state.encounter.denialRisks;
  const overallStatus = results.some(r => r.status === 'FAILED')
    ? 'FAILED'
    : results.some(r => r.status === 'WARNING')
      ? 'WARNING'
      : 'PASSED';
  return {
    id: 1,
    encounterId: 11,
    snapshotHash,
    snapshotJson: snapshot,
    overallStatus,
    modelVersion: 'deterministic-v2.0',
    createdAt: new Date('2026-10-12T12:00:00.000Z'),
    results,
    denialRisks,
    ...overrides,
  };
}

function syncValidation(state, { newRun = false, overallStatus } = {}) {
  const previous = state.validationRun || {};
  state.validationRun = buildRun(state, {
    id: newRun ? (previous.id || 0) + 1 : previous.id || 1,
    ...(overallStatus ? { overallStatus } : {}),
  });
  return state.validationRun;
}

function fixture() {
  const state = {
    user: { id: 4, role: { name: 'BILLING_SPECIALIST' }, accountStatus: 'APPROVED', isActive: true },
    encounter: {
      id: 11, status: 'VALIDATED', encounterDate: new Date('2026-10-12'), placeOfService: '11',
      patient: { id: 7, name: 'Sample Patient', memberId: 'DEMO-77', dob: new Date('1995-01-01'), gender: 'F' },
      provider: { id: 9, name: 'Sample Clinic', npi: '9900000001', specialty: 'General' },
      payer: { id: 1, name: 'Demo Health' },
      plan: { id: 2, name: 'Standard', payerId: 1, authRequired: false },
      validationResults: [{ id: 1, runId: 1, status: 'PASSED', ruleType: 'CLAIM_EDIT', message: 'No conflicts found.' }],
      denialRisks: [{ id: 2, runId: 1, riskLevel: 'LOW', issue: 'Check membership', recommendedAction: 'Verify plan dates.' }],
    },
    codes: [
      { id: 1, codeType: 'ICD10', icd10Code: 'SYN-ICD-001', description: 'Sample diagnosis',
        units: 1, reviewStatus: 'ACCEPTED', modifiers: [] },
      { id: 2, codeType: 'CPT', cptCode: 'SYN-CPT-001', description: 'Sample procedure',
        units: 2, reviewStatus: 'EDITED', modifiers: [
          { modifierCode: 'SM1', reviewStatus: 'ACCEPTED' },
          { modifierCode: 'SM2', reviewStatus: 'REJECTED' },
        ] },
    ],
    rates: [{ code: 'SYN-CPT-001', rate: 125, geoArea: 'SYN-GEO-01', effectiveDate: new Date('2026-01-01') }],
    rules: [{ ruleType: 'POLICY', ruleJson: { note: 'Check eligibility before submission' },
      planId: null, effectiveDate: new Date('2026-01-01') }],
    claimEditRules: [],
    validationRun: null,
    claim: null, events: [], logs: [], report: null,
  };
  state.validationRun = buildRun(state);
  return state;
}

module.exports = { fixture, syncValidation };
