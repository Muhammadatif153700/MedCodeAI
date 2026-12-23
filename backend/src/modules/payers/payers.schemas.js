const { z } = require('zod');

const positiveId = z.coerce
  .number({ invalid_type_error: 'id must be a positive integer' })
  .int('id must be an integer')
  .positive('id must be a positive integer');

const idParams = z.object({ id: positiveId }).strict();
const payerIdParams = z.object({ payerId: positiveId }).strict();
const codeParams = z
  .object({ code: z.string().trim().min(1).max(64) })
  .strict();

const paginationFields = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
};

const listQuery = z.object(paginationFields).strict();

const payerBody = {
  name: z.string().trim().min(1).max(120),
  contact: z.string().trim().max(200).nullable().optional(),
};

const createPayerSchema = {
  body: z.object(payerBody).strict(),
};

const updatePayerSchema = {
  params: idParams,
  body: z
    .object({
      name: payerBody.name.optional(),
      contact: payerBody.contact,
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one field must be provided for update',
    }),
};

const listPayersSchema = { query: listQuery };

const createPlanSchema = {
  body: z
    .object({
      payerId: z.number().int().positive(),
      name: z.string().trim().min(1).max(120),
      authRequired: z.boolean().optional(),
    })
    .strict(),
};

const updatePlanSchema = {
  params: idParams,
  body: z
    .object({
      name: z.string().trim().min(1).max(120).optional(),
      authRequired: z.boolean().optional(),
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one field must be provided for update',
    }),
};

const listPlansSchema = {
  query: z
    .object({
      ...paginationFields,
      payerId: z.coerce.number().int().positive().optional(),
    })
    .strict(),
};

const payerRuleBody = {
  payerId: z.number().int().positive(),
  planId: z.number().int().positive().nullable().optional(),
  ruleType: z.string().trim().min(1).max(64),
  ruleJson: z.any(),
  effectiveDate: z.coerce.date({ invalid_type_error: 'effectiveDate must be a valid date' }),
};

const createPayerRuleSchema = {
  body: z.object(payerRuleBody).strict(),
};

const updatePayerRuleSchema = {
  params: idParams,
  body: z
    .object({
      payerId: payerRuleBody.payerId.optional(),
      planId: payerRuleBody.planId,
      ruleType: payerRuleBody.ruleType.optional(),
      ruleJson: z.any().optional(),
      effectiveDate: payerRuleBody.effectiveDate.optional(),
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one field must be provided for update',
    }),
};

const listPayerRulesSchema = {
  query: z
    .object({
      ...paginationFields,
      payerId: z.coerce.number().int().positive().optional(),
      planId: z.coerce.number().int().positive().optional(),
      ruleType: z.string().trim().min(1).max(64).optional(),
    })
    .strict(),
};

const claimEditRuleBody = {
  ruleType: z.string().trim().min(1).max(64),
  codeA: z.string().trim().min(1).max(32),
  codeB: z.string().trim().max(32).optional(),
  action: z.string().trim().min(1).max(32),
  effectiveDate: z.coerce.date().nullable().optional(),
  endDate: z.coerce.date().nullable().optional(),
  modifierCode: z.string().trim().max(32).nullable().optional(),
};

const createClaimEditRuleSchema = {
  body: z.object(claimEditRuleBody).strict(),
};

const updateClaimEditRuleSchema = {
  params: idParams,
  body: z
    .object({
      ruleType: claimEditRuleBody.ruleType.optional(),
      codeA: claimEditRuleBody.codeA.optional(),
      codeB: claimEditRuleBody.codeB,
      action: claimEditRuleBody.action.optional(),
      effectiveDate: claimEditRuleBody.effectiveDate,
      endDate: claimEditRuleBody.endDate,
      modifierCode: claimEditRuleBody.modifierCode,
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one field must be provided for update',
    }),
};

const listClaimEditRulesSchema = {
  query: z
    .object({
      ...paginationFields,
      codeA: z.string().trim().min(1).max(32).optional(),
      codeB: z.string().trim().min(1).max(32).optional(),
      action: z.string().trim().min(1).max(32).optional(),
    })
    .strict(),
};

const codeBody = {
  code: z.string().trim().min(1).max(64),
  description: z.string().trim().min(1).max(500),
};

const createCodeSchema = {
  body: z.object(codeBody).strict(),
};

const updateCodeSchema = {
  params: codeParams,
  body: z
    .object({
      description: z.string().trim().min(1).max(500),
    })
    .strict(),
};

const listCodesSchema = { query: listQuery };

const rateValue = z
  .union([
    z.number().finite().nonnegative().max(99999999.99),
    z
      .string()
      .trim()
      .regex(/^\d+(\.\d{1,2})?$/, 'rate must be a non-negative decimal with at most 2 decimal places')
      .transform(Number)
      .refine((value) => value <= 99999999.99, 'rate exceeds supported range'),
  ])
  .refine(
    (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6,
    'rate must have at most 2 decimal places'
  );

const rateBody = {
  payerId: z.number().int().positive(),
  code: z.string().trim().min(1).max(32),
  codeType: z.enum(['CPT', 'HCPCS']).optional(),
  placeOfService: z.string().trim().length(2),
  geoArea: z.string().trim().min(1).max(32),
  rate: rateValue,
  effectiveDate: z.coerce.date({ invalid_type_error: 'effectiveDate must be a valid date' }),
};

const createRateSchema = {
  body: z.object(rateBody).strict(),
};

const updateRateSchema = {
  params: idParams,
  body: z
    .object({
      payerId: rateBody.payerId.optional(),
      code: rateBody.code.optional(),
      codeType: rateBody.codeType,
      placeOfService: rateBody.placeOfService.optional(),
      geoArea: rateBody.geoArea.optional(),
      rate: rateBody.rate.optional(),
      effectiveDate: rateBody.effectiveDate.optional(),
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one field must be provided for update',
    }),
};

const listRatesSchema = {
  query: z
    .object({
      ...paginationFields,
      payerId: z.coerce.number().int().positive().optional(),
      code: z.string().trim().min(1).max(32).optional(),
      placeOfService: z.string().trim().length(2).optional(),
      geoArea: z.string().trim().min(1).max(32).optional(),
    })
    .strict(),
};

module.exports = {
  idParams,
  payerIdParams,
  codeParams,
  createPayerSchema,
  updatePayerSchema,
  listPayersSchema,
  createPlanSchema,
  updatePlanSchema,
  listPlansSchema,
  createPayerRuleSchema,
  updatePayerRuleSchema,
  listPayerRulesSchema,
  createClaimEditRuleSchema,
  updateClaimEditRuleSchema,
  listClaimEditRulesSchema,
  createCodeSchema,
  updateCodeSchema,
  listCodesSchema,
  createRateSchema,
  updateRateSchema,
  listRatesSchema,
};
