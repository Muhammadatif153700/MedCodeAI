const axios = require('axios');
const { prisma } = require('../../config/prisma');
const { env } = require('../../config/env');
const ApiError = require('../../utils/ApiError');
const HTTP_STATUS = require('../../constants/httpStatus');
const {
  loadCurrentValidationSnapshot,
  getValidationFreshness,
} = require('./validation.snapshot');
const {
  MODEL_VERSION,
  evaluatePayerRules,
  evaluateClaimEditRules,
  combineOverallStatus,
  evaluateDenialRisks,
} = require('./validation.rules');
const reimbursement = require('./validation.reimbursement');

// KAN-41: Integrate Custom ML Service
exports.analyzeMedicalText = async (text) => {
  if (!env.ML_API_URL) {
    throw new ApiError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      'ML_SERVICE_UNAVAILABLE',
      'AI Analysis service is not configured.'
    );
  }

  let response;
  try {
    response = await axios.post(
      env.ML_API_URL,
      { text },
      { timeout: env.ML_API_TIMEOUT_MS }
    );
  } catch (_error) {
    throw new ApiError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      'ML_SERVICE_FAILED',
      'AI Analysis service is currently unavailable.'
    );
  }

  const data = response && response.data;
  if (
    !data ||
    typeof data !== 'object' ||
    !Array.isArray(data.cpt_codes) ||
    !Array.isArray(data.icd10_codes)
  ) {
    throw new ApiError(
      HTTP_STATUS.BAD_GATEWAY,
      'ML_INVALID_RESPONSE',
      'AI Analysis service returned an invalid response payload.'
    );
  }

  return data;
};

exports.loadCurrentValidationSnapshot = loadCurrentValidationSnapshot;
exports.getValidationFreshness = getValidationFreshness;

/**
 * KAN-40: Deterministic claim validation engine.
 * Evaluates the reviewed coding snapshot, applicable payer rules and claim-edit
 * rules, then persists a durable ValidationRun plus scoped ValidationResult
 * rows. Historical runs/results are preserved.
 */
exports.validateClaim = async (encounterId, mlOutput, dbClient = prisma, options = {}) => {
  const current =
    options.current || (await loadCurrentValidationSnapshot(dbClient, encounterId));

  const evaluated = [
    ...evaluatePayerRules(current.snapshot),
    ...evaluateClaimEditRules(current.snapshot),
  ];

  if (evaluated.length === 0) {
    evaluated.push({
      ruleType: 'CLAIM_EDIT',
      status: 'PASSED',
      message: 'All claim validation checks passed.',
      modelVersion: MODEL_VERSION,
    });
  }

  const results = evaluated.map((entry) => ({
    ruleType: entry.ruleType,
    status: entry.status,
    message: entry.message,
    modelVersion: entry.modelVersion || MODEL_VERSION,
  }));

  const overallStatus = combineOverallStatus(results);

  const run = await dbClient.validationRun.create({
    data: {
      encounterId,
      snapshotHash: current.snapshotHash,
      snapshotJson: current.snapshot,
      overallStatus,
      modelVersion: MODEL_VERSION,
    },
  });

  const persistedResults = [];
  for (const entry of results) {
    const persisted = await dbClient.validationResult.create({
      data: {
        encounterId,
        runId: run.id,
        codingSnapshotHash: current.snapshotHash,
        ruleType: entry.ruleType,
        status: entry.status,
        message: entry.message,
        modelVersion: entry.modelVersion,
      },
    });
    persistedResults.push({
      ...entry,
      id: persisted && persisted.id !== undefined ? persisted.id : null,
      runId: run.id,
    });
  }

  return {
    runId: run.id,
    snapshotHash: current.snapshotHash,
    snapshot: current.snapshot,
    overallStatus,
    results: persistedResults,
  };
};

/**
 * KAN-42: Deterministic denial-risk analysis. Never consumes unverified ML
 * output; uses only the snapshot, validation results and deterministic
 * reimbursement estimate. Risks are scoped to the validation run when given.
 */
exports.analyzeDenialRisk = async (
  encounterId,
  validationStatus,
  mlOutput,
  dbClient = prisma,
  options = {}
) => {
  let snapshot = options.snapshot;
  let validationResults = options.validationResults;
  let runId = options.runId ?? null;

  if (!snapshot || !validationResults) {
    const freshness = await getValidationFreshness(dbClient, encounterId);
    snapshot = snapshot || freshness.snapshot;
    if (!validationResults) {
      validationResults = freshness.results || [];
    }
    if (runId === null && freshness.run && freshness.run.snapshotHash === freshness.snapshotHash) {
      runId = freshness.run.id ?? null;
    }
  }

  const risks = evaluateDenialRisks({
    snapshot,
    validationResults,
    overallStatus: validationStatus,
    estimate: options.estimate,
  });

  const persistedRisks = [];
  for (const risk of risks) {
    const persisted = await dbClient.denialRisk.create({
      data: {
        encounterId,
        issue: risk.issue,
        riskLevel: risk.riskLevel,
        recommendedAction: risk.recommendedAction,
        runId,
      },
    });
    persistedRisks.push({
      ...risk,
      id: persisted && persisted.id !== undefined ? persisted.id : null,
      runId,
    });
  }

  return persistedRisks;
};

// KAN-43: Deterministic multi-item reimbursements.
exports.calculateReimbursementEstimate = reimbursement.calculateReimbursementEstimate;
exports.getReimbursementEstimate = reimbursement.getReimbursementEstimate;
