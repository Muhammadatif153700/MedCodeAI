const express = require('express');
const { z } = require('zod');
const validationService = require('./validation.service');
const { processEncounter, latestEvidence } = require('./validation.workflow');
const HTTP_STATUS = require('../../constants/httpStatus');
const { sendSuccess } = require('../../utils/ApiResponse');
const asyncHandler = require('../../utils/asyncHandler');
const validate = require('../../middleware/validate.middleware');
const { authenticate } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/rbac.middleware');
const { ROLES } = require('../../constants/roles');

const router = express.Router();

const processEncounterSchema = {
  body: z.object({
    encounterId: z.number().int().positive(),
    // Legacy rawText and all other unrecognized fields are stripped by Zod.
    placeOfService: z.string().trim().length(2).optional(),
    reviewRunId: z.number().int().positive().optional(),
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

router.get(
  '/encounters/:id/latest',
  authenticate,
  authorize(ROLES.ADMIN, ROLES.CODER, ROLES.BILLING_SPECIALIST),
  validate({ params: z.object({ id: z.coerce.number().int().positive().max(2147483647) }) }),
  asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    return sendSuccess(res, HTTP_STATUS.OK, await latestEvidence(req.params.id));
  })
);

router.post(
  '/process-encounter',
  authenticate,
  authorize(ROLES.ADMIN, ROLES.CODER, ROLES.BILLING_SPECIALIST),
  validate(processEncounterSchema),
  asyncHandler(async (req, res) => {
    const outcome = await processEncounter(req.body, {
      userId: req.user.id, role: req.user.role, ipAddress: req.ip,
    });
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
