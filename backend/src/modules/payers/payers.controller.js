const HTTP_STATUS = require('../../constants/httpStatus');
const asyncHandler = require('../../utils/asyncHandler');
const { sendSuccess } = require('../../utils/ApiResponse');
const service = require('./payers.service');
const schemas = require('./payers.schemas');

function actor(req) {
  return service.actorOf(req);
}

function sendList(res, result) {
  if (result.meta) {
    return sendSuccess(res, HTTP_STATUS.OK, result.items, result.meta);
  }
  return sendSuccess(res, HTTP_STATUS.OK, result.items);
}

// ============================================================================
// KAN-32: Payers
// ============================================================================

const createPayer = asyncHandler(async (req, res) => {
  const payer = await service.createPayer(req.body, actor(req));
  return sendSuccess(res, HTTP_STATUS.CREATED, payer);
});

const listPayers = asyncHandler(async (req, res) => {
  const query = schemas.listPayersSchema.query.parse(req.query);
  const { items, meta } = await service.listPayers(query);
  return sendSuccess(res, HTTP_STATUS.OK, items, meta);
});

const getPayer = asyncHandler(async (req, res) => {
  const payer = await service.getPayer(req.params.id);
  return sendSuccess(res, HTTP_STATUS.OK, payer);
});

const updatePayer = asyncHandler(async (req, res) => {
  const payer = await service.updatePayer(req.params.id, req.body, actor(req));
  return sendSuccess(res, HTTP_STATUS.OK, payer);
});

const deletePayer = asyncHandler(async (req, res) => {
  const payer = await service.deletePayer(req.params.id, actor(req));
  return sendSuccess(res, HTTP_STATUS.OK, { deleted: true, id: payer.id });
});

// ============================================================================
// KAN-33: Insurance Plans
// ============================================================================

const createPlan = asyncHandler(async (req, res) => {
  const plan = await service.createPlan(req.body, actor(req));
  return sendSuccess(res, HTTP_STATUS.CREATED, plan);
});

const listPlans = asyncHandler(async (req, res) => {
  const query = schemas.listPlansSchema.query.parse(req.query);
  const { items, meta } = await service.listPlans(query);
  return sendSuccess(res, HTTP_STATUS.OK, items, meta);
});

const getPlan = asyncHandler(async (req, res) => {
  const plan = await service.getPlan(req.params.id);
  return sendSuccess(res, HTTP_STATUS.OK, plan);
});

const updatePlan = asyncHandler(async (req, res) => {
  const plan = await service.updatePlan(req.params.id, req.body, actor(req));
  return sendSuccess(res, HTTP_STATUS.OK, plan);
});

const deletePlan = asyncHandler(async (req, res) => {
  const plan = await service.deletePlan(req.params.id, actor(req));
  return sendSuccess(res, HTTP_STATUS.OK, { deleted: true, id: plan.id });
});

// ============================================================================
// KAN-36, KAN-37, KAN-38: Code Libraries
// ============================================================================

const listCodeLibrary = (kind, schema) =>
  asyncHandler(async (req, res) => {
    const rawQuery = Object.assign({}, req.query || {});
    const query = schema.query.parse(rawQuery);
    const result = await service.listCodes(kind, rawQuery, query);
    return sendList(res, result);
  });

const getCodeItem = (kind) =>
  asyncHandler(async (req, res) => {
    const code = await service.getCode(kind, req.params.code);
    return sendSuccess(res, HTTP_STATUS.OK, code);
  });

const createCodeItem = (kind) =>
  asyncHandler(async (req, res) => {
    const code = await service.createCode(kind, req.body, actor(req));
    return sendSuccess(res, HTTP_STATUS.CREATED, code);
  });

const updateCodeItem = (kind) =>
  asyncHandler(async (req, res) => {
    const code = await service.updateCode(kind, req.params.code, req.body, actor(req));
    return sendSuccess(res, HTTP_STATUS.OK, code);
  });

const deleteCodeItem = (kind) =>
  asyncHandler(async (req, res) => {
    const code = await service.deleteCode(kind, req.params.code, actor(req));
    return sendSuccess(res, HTTP_STATUS.OK, { deleted: true, code: code.code });
  });

// ============================================================================
// KAN-34: Payer Rules
// ============================================================================

const getPayerRules = asyncHandler(async (req, res) => {
  const rules = await service.getPayerRulesByPayer(req.params.payerId);
  return sendSuccess(res, HTTP_STATUS.OK, rules);
});

const listPayerRules = asyncHandler(async (req, res) => {
  const query = schemas.listPayerRulesSchema.query.parse(req.query);
  const { items, meta } = await service.listPayerRules(query);
  return sendSuccess(res, HTTP_STATUS.OK, items, meta);
});

const createPayerRule = asyncHandler(async (req, res) => {
  const rule = await service.createPayerRule(req.body, actor(req));
  return sendSuccess(res, HTTP_STATUS.CREATED, rule);
});

const updatePayerRule = asyncHandler(async (req, res) => {
  const rule = await service.updatePayerRule(req.params.id, req.body, actor(req));
  return sendSuccess(res, HTTP_STATUS.OK, rule);
});

const deletePayerRule = asyncHandler(async (req, res) => {
  const rule = await service.deletePayerRule(req.params.id, actor(req));
  return sendSuccess(res, HTTP_STATUS.OK, { deleted: true, id: rule.id });
});

// ============================================================================
// KAN-35: Claim Edit Rules
// ============================================================================

const getClaimEditRules = asyncHandler(async (req, res) => {
  const rawQuery = Object.assign({}, req.query || {});
  const query = schemas.listClaimEditRulesSchema.query.parse(rawQuery);
  const result = await service.listClaimEditRules(rawQuery, query);
  return sendList(res, result);
});

const getClaimEditRule = asyncHandler(async (req, res) => {
  const rule = await service.getClaimEditRule(req.params.id);
  return sendSuccess(res, HTTP_STATUS.OK, rule);
});

const createClaimEditRule = asyncHandler(async (req, res) => {
  const rule = await service.createClaimEditRule(req.body, actor(req));
  return sendSuccess(res, HTTP_STATUS.CREATED, rule);
});

const updateClaimEditRule = asyncHandler(async (req, res) => {
  const rule = await service.updateClaimEditRule(req.params.id, req.body, actor(req));
  return sendSuccess(res, HTTP_STATUS.OK, rule);
});

const deleteClaimEditRule = asyncHandler(async (req, res) => {
  const rule = await service.deleteClaimEditRule(req.params.id, actor(req));
  return sendSuccess(res, HTTP_STATUS.OK, { deleted: true, id: rule.id });
});

// ============================================================================
// KAN-39: Rate References
// ============================================================================

const getRateReferences = asyncHandler(async (req, res) => {
  const rawQuery = Object.assign({}, req.query || {});
  const query = schemas.listRatesSchema.query.parse(rawQuery);
  const result = await service.listRateReferences(rawQuery, query);
  return sendList(res, result);
});

const getRateReference = asyncHandler(async (req, res) => {
  const rate = await service.getRateReference(req.params.id);
  return sendSuccess(res, HTTP_STATUS.OK, rate);
});

const createRateReference = asyncHandler(async (req, res) => {
  const rate = await service.createRateReference(req.body, actor(req));
  return sendSuccess(res, HTTP_STATUS.CREATED, rate);
});

const updateRateReference = asyncHandler(async (req, res) => {
  const rate = await service.updateRateReference(req.params.id, req.body, actor(req));
  return sendSuccess(res, HTTP_STATUS.OK, rate);
});

const deleteRateReference = asyncHandler(async (req, res) => {
  const rate = await service.deleteRateReference(req.params.id, actor(req));
  return sendSuccess(res, HTTP_STATUS.OK, { deleted: true, id: rate.id });
});

module.exports = {
  createPayer,
  listPayers,
  getPayer,
  updatePayer,
  deletePayer,
  createPlan,
  listPlans,
  getPlan,
  updatePlan,
  deletePlan,
  getIcd10Codes: listCodeLibrary('icd10', schemas.listCodesSchema),
  getIcd10Code: getCodeItem('icd10'),
  createIcd10Code: createCodeItem('icd10'),
  updateIcd10Code: updateCodeItem('icd10'),
  deleteIcd10Code: deleteCodeItem('icd10'),
  getCptCodes: listCodeLibrary('cpt', schemas.listCodesSchema),
  getCptCode: getCodeItem('cpt'),
  createCptCode: createCodeItem('cpt'),
  updateCptCode: updateCodeItem('cpt'),
  deleteCptCode: deleteCodeItem('cpt'),
  getHcpcsCodes: listCodeLibrary('hcpcs', schemas.listCodesSchema),
  getHcpcsCode: getCodeItem('hcpcs'),
  createHcpcsCode: createCodeItem('hcpcs'),
  updateHcpcsCode: updateCodeItem('hcpcs'),
  deleteHcpcsCode: deleteCodeItem('hcpcs'),
  getModifiers: listCodeLibrary('modifiers', schemas.listCodesSchema),
  getModifier: getCodeItem('modifiers'),
  createModifier: createCodeItem('modifiers'),
  updateModifier: updateCodeItem('modifiers'),
  deleteModifier: deleteCodeItem('modifiers'),
  getPayerRules,
  listPayerRules,
  createPayerRule,
  updatePayerRule,
  deletePayerRule,
  getClaimEditRules,
  getClaimEditRule,
  createClaimEditRule,
  updateClaimEditRule,
  deleteClaimEditRule,
  getRateReferences,
  getRateReference,
  createRateReference,
  updateRateReference,
  deleteRateReference,
};
