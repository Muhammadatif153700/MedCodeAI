export function formatDate(value) {
  if (!value) return '—';
  const raw = String(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? raw : parsed.toISOString().slice(0, 10);
}

export function formatDateTime(value) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);
  return parsed.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

export function formatCurrency(value, currency = 'USD') {
  if (value === null || value === undefined || value === '') return '—';
  const text = String(value).trim();
  if (!/^-?\d+(\.\d+)?$/.test(text)) return text;
  const numeric = Number(text);
  if (!Number.isFinite(numeric)) return `${text} ${currency}`;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(numeric);
}

export function formatDecimalInput(value) {
  if (value === null || value === undefined) return '';
  return String(value);
}

export function extractFieldErrors(error) {
  const map = {};
  const details = error?.details;
  if (!Array.isArray(details)) return map;
  for (const item of details) {
    if (!item || typeof item !== 'object') continue;
    const rawField = String(item.field || '').replace(/^body\./, '').replace(/^query\./, '').replace(/^params\./, '');
    if (rawField && item.message) map[rawField] = item.message;
  }
  return map;
}

export function errorSummary(error, fallback = 'The request could not be completed.') {
  if (!error) return fallback;
  if (error.status === 409) return `${error.message} (Conflict — refresh and try again.)`;
  if (error.status === 403) return error.message || 'You do not have permission for this action.';
  if (error.status === 0) return error.message || 'Network error. Check that the backend API is running.';
  return error.message || fallback;
}

export function encodeCodeParam(code) {
  return encodeURIComponent(String(code ?? '').trim());
}

export function parsePositiveInt(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : null;
}

export function shortHash(hash) {
  if (!hash) return '—';
  const text = String(hash);
  return text.length > 16 ? `${text.slice(0, 12)}…${text.slice(-6)}` : text;
}

export function normalizeUpperCode(value) {
  return String(value ?? '').trim().toUpperCase();
}

export const ML_UNAVAILABLE_LABELS = {
  NOT_CONFIGURED: 'ML service is not configured on the backend server (running in rule-only mode).',
  MODEL_NOT_READY: 'ML model artifacts are not loaded or failed readiness verification.',
  SERVICE_UNAVAILABLE: 'ML inference service is currently unreachable.',
  TIMEOUT: 'ML inference service timed out before returning a prediction.',
  AUTH_FAILED: 'Backend-to-ML service authentication failed.',
  UNSUPPORTED_INPUT: 'Approved encounter codes fall outside the trained ML model schema.',
  INVALID_REQUEST: 'ML service rejected the projected feature payload.',
  INVALID_RESPONSE: 'ML service returned an unexpected response format.',
};

export function describeMlUnavailable(reason) {
  if (!reason) return 'ML inference service is unavailable.';
  return ML_UNAVAILABLE_LABELS[reason] || `ML service unavailable (${reason}).`;
}

export const ENCOUNTER_STATUS_TONES = {
  OPEN: 'neutral',
  CODING_IN_PROGRESS: 'warning',
  VALIDATED: 'success',
  CLAIM_SUBMITTED: 'success',
  CLOSED: 'neutral',
};

export const CHECK_STATUS_TONES = {
  PASSED: 'success',
  WARNING: 'warning',
  FAILED: 'danger',
};

export const RISK_LEVEL_TONES = {
  LOW: 'success',
  MEDIUM: 'warning',
  HIGH: 'danger',
};

// Strictly in-memory cache of the most recent POST /validation/process-encounter
// response during this React session so navigating between /validation and
// /denial-risk preserves exact server evidence without persisting sensitive data
// to web storage or triggering duplicate runs.
const validationMemory = new Map();

function cacheKey(userId, encounterId) {
  return `${userId ?? 'anon'}:${encounterId}`;
}

export function saveValidationOutcome(userId, encounterId, outcome) {
  if (!userId || !encounterId || !outcome) return;
  validationMemory.set(cacheKey(userId, encounterId), {
    outcome,
    savedAt: new Date().toISOString(),
    staleReason: null,
  });
}

export function getValidationOutcome(userId, encounterId) {
  if (!userId || !encounterId) return null;
  return validationMemory.get(cacheKey(userId, encounterId)) ?? null;
}

export function markValidationStale(userId, encounterId, reason) {
  const key = cacheKey(userId, encounterId);
  const existing = validationMemory.get(key);
  if (!existing) return;
  validationMemory.set(key, { ...existing, staleReason: reason || 'Inputs changed since this validation run.' });
}

export function clearValidationOutcome(userId, encounterId) {
  if (!userId || !encounterId) return;
  validationMemory.delete(cacheKey(userId, encounterId));
}

export function isClaimEligible(record) {
  if (!record?.outcome) return { eligible: false, reason: 'Run claim validation for this encounter first.' };
  if (record.staleReason) return { eligible: false, reason: record.staleReason };
  const { validation, denialRisks = [], reviewRequired, encounterStatus } = record.outcome;
  if (!validation?.runId) return { eligible: false, reason: 'No validation run is available.' };
  if (validation.overallStatus === 'FAILED' || (validation.results || []).some(item => item.status === 'FAILED')) {
    return { eligible: false, reason: 'Resolve mandatory failed validation checks before preparing a claim.' };
  }
  if (denialRisks.some(risk => risk.riskLevel === 'HIGH')) {
    return { eligible: false, reason: 'High deterministic denial risk blocks claim preparation.' };
  }
  if (reviewRequired) {
    return { eligible: false, reason: 'Human acknowledgment of advisory/unavailable ML evidence is required before billing.' };
  }
  if (!['VALIDATED', 'CLAIM_SUBMITTED'].includes(encounterStatus)) {
    return { eligible: false, reason: `Encounter status is ${encounterStatus || 'unknown'}; VALIDATED is required before billing.` };
  }
  return { eligible: true, reason: 'Validation prerequisites satisfied for claim preparation.' };
}

export function guidanceForCheck(result) {
  if (!result) return '';
  if (result.status === 'PASSED') return 'No corrective action required for this check.';
  const msg = String(result.message || '');
  if (/prior authorization/i.test(msg)) return 'Confirm and record prior authorization with the payer before claim submission.';
  if (/requires .*modifier/i.test(msg)) return 'Return to Code Review to add or accept the required modifier on the procedure code.';
  if (/conflicts with/i.test(msg)) return 'Review the conflicting CPT/HCPCS pair in Code Review and adjust coding before revalidating.';
  if (/invalid effective\/end date window/i.test(msg)) return 'Ask an Administrator to correct the claim-edit rule date window in Payers & plans.';
  if (/unsupported rule type|invalid or unsupported structure|missing an effective date/i.test(msg)) {
    return 'Ask an Administrator to fix this payer rule configuration in Payers & plans.';
  }
  if (/requires review/i.test(msg)) return 'Verify clinical documentation supports this code pair before submitting.';
  return 'Review the flagged rule and update coding or payer configuration, then revalidate.';
}

export function getSuggestionCode(item) {
  return item?.code ?? item?.icd10Code ?? item?.cptCode ?? item?.hcpcsCode ?? '';
}

export function formatPosLabel(pos) {
  if (!pos) return '—';
  const labels = {
    '11': '11 · Office',
    '12': '12 · Home',
    '21': '21 · Inpatient Hospital',
    '22': '22 · On-Campus Outpatient',
    '23': '23 · Emergency Room',
    '24': '24 · Ambulatory Surgical Center',
    '02': '02 · Telehealth (Other)',
    '10': '10 · Telehealth (Home)',
  };
  return labels[String(pos)] || String(pos);
}

export const PAYER_RULE_TYPES = [
  { value: 'PRIOR_AUTH', label: 'PRIOR_AUTH' },
  { value: 'NON_PRODUCTION_SYNTHETIC_POLICY', label: 'NON_PRODUCTION_SYNTHETIC_POLICY' },
];

export const CLAIM_EDIT_ACTIONS = [
  { value: 'WARN', label: 'WARN' },
  { value: 'WARNING', label: 'WARNING' },
  { value: 'FLAG', label: 'FLAG' },
  { value: 'DENY', label: 'DENY' },
  { value: 'ERROR', label: 'ERROR' },
  { value: 'REQUIRE_MODIFIER', label: 'REQUIRE_MODIFIER' },
];
