const express = require('express');
const { z } = require('zod');
const { ROLES } = require('../../constants/roles');
const { authenticate } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/rbac.middleware');
const validate = require('../../middleware/validate.middleware');
const asyncHandler = require('../../utils/asyncHandler');
const { sendSuccess } = require('../../utils/ApiResponse');
const coding = require('./coding.service');

const router = express.Router();
const id = z.coerce.number().int().positive();
const reviewSchema = { body: z.object({
  status: z.enum(['ACCEPTED', 'REJECTED', 'EDITED']),
  comment: z.string().trim().max(2000).optional(),
  code: z.string().trim().max(20).optional(),
  units: z.number().int().min(1).max(100).optional(),
}).strict().superRefine((data, ctx) => {
  if (data.status === 'EDITED' && !data.code)
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['code'], message: 'Edited coding suggestions require a code' });
}) };
router.use(authenticate);
router.post('/records/:id/analyze', authorize(ROLES.ADMIN, ROLES.CODER),
  validate({ params: z.object({ id }) }),
  asyncHandler(async (req, res) => sendSuccess(res, 201, { analysis: await coding.run(req.params.id, req.user, req.ip) })));
router.get('/records/:id/analyses', authorize(ROLES.ADMIN, ROLES.CODER, ROLES.REVIEWER, ROLES.BILLING_SPECIALIST),
  validate({ params: z.object({ id }) }),
  asyncHandler(async (req, res) => sendSuccess(res, 200, { analyses: await coding.listAnalyses(req.params.id) })));
router.get('/suggestions', authorize(ROLES.ADMIN, ROLES.CODER, ROLES.REVIEWER, ROLES.BILLING_SPECIALIST),
  validate({ query: z.object({
    analysisId: id.optional(), recordId: id.optional(), encounterId: id.optional(),
    reviewStatus: z.enum(['SUGGESTED','ACCEPTED','EDITED','REJECTED']).optional(),
    codeType: z.enum(['ICD10','CPT','HCPCS']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }).strict() }),
  asyncHandler(async (req, res) => {
    const { items, meta } = await coding.listSuggestions(req.query);
    sendSuccess(res, 200, items, meta);
  }));
router.patch('/suggestions/:id/review', authorize(ROLES.ADMIN, ROLES.REVIEWER),
  validate({ params: z.object({ id }) }), validate(reviewSchema),
  asyncHandler(async (req, res) => sendSuccess(res, 200, { suggestion: await coding.review(req.params.id, req.body, req.user, req.ip) })));
router.patch('/suggestions/:id/modifiers/:modifierCode/review', authorize(ROLES.ADMIN, ROLES.REVIEWER),
  validate({ params: z.object({ id, modifierCode: z.string().max(10).min(1) }), body: z.object({ status: z.enum(['ACCEPTED','REJECTED']) }).strict() }),
  asyncHandler(async (req, res) => sendSuccess(res, 200, { modifier: await coding.reviewModifier(req.params.id, req.params.modifierCode, req.body.status, req.user, req.ip) })));
module.exports = router;
