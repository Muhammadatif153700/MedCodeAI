const { approvedCodingItems } = require('./validation.snapshot');

const MODEL_VERSION = 'deterministic-v2.0';

const SUPPORTED_PAYER_RULE_TYPES = Object.freeze([
  'PRIOR_AUTH',
  'NON_PRODUCTION_SYNTHETIC_POLICY',
]);

const CLAIM_EDIT_WARNING_ACTIONS = new Set(['WARN', 'WARNING', 'FLAG']);
const CLAIM_EDIT_ERROR_ACTIONS = new Set(['DENY', 'ERROR']);
const CLAIM_EDIT_SUPPORTED_ACTIONS = new Set([
  ...CLAIM_EDIT_WARNING_ACTIONS,
  ...CLAIM_EDIT_ERROR_ACTIONS,
  'REQUIRE_MODIFIER',
]);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOnlyKeys(object, allowedKeys) {
  return Object.keys(object).every((key) => allowedKeys.includes(key));
}

function result(ruleType, status, message) {
  return { ruleType, status, message, modelVersion: MODEL_VERSION };
}

/**
 * Validates a payer rule configuration against the deterministic structures
 * supported by the Phase 3 evaluator. Returns null when valid, otherwise a
 * human-readable validation message. Management APIs use this to reject
 * unsupported/malformed rules before they can be persisted.
 */
function validatePayerRuleConfig(ruleType, ruleJson) {
  if (!SUPPORTED_PAYER_RULE_TYPES.includes(ruleType)) {
    return `Unsupported payer rule type "${ruleType ?? 'UNKNOWN'}". Supported types: ${SUPPORTED_PAYER_RULE_TYPES.join(', ')}.`;
  }
  if (!isPlainObject(ruleJson)) {
    return 'ruleJson must be a JSON object.';
  }
  if (ruleType === 'PRIOR_AUTH') {
    const allowed = ['required', 'requiredForPlanNameContains'];
    const hasRequired = Object.prototype.hasOwnProperty.call(ruleJson, 'required');
    const hasPlanNames = Object.prototype.hasOwnProperty.call(
      ruleJson,
      'requiredForPlanNameContains'
    );
    if (!hasOnlyKeys(ruleJson, allowed) || hasRequired === hasPlanNames) {
      return 'PRIOR_AUTH requires exactly one of "required" (boolean) or "requiredForPlanNameContains" (non-empty string array).';
    }
    if (hasRequired && typeof ruleJson.required !== 'boolean') {
      return 'PRIOR_AUTH "required" must be a boolean.';
    }
    if (hasPlanNames) {
      const names = ruleJson.requiredForPlanNameContains;
      if (
        !Array.isArray(names) ||
        names.length === 0 ||
        names.some((name) => typeof name !== 'string' || name.trim().length === 0)
      ) {
        return 'PRIOR_AUTH "requiredForPlanNameContains" must be a non-empty array of non-empty strings.';
      }
    }
    return null;
  }
  const allowed = ['synthetic', 'note', 'requiresAuthForPlusPlan'];
  if (
    !hasOnlyKeys(ruleJson, allowed) ||
    ruleJson.synthetic !== true ||
    typeof ruleJson.requiresAuthForPlusPlan !== 'boolean' ||
    (ruleJson.note !== undefined && typeof ruleJson.note !== 'string')
  ) {
    return 'NON_PRODUCTION_SYNTHETIC_POLICY requires {"synthetic": true, "requiresAuthForPlusPlan": boolean, "note"?: string}.';
  }
  return null;
}

function evaluatePriorAuthRule(rule, plan) {
  const body = rule.ruleJson;
  if (!isPlainObject(body)) {
    return result(
      'PAYER_RULE',
      'FAILED',
      `Payer rule #${rule.id ?? 'unknown'} (PRIOR_AUTH) must define a JSON object.`
    );
  }
  const allowed = ['required', 'requiredForPlanNameContains'];
  const hasRequired = Object.prototype.hasOwnProperty.call(body, 'required');
  const hasPlanNames = Object.prototype.hasOwnProperty.call(body, 'requiredForPlanNameContains');
  if (
    !hasOnlyKeys(body, allowed) ||
    hasRequired === hasPlanNames ||
    (hasRequired && typeof body.required !== 'boolean')
  ) {
    return result(
      'PAYER_RULE',
      'FAILED',
      `Payer rule #${rule.id ?? 'unknown'} (PRIOR_AUTH) has an invalid or unsupported structure.`
    );
  }

  let required;
  if (hasRequired) {
    required = body.required;
  } else {
    const names = body.requiredForPlanNameContains;
    if (
      !Array.isArray(names) ||
      names.length === 0 ||
      names.some((name) => typeof name !== 'string' || name.trim().length === 0)
    ) {
      return result(
        'PAYER_RULE',
        'FAILED',
        `Payer rule #${rule.id ?? 'unknown'} (PRIOR_AUTH) has an invalid plan-name condition.`
      );
    }
    const planName = String(plan?.name ?? '').toLowerCase();
    required = names.some((name) => planName.includes(name.trim().toLowerCase()));
  }

  if (required) {
    return result(
      'PAYER_RULE',
      'WARNING',
      `Prior authorization is required by payer rule #${rule.id ?? 'unknown'}.`
    );
  }
  return result(
    'PAYER_RULE',
    'PASSED',
    `Prior authorization is not required by payer rule #${rule.id ?? 'unknown'}.`
  );
}

function evaluateSyntheticPolicyRule(rule, plan) {
  const body = rule.ruleJson;
  if (!isPlainObject(body)) {
    return result(
      'PAYER_RULE',
      'FAILED',
      `Payer rule #${rule.id ?? 'unknown'} (NON_PRODUCTION_SYNTHETIC_POLICY) must define a JSON object.`
    );
  }
  const allowed = ['synthetic', 'note', 'requiresAuthForPlusPlan'];
  if (
    !hasOnlyKeys(body, allowed) ||
    body.synthetic !== true ||
    typeof body.requiresAuthForPlusPlan !== 'boolean' ||
    (body.note !== undefined && typeof body.note !== 'string')
  ) {
    return result(
      'PAYER_RULE',
      'FAILED',
      `Payer rule #${rule.id ?? 'unknown'} (NON_PRODUCTION_SYNTHETIC_POLICY) has an invalid or unsupported structure.`
    );
  }
  const isPlusPlan = String(plan?.name ?? '').toLowerCase().includes('plus plan');
  if (body.requiresAuthForPlusPlan && isPlusPlan) {
    return result(
      'PAYER_RULE',
      'WARNING',
      `Prior authorization is required for Plus plans by payer rule #${rule.id ?? 'unknown'}.`
    );
  }
  return result(
    'PAYER_RULE',
    'PASSED',
    `Synthetic payer rule #${rule.id ?? 'unknown'} has no blocking requirement for this plan.`
  );
}

/**
 * Deterministically evaluates all applicable payer rules captured in a snapshot.
 * Unsupported or malformed applicable rules fail closed (never silently pass).
 */
function evaluatePayerRules(snapshot) {
  const results = [];
  const plan = snapshot?.encounter?.plan || {};

  if (plan.authRequired === true) {
    results.push(
      result(
        'AUTH_CHECK',
        'WARNING',
        'This insurance plan requires prior authorization.'
      )
    );
  }

  for (const rule of snapshot?.payerRules || []) {
    if (!rule.effectiveDate) {
      results.push(
        result(
          'PAYER_RULE',
          'FAILED',
          `Payer rule #${rule.id ?? 'unknown'} is missing an effective date.`
        )
      );
      continue;
    }

    if (rule.ruleType === 'PRIOR_AUTH') {
      results.push(evaluatePriorAuthRule(rule, plan));
    } else if (rule.ruleType === 'NON_PRODUCTION_SYNTHETIC_POLICY') {
      results.push(evaluateSyntheticPolicyRule(rule, plan));
    } else {
      results.push(
        result(
          'PAYER_RULE',
          'FAILED',
          `Payer rule #${rule.id ?? 'unknown'} uses unsupported rule type "${rule.ruleType ?? 'UNKNOWN'}".`
        )
      );
    }
  }

  return results;
}

function normalizeCode(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim().toUpperCase();
}

function normalizeAction(value) {
  return value === null || value === undefined ? '' : String(value).trim().toUpperCase();
}

function isRuleDateApplicable(rule, encounterDate) {
  if (!encounterDate) return true;
  if (rule.effectiveDate && rule.effectiveDate > encounterDate) return false;
  if (rule.endDate && rule.endDate < encounterDate) return false;
  return true;
}

function ruleHasInvalidDateWindow(rule) {
  return Boolean(rule.effectiveDate && rule.endDate && rule.endDate < rule.effectiveDate);
}

/**
 * Deterministically evaluates claim-edit rules against reviewed procedure codes.
 * Pair rules require both codes unless codeB is blank (codeA-only legacy form).
 * WARN/WARNING/FLAG produce WARNING; DENY/ERROR produce FAILED; REQUIRE_MODIFIER
 * produces FAILED until the required approved modifier is present on codeA.
 */
function evaluateClaimEditRules(snapshot) {
  const results = [];
  const encounterDate = snapshot?.encounter?.encounterDate ?? null;
  const approvedItems = approvedCodingItems(snapshot);
  const procedureItems = approvedItems.filter(
    (item) => item.code && normalizeCode(item.codeType) !== 'ICD10'
  );

  for (const rule of snapshot?.claimEditRules || []) {
    const label = `Claim edit rule #${rule.id ?? 'unknown'}`;

    if (ruleHasInvalidDateWindow(rule)) {
      if (!encounterDate || !rule.effectiveDate || rule.effectiveDate <= encounterDate) {
        results.push(
          result(
            'CLAIM_EDIT',
            'FAILED',
            `${label} has an invalid effective/end date window.`
          )
        );
      }
      continue;
    }

    if (!isRuleDateApplicable(rule, encounterDate)) continue;

    const codeA = normalizeCode(rule.codeA);
    const codeB = normalizeCode(rule.codeB);
    const action = normalizeAction(rule.action);

    if (!codeA || !CLAIM_EDIT_SUPPORTED_ACTIONS.has(action)) {
      results.push(
        result(
          'CLAIM_EDIT',
          'FAILED',
          `${label} uses an unsupported action or is missing codeA.`
        )
      );
      continue;
    }

    const itemsA = procedureItems.filter((item) => normalizeCode(item.code) === codeA);
    const sameCode = Boolean(codeB) && codeB === codeA;
    const itemsB = codeB && !sameCode
      ? procedureItems.filter((item) => normalizeCode(item.code) === codeB)
      : [];

    let codePairMatched;
    if (action === 'REQUIRE_MODIFIER') {
      codePairMatched =
        itemsA.length > 0 && (!codeB || sameCode || itemsB.length > 0);
    } else if (!codeB) {
      codePairMatched = itemsA.length > 0;
    } else if (sameCode) {
      const totalUnits = itemsA.reduce((sum, item) => sum + (item.units || 1), 0);
      codePairMatched = itemsA.length > 0 && (totalUnits > 1 || itemsA.length > 1);
    } else {
      codePairMatched = itemsA.length > 0 && itemsB.length > 0;
    }

    if (!codePairMatched) continue;

    const pairLabel = codeB ? `${codeA}/${codeB}` : codeA;

    if (action === 'REQUIRE_MODIFIER') {
      const requiredModifier = normalizeCode(rule.modifierCode);
      const missingModifier = itemsA.some((item) => {
        const approvedModifiers = (item.modifiers || []).map(normalizeCode);
        return requiredModifier
          ? !approvedModifiers.includes(requiredModifier)
          : approvedModifiers.length === 0;
      });
      if (missingModifier) {
        const modifierText = requiredModifier ? ` ${requiredModifier}` : ' an approved modifier';
        results.push(
          result(
            'CLAIM_EDIT',
            'FAILED',
            `${label}: ${pairLabel} requires${modifierText} on ${codeA}.`
          )
        );
      } else {
        results.push(
          result(
            'CLAIM_EDIT',
            'PASSED',
            `${label}: required modifier is present for ${pairLabel}.`
          )
        );
      }
      continue;
    }

    if (CLAIM_EDIT_WARNING_ACTIONS.has(action)) {
      results.push(
        result(
          'CLAIM_EDIT',
          'WARNING',
          `${label}: ${pairLabel} requires review (${action}).`
        )
      );
    } else {
      results.push(
        result(
          'CLAIM_EDIT',
          'FAILED',
          `${label}: ${pairLabel} conflicts with ${action}.`
        )
      );
    }
  }

  return results;
}

function combineOverallStatus(results = []) {
  if (results.some((entry) => entry.status === 'FAILED')) return 'FAILED';
  if (results.some((entry) => entry.status === 'WARNING')) return 'WARNING';
  return 'PASSED';
}

function requiresPriorAuthorization(validationResults, snapshot) {
  if (snapshot?.encounter?.plan?.authRequired === true) return true;
  return (validationResults || []).some(
    (entry) =>
      entry.status === 'WARNING' &&
      (entry.ruleType === 'AUTH_CHECK' ||
        (typeof entry.message === 'string' &&
          /prior authorization/i.test(entry.message)))
  );
}

/**
 * Deterministic denial-risk rules based only on stored encounter/coding state,
 * validation results and deterministic rate availability. ML output is never used.
 */
function evaluateDenialRisks({ snapshot, validationResults = [], overallStatus, estimate }) {
  const risks = [];
  const approvedItems = approvedCodingItems(snapshot);

  if (
    overallStatus === 'FAILED' ||
    validationResults.some((entry) => entry.status === 'FAILED')
  ) {
    const failedRules = [
      ...new Set(
        validationResults
          .filter((entry) => entry.status === 'FAILED')
          .map((entry) => entry.ruleType || 'VALIDATION')
      ),
    ].sort();
    risks.push({
      issue: failedRules.length
        ? `Claim validation failed: ${failedRules.join(', ')}`
        : 'Claim validation failed',
      riskLevel: 'HIGH',
      recommendedAction: 'Resolve failed validation checks before submitting.',
    });
  }

  if (!approvedItems.some((item) => normalizeCode(item.codeType) === 'ICD10')) {
    risks.push({
      issue: 'No reviewed diagnosis codes found',
      riskLevel: 'MEDIUM',
      recommendedAction: 'Add and accept at least one ICD-10 diagnosis code.',
    });
  }

  if (!approvedItems.some((item) => normalizeCode(item.codeType) !== 'ICD10')) {
    risks.push({
      issue: 'No reviewed procedure codes found',
      riskLevel: 'MEDIUM',
      recommendedAction: 'Add and accept at least one CPT or HCPCS procedure code.',
    });
  }

  const hasPendingReview = (snapshot?.coding || []).some(
    (item) =>
      item.reviewStatus === 'SUGGESTED' ||
      (item.modifiers || []).some((modifier) => modifier.reviewStatus === 'SUGGESTED')
  );
  if (hasPendingReview) {
    risks.push({
      issue: 'Unreviewed coding suggestions remain',
      riskLevel: 'MEDIUM',
      recommendedAction: 'Review or reject all suggested codes and modifiers before submission.',
    });
  }

  if (requiresPriorAuthorization(validationResults, snapshot)) {
    risks.push({
      issue: 'Prior authorization may be required',
      riskLevel: 'MEDIUM',
      recommendedAction: 'Confirm prior authorization before submitting.',
    });
  }

  const missingRateCodes = [
    ...new Set(
      (estimate?.warnings || [])
        .filter((warning) => warning.code === 'MISSING_RATE' && warning.itemCode)
        .map((warning) => warning.itemCode)
    ),
  ].sort();
  if (missingRateCodes.length > 0) {
    risks.push({
      issue: `No reimbursement rate found for: ${missingRateCodes.join(', ')}`,
      riskLevel: 'MEDIUM',
      recommendedAction: 'Verify the payer rate schedule before submitting.',
    });
  }

  if (risks.length === 0) {
    risks.push({
      issue: 'No deterministic denial risk factors identified',
      riskLevel: 'LOW',
      recommendedAction: 'Proceed with standard billing review.',
    });
  }

  return risks;
}

module.exports = {
  MODEL_VERSION,
  SUPPORTED_PAYER_RULE_TYPES,
  CLAIM_EDIT_SUPPORTED_ACTIONS,
  validatePayerRuleConfig,
  evaluatePayerRules,
  evaluateClaimEditRules,
  combineOverallStatus,
  evaluateDenialRisks,
};
