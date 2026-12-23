const express = require('express');
const { z } = require('zod');
const validationService = require('./validation.service');
const { prisma } = require('../../config/prisma');
const ApiError = require('../../utils/ApiError');
const HTTP_STATUS = require('../../constants/httpStatus');
const { sendSuccess } = require('../../utils/ApiResponse');
const asyncHandler = require('../../utils/asyncHandler');
const validate = require('../../middleware/validate.middleware');
const { authenticate } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/rbac.middleware');
const { ROLES } = require('../../constants/roles');
const { AuditService, AUDIT_ACTIONS, AUDIT_ENTITIES } = require('../audit');
const { markValidated } = require('../encounters');
const { MODEL_VERSION } = require('./validation.rules');

const router = express.Router();

const processEncounterSchema = {
  body: z.object({
    encounterId: z.number().int().positive(),
    rawText: z.string().trim().min(5),
    placeOfService: z.string().trim().length(2).optional(),
  }),
};

const reimbursementEstimateSchema = {
  body: z
    .object({
      payerId: z.number().int().positive(),
      planId: z.number().int().positive().nullable().optional(),
      placeOfService: z.string().trim().length(2),
      serviceDate: z.coerce.date({ invalid_type_error: 'serviceDate must be a valid date' }),
      geoArea: z.string().trim().min(1).max(32).nullable().optional(),
      items: z
        .array(
          z
            .object({
              code: z.string().trim().min(1).max(32),
              codeType: z.enum(['ICD10', 'CPT', 'HCPCS']).optional(),
              units: z.number().int().positive().max(1000000).optional(),
            })
            .strict()
        )
        .min(1)
        .max(100),
    })
    .strict(),
};

router.post(
  '/process-encounter',
  authenticate,
  authorize(ROLES.ADMIN, ROLES.CODER, ROLES.BILLING_SPECIALIST),
  validate(processEncounterSchema),
  asyncHandler(async (req, res) => {
    const { encounterId, rawText, placeOfService } = req.body;

    // Capture the canonical reviewed-data snapshot before the external ML call.
    // No database transaction is held open across the network request.
    const preflight = await validationService.loadCurrentValidationSnapshot(prisma, encounterId);

    const mlOutput = await validationService.analyzeMedicalText(rawText);

    let outcome;
    try {
      outcome = await prisma.$transaction(
        async (tx) => {
          const current = await validationService.loadCurrentValidationSnapshot(tx, encounterId);

          if (
            current.encounterStatus !== preflight.encounterStatus ||
            current.snapshotHash !== preflight.snapshotHash
          ) {
            throw new ApiError(
              HTTP_STATUS.CONFLICT,
              'CONCURRENT_MODIFICATION',
              'Encounter or coding suggestions changed during ML analysis; please retry validation'
            );
          }

          const validation = await validationService.validateClaim(
            encounterId,
            mlOutput,
            tx,
            { current }
          );

          const procedureItems = current.approvedItems
            .filter(
              (item) =>
                item.code && String(item.codeType || '').toUpperCase() !== 'ICD10'
            )
            .map((item) => ({
              code: item.code,
              codeType: item.codeType,
              units: item.units,
            }));

          const estimate = await validationService.calculateReimbursementEstimate(
            {
              payerId: current.encounter.payerId,
              planId: current.encounter.planId,
              placeOfService:
                placeOfService || current.encounter.placeOfService || '11',
              serviceDate: current.encounter.encounterDate,
              items: procedureItems,
            },
            tx
          );

          const risks = await validationService.analyzeDenialRisk(
            encounterId,
            validation.overallStatus,
            mlOutput,
            tx,
            {
              runId: validation.runId,
              snapshot: validation.snapshot,
              validationResults: validation.results,
              estimate,
            }
          );

          await AuditService.log(
            {
              userId: req.user.id,
              action: AUDIT_ACTIONS.CLAIM_VALIDATED,
              entity: AUDIT_ENTITIES.ENCOUNTER,
              entityId: encounterId,
              ipAddress: req.ip,
            },
            { tx }
          );

          for (const risk of risks) {
            await AuditService.log(
              {
                userId: req.user.id,
                action: AUDIT_ACTIONS.DENIAL_RISK_ASSESSED,
                entity: AUDIT_ENTITIES.DENIAL_RISK,
                entityId: risk.id ?? null,
                ipAddress: req.ip,
              },
              { tx }
            );
          }

          let encounterStatus = current.encounterStatus;
          let lifecycleUpdated = false;

          if (
            current.encounterStatus === 'CODING_IN_PROGRESS' &&
            validation.overallStatus !== 'FAILED' &&
            current.approvedItems.length >= 1 &&
            !current.pendingReview &&
            !risks.some((risk) => risk.riskLevel === 'HIGH')
          ) {
            const updated = await markValidated(
              encounterId,
              {
                userId: req.user.id,
                role: req.user.role,
                ipAddress: req.ip,
              },
              { tx }
            );
            encounterStatus = updated.status;
            lifecycleUpdated = true;
          }

          return {
            mlSuggestions: mlOutput,
            validation: {
              runId: validation.runId,
              snapshotHash: validation.snapshotHash,
              modelVersion: MODEL_VERSION,
              overallStatus: validation.overallStatus,
              results: validation.results,
            },
            denialRisks: risks,
            financialEstimate: estimate,
            encounterStatus,
            lifecycleUpdated,
          };
        },
        { isolationLevel: 'Serializable' }
      );
    } catch (err) {
      if (err && err.code === 'P2034') {
        throw new ApiError(
          HTTP_STATUS.CONFLICT,
          'CONCURRENT_MODIFICATION',
          'Concurrent encounter validation detected; please retry'
        );
      }
      throw err;
    }

    return sendSuccess(res, HTTP_STATUS.OK, {
      message: 'Processing complete',
      ...outcome,
    });
  })
);

router.post(
  '/reimbursement-estimate',
  authenticate,
  authorize(ROLES.BILLING_SPECIALIST),
  validate(reimbursementEstimateSchema),
  asyncHandler(async (req, res) => {
    const estimate = await validationService.calculateReimbursementEstimate(req.body);
    return sendSuccess(res, HTTP_STATUS.OK, { estimate });
  })
);

module.exports = router;
