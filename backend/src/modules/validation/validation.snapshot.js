const { createHash } = require('node:crypto');
const ApiError = require('../../utils/ApiError');
const HTTP_STATUS = require('../../constants/httpStatus');

const SNAPSHOT_VERSION = 1;
const APPROVED_REVIEW_STATUSES = Object.freeze(new Set(['ACCEPTED', 'EDITED']));

function dateOnly(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
  }
  if (typeof value.toISOString === 'function' || Object.prototype.toString.call(value) === '[object Date]') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
  }
  return null;
}

function dateFromOnly(value) {
  const day = dateOnly(value);
  return day ? new Date(`${day}T00:00:00.000Z`) : null;
}

function canonicalize(value) {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return dateOnly(value);
  if (Array.isArray(value)) {
    return value.map((item) => {
      const normalized = canonicalize(item);
      return normalized === undefined ? null : normalized;
    });
  }
  const normalized = {};
  for (const key of Object.keys(value).sort()) {
    const item = canonicalize(value[key]);
    if (item !== undefined) normalized[key] = item;
  }
  return normalized;
}

function stableStringify(value) {
  const normalized = canonicalize(value);
  return normalized === undefined ? 'null' : JSON.stringify(normalized);
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function compareStable(a, b) {
  return stableStringify(a).localeCompare(stableStringify(b));
}

function normalizeEncounter(encounter) {
  if (!encounter) return null;
  const payer = encounter.payer || {};
  const plan = encounter.plan || {};
  const patient = encounter.patient || {};
  const provider = encounter.provider || {};
  const payerId = encounter.payerId ?? payer.id ?? plan.payerId ?? null;
  const planId = encounter.planId ?? plan.id ?? null;

  return {
    id: encounter.id ?? null,
    patientId: encounter.patientId ?? patient.id ?? null,
    providerId: encounter.providerId ?? provider.id ?? null,
    payerId,
    planId,
    encounterDate: dateOnly(encounter.encounterDate),
    placeOfService: encounter.placeOfService ?? null,
    payer: {
      id: payer.id ?? payerId,
      name: payer.name ?? null,
    },
    plan: {
      id: plan.id ?? planId,
      payerId: plan.payerId ?? payerId,
      name: plan.name ?? null,
      authRequired: plan.authRequired ?? null,
    },
  };
}

function normalizeModifier(modifier) {
  return {
    modifierCode: modifier.modifierCode ?? modifier.code ?? null,
    reviewStatus: modifier.reviewStatus ?? null,
  };
}

function normalizeSuggestion(suggestion) {
  const modifiers = (suggestion.modifiers || [])
    .map(normalizeModifier)
    .filter((modifier) => modifier.reviewStatus !== 'REJECTED')
    .sort(compareStable);

  return {
    id: suggestion.id ?? null,
    codeType: suggestion.codeType ?? null,
    code:
      suggestion.code ??
      suggestion.icd10Code ??
      suggestion.cptCode ??
      suggestion.hcpcsCode ??
      null,
    units: suggestion.units ?? 1,
    reviewStatus: suggestion.reviewStatus ?? null,
    modifiers,
  };
}

function normalizeSuggestions(suggestions = []) {
  return suggestions
    .filter((suggestion) => suggestion && suggestion.reviewStatus !== 'REJECTED')
    .map(normalizeSuggestion)
    .sort(compareStable);
}

function normalizePayerRule(rule) {
  return {
    id: rule.id ?? null,
    payerId: rule.payerId ?? null,
    planId: rule.planId ?? null,
    ruleType: rule.ruleType ?? null,
    ruleJson: canonicalize(rule.ruleJson ?? null),
    effectiveDate: dateOnly(rule.effectiveDate),
  };
}

function isPayerRuleApplicable(rule, encounter) {
  if (rule.payerId !== null && rule.payerId !== undefined) {
    if (encounter.payerId !== null && rule.payerId !== encounter.payerId) return false;
  }
  if (rule.planId !== null && rule.planId !== undefined) {
    if (rule.planId !== encounter.planId) return false;
  }
  if (rule.effectiveDate && encounter.encounterDate && rule.effectiveDate > encounter.encounterDate) {
    return false;
  }
  return true;
}

function normalizePayerRules(rules = []) {
  return rules.map(normalizePayerRule).sort(compareStable);
}

function normalizeClaimEditRule(rule) {
  return {
    id: rule.id ?? null,
    ruleType: rule.ruleType ?? null,
    codeA: rule.codeA ?? null,
    codeB: rule.codeB ?? null,
    action: rule.action ?? null,
    effectiveDate: dateOnly(rule.effectiveDate),
    endDate: dateOnly(rule.endDate),
    modifierCode: rule.modifierCode ?? null,
  };
}

function normalizeClaimEditRules(rules = []) {
  return rules.map(normalizeClaimEditRule).sort(compareStable);
}

function buildValidationSnapshot({ encounter, suggestions = [], payerRules = [], claimEditRules = [] }) {
  const normalizedEncounter = normalizeEncounter(encounter);
  const snapshot = {
    version: SNAPSHOT_VERSION,
    encounter: normalizedEncounter,
    coding: normalizeSuggestions(suggestions),
    payerRules: normalizePayerRules(payerRules).filter((rule) =>
      isPayerRuleApplicable(rule, normalizedEncounter)
    ),
    claimEditRules: normalizeClaimEditRules(claimEditRules),
  };
  const snapshotHash = sha256(stableStringify(snapshot));
  return { snapshot, snapshotHash };
}

function approvedCodingItems(snapshot) {
  return (snapshot?.coding || [])
    .filter((item) => APPROVED_REVIEW_STATUSES.has(item.reviewStatus) && item.code)
    .map((item) => ({
      id: item.id,
      codeType: item.codeType,
      code: item.code,
      units: Number.isInteger(item.units) && item.units > 0 ? item.units : 1,
      modifiers: (item.modifiers || [])
        .filter((modifier) => APPROVED_REVIEW_STATUSES.has(modifier.reviewStatus))
        .map((modifier) => modifier.modifierCode)
        .filter(Boolean)
        .sort(),
    }));
}

function hasPendingReview(snapshot) {
  return (snapshot?.coding || []).some(
    (item) =>
      item.reviewStatus === 'SUGGESTED' ||
      (item.modifiers || []).some((modifier) => modifier.reviewStatus === 'SUGGESTED')
  );
}

const ENCOUNTER_SNAPSHOT_SELECT = Object.freeze({
  id: true,
  patientId: true,
  providerId: true,
  payerId: true,
  planId: true,
  encounterDate: true,
  placeOfService: true,
  status: true,
  patient: { select: { id: true } },
  provider: { select: { id: true } },
  payer: { select: { id: true, name: true } },
  plan: { select: { id: true, payerId: true, name: true, authRequired: true } },
});

const SUGGESTION_SNAPSHOT_SELECT = Object.freeze({
  id: true,
  codeType: true,
  icd10Code: true,
  cptCode: true,
  hcpcsCode: true,
  units: true,
  reviewStatus: true,
  modifiers: {
    select: { modifierCode: true, reviewStatus: true },
    orderBy: { id: 'asc' },
  },
});

async function loadCurrentValidationSnapshot(dbClient, encounterId, preloaded = {}) {
  let encounter = preloaded.encounter;
  if (!encounter) {
    encounter = await dbClient.encounter.findUnique({
      where: { id: encounterId },
      select: ENCOUNTER_SNAPSHOT_SELECT,
    });
  }
  if (!encounter) {
    throw new ApiError(HTTP_STATUS.NOT_FOUND, 'ENCOUNTER_NOT_FOUND', 'Encounter not found');
  }

  const normalizedEncounter = normalizeEncounter(encounter);

  let suggestions = preloaded.suggestions;
  if (!suggestions) {
    suggestions = await dbClient.codingSuggestion.findMany({
      where: {
        analysis: { record: { encounterId } },
        reviewStatus: { not: 'REJECTED' },
      },
      orderBy: { id: 'asc' },
      select: SUGGESTION_SNAPSHOT_SELECT,
    });
  }

  let payerRules = preloaded.payerRules;
  if (!payerRules) {
    const serviceDate = dateFromOnly(normalizedEncounter.encounterDate);
    payerRules = await dbClient.payerRule.findMany({
      where: {
        payerId: normalizedEncounter.payerId ?? -1,
        OR: [{ planId: null }, { planId: normalizedEncounter.planId ?? -1 }],
        effectiveDate: { lte: serviceDate || new Date(0) },
      },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        payerId: true,
        planId: true,
        ruleType: true,
        ruleJson: true,
        effectiveDate: true,
      },
    });
  }

  let claimEditRules = preloaded.claimEditRules;
  if (!claimEditRules) {
    claimEditRules = await dbClient.claimEditRule.findMany({
      orderBy: { id: 'asc' },
      select: {
        id: true,
        ruleType: true,
        codeA: true,
        codeB: true,
        action: true,
        effectiveDate: true,
        endDate: true,
        modifierCode: true,
      },
    });
  }

  const { snapshot, snapshotHash } = buildValidationSnapshot({
    encounter,
    suggestions,
    payerRules,
    claimEditRules,
  });

  return {
    snapshot,
    snapshotHash,
    encounter: snapshot.encounter,
    encounterStatus: encounter.status ?? null,
    suggestions: snapshot.coding,
    payerRules: snapshot.payerRules,
    claimEditRules: snapshot.claimEditRules,
    approvedItems: approvedCodingItems(snapshot),
    pendingReview: hasPendingReview(snapshot),
  };
}

async function getLatestValidationRun(dbClient, encounterId) {
  return dbClient.validationRun.findFirst({
    where: { encounterId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: {
      results: { orderBy: { id: 'asc' } },
      denialRisks: { orderBy: { id: 'asc' } },
    },
  });
}

async function getValidationFreshness(dbClient, encounterId, preloaded = {}) {
  const current = await loadCurrentValidationSnapshot(dbClient, encounterId, preloaded);
  const run = await getLatestValidationRun(dbClient, encounterId);

  if (!run) {
    return { state: 'MISSING', run: null, ...current };
  }

  const results = Array.isArray(run.results) ? run.results : [];
  const denialRisks = Array.isArray(run.denialRisks) ? run.denialRisks : [];

  if (run.snapshotHash !== current.snapshotHash) {
    return { state: 'STALE', run, results, denialRisks, ...current };
  }
  if (!['PASSED', 'WARNING', 'FAILED'].includes(run.overallStatus)) {
    return { state: 'INCOMPLETE', run, results, denialRisks, ...current };
  }
  if (!results.length) {
    return { state: 'INCOMPLETE', run, results, denialRisks, ...current };
  }
  if (run.overallStatus === 'FAILED' || results.some((result) => result.status === 'FAILED')) {
    return { state: 'FAILED', run, results, denialRisks, ...current };
  }
  if (denialRisks.some((risk) => risk.riskLevel === 'HIGH')) {
    return { state: 'HIGH_RISK', run, results, denialRisks, ...current };
  }

  if (run.mlEvidence != null) {
    // Load lazily: the reimbursement estimator uses dateOnly from this module.
    const { evidenceSchema, needsReview } = require('./validation.ml');
    const { context, sameIndicators } = require('./validation.context');
    const parsed = evidenceSchema.safeParse(run.mlEvidence);
    if (!parsed.success || parsed.data.risk.status === 'PENDING' || needsReview(parsed.data)) {
      return { state: 'INCOMPLETE', run, results, denialRisks, ...current };
    }
    const { indicators } = await context(dbClient, current);
    if (!sameIndicators(indicators, parsed.data.indicators)) {
      return { state: 'STALE', run, results, denialRisks, ...current };
    }
  }

  return { state: 'FRESH', run, results, denialRisks, ...current };
}

module.exports = {
  SNAPSHOT_VERSION,
  APPROVED_REVIEW_STATUSES,
  dateOnly,
  dateFromOnly,
  canonicalize,
  stableStringify,
  sha256,
  normalizeEncounter,
  normalizeSuggestions,
  normalizePayerRules,
  normalizeClaimEditRules,
  buildValidationSnapshot,
  approvedCodingItems,
  hasPendingReview,
  loadCurrentValidationSnapshot,
  getLatestValidationRun,
  getValidationFreshness,
};
