const { createHash } = require('node:crypto');
const HTTP = require('../../constants/httpStatus');
const ApiError = require('../../utils/ApiError');
const { getValidationFreshness, dateOnly } = require('../validation/validation.snapshot');

const approved = new Set(['ACCEPTED', 'EDITED']);

// Select the minimum structured data needed for UC-23 and UC-25. Do not load
// medical files, extracted text, supporting evidence, comments or user records.
async function loadEncounter(tx, encounterId) {
  const row = await tx.encounter.findUnique({
    where: { id: encounterId },
    select: {
      id: true, status: true, encounterDate: true, placeOfService: true,
      patient: { select: { id: true, name: true, dob: true, gender: true, memberId: true } },
      provider: { select: { id: true, name: true, npi: true, specialty: true } },
      payer: { select: { id: true, name: true } },
      plan: { select: { id: true, name: true, payerId: true, authRequired: true } },
    },
  });
  if (!row) throw new ApiError(HTTP.NOT_FOUND, 'ENCOUNTER_NOT_FOUND', 'Encounter not found');
  if (!['VALIDATED', 'CLAIM_SUBMITTED', 'CLOSED'].includes(row.status)) {
    throw new ApiError(HTTP.BAD_REQUEST, 'VALIDATION_REQUIRED', 'Validate the encounter first.');
  }
  if (row.plan.payerId !== row.payer.id) {
    throw new ApiError(HTTP.CONFLICT, 'PAYER_PLAN_MISMATCH', 'Plan does not belong to the payer.');
  }

  const suggestions = await tx.codingSuggestion.findMany({
    where: { analysis: { record: { encounterId } }, reviewStatus: { not: 'REJECTED' } },
    orderBy: { id: 'asc' },
    select: {
      id: true, codeType: true, icd10Code: true, cptCode: true, hcpcsCode: true,
      description: true, reviewStatus: true, units: true,
      modifiers: {
        select: { modifierCode: true, reviewStatus: true },
        orderBy: { id: 'asc' },
      },
    },
  });

  const codes = suggestions.filter(s => approved.has(s.reviewStatus)).map(s => ({
    id: s.id, codeType: s.codeType, code: s.icd10Code ?? s.cptCode ?? s.hcpcsCode,
    description: s.description, units: s.units, reviewStatus: s.reviewStatus,
    modifiers: s.modifiers.filter(m => approved.has(m.reviewStatus)).map(m => m.modifierCode),
  }));
  const pendingReview = suggestions.some(s => s.reviewStatus === 'SUGGESTED' ||
    (approved.has(s.reviewStatus) && s.modifiers.some(m => m.reviewStatus === 'SUGGESTED')));
  if (pendingReview || !codes.length) {
    throw new ApiError(HTTP.BAD_REQUEST, 'REVIEW_REQUIRED', 'Complete code and modifier review first.');
  }

  // A claim gate is backed only by the latest durable validation run whose
  // canonical snapshot matches the current reviewed encounter/coding/rules.
  // Legacy ValidationResult rows without a run never satisfy this gate.
  const freshness = await getValidationFreshness(tx, encounterId, {
    encounter: row,
    suggestions,
  });

  if (freshness.state === 'MISSING' || freshness.state === 'INCOMPLETE') {
    throw new ApiError(
      HTTP.BAD_REQUEST,
      'VALIDATION_REQUIRED',
      'Validate the encounter first; legacy or incomplete validation requires revalidation.'
    );
  }
  if (freshness.state === 'STALE') {
    throw new ApiError(
      HTTP.CONFLICT,
      'VALIDATION_STALE',
      'Encounter, coding, payer, plan, date, or rule data changed after validation; revalidate before billing.'
    );
  }
  if (freshness.state === 'FAILED' || freshness.state === 'HIGH_RISK') {
    throw new ApiError(
      HTTP.BAD_REQUEST,
      'CLAIM_VALIDATION_FAILED',
      'Resolve failed checks and high denial risks before billing.'
    );
  }

  const validationResults = (freshness.results || []).map(r => ({
    id: r.id,
    ruleType: r.ruleType,
    status: r.status,
    message: r.message,
    modelVersion: r.modelVersion,
  }));
  const denialRisks = (freshness.denialRisks || []).map(r => ({
    id: r.id,
    issue: r.issue,
    riskLevel: r.riskLevel,
    recommendedAction: r.recommendedAction,
  }));

  return {
    encounter: { id: row.id, encounterDate: dateOnly(row.encounterDate), placeOfService: row.placeOfService },
    patient: { ...row.patient, dob: dateOnly(row.patient.dob) },
    provider: row.provider, payer: row.payer, plan: row.plan, codes, pendingReview,
    validationResults, denialRisks,
    validationRun: freshness.run
      ? {
          id: freshness.run.id,
          snapshotHash: freshness.run.snapshotHash,
          overallStatus: freshness.run.overallStatus,
          createdAt: freshness.run.createdAt ?? null,
        }
      : null,
    status: row.status,
  };
}

async function claimForm(tx, encounterId, submitted) {
  const data = await loadEncounter(tx, encounterId);
  if (data.status === 'CLOSED' || (submitted !== undefined &&
      data.status !== (submitted ? 'CLAIM_SUBMITTED' : 'VALIDATED'))) {
    throw new ApiError(HTTP.CONFLICT, 'ENCOUNTER_LOCKED', 'Encounter is not available for this operation.');
  }
  if (data.validationResults.some(v => v.status === 'FAILED') ||
      data.denialRisks.some(r => r.riskLevel === 'HIGH')) {
    throw new ApiError(HTTP.BAD_REQUEST, 'CLAIM_VALIDATION_FAILED',
      'Resolve failed checks and high denial risks before billing.');
  }
  if (data.pendingReview || !data.codes.length) {
    throw new ApiError(HTTP.BAD_REQUEST, 'REVIEW_REQUIRED', 'Complete code and modifier review first.');
  }

  const missingFields = [];
  for (const [section, fields] of Object.entries({
    patient: ['name', 'dob', 'gender', 'memberId'], provider: ['name', 'npi'],
    encounter: ['encounterDate', 'placeOfService'], payer: ['name'], plan: ['name'],
  })) {
    for (const key of fields) {
      if (!data[section][key]?.trim()) missingFields.push(`${section}.${key}`);
    }
  }
  // PostgreSQL JSONB can reorder keys. Hash freshly selected data in a
  // deterministic order, independent of whether the first submission took place.
  const { status, pendingReview, ...form } = data;
  const sourceVersion = fingerprint(form);
  return { form, sourceVersion, missingFields };
}

function fingerprint(value) {
  const serialized = JSON.stringify(value, (key, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]]));
  });
  return createHash('sha256').update(serialized).digest('hex');
}

module.exports = { loadEncounter, claimForm, dateOnly, fingerprint };
