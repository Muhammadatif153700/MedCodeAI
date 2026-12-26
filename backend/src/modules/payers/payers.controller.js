const HTTP_STATUS = require('../../constants/httpStatus');
const asyncHandler = require('../../utils/asyncHandler');
const { sendSuccess } = require('../../utils/ApiResponse');
const { cachedReference, invalidateReferenceNamespaces, hashKey } = require('../../services/reference-cache');
const codeMembership = require('../../services/code-membership');
const service = require('./payers.service');
const schemas = require('./payers.schemas');

const PAYER_REFERENCE_NAMESPACES = ['payers', 'plans', 'rules', 'claimEdits', 'rates'];

function actor(req) {
  return service.actorOf(req);
}

function sendList(res, result) {
  if (result.meta) {
    return sendSuccess(res, HTTP_STATUS.OK, result.items, result.meta);
  }
  return sendSuccess(res, HTTP_STATUS.OK, result.items);
}

/**
 * Cache-aside for safe reference read endpoints. The X-Reference-Cache header
 * exposes HIT / MISS / BYPASS for verification without changing payloads.
 */
async function sendCachedList(res, namespace, key, loader) {
  const { value, status } = await cachedReference({ namespace, key, loader });
  res.set('X-Reference-Cache', status);
  return sendList(res, value);
}

async function sendCachedItem(res, namespace, key, loader) {
  const { value, status } = await cachedReference({ namespace, key, loader });
  res.set('X-Reference-Cache', status);
  return sendSuccess(res, HTTP_STATUS.OK, value);
}

async function afterMutation(res, namespaces) {
  const invalidated = await invalidateReferenceNamespaces(namespaces);
  if (!invalidated && namespaces.length) res.set('X-Reference-Cache-Invalidated', 'false');
  return invalidated;
}

// ============================================================================
// KAN-32: Payers
// ============================================================================

const createPayer = asyncHandler(async (req, res) => {
  const payer = await service.createPayer(req.body, actor(req));
  await afterMutation(res, PAYER_REFERENCE_NAMESPACES);
  return sendSuccess(res, HTTP_STATUS.CREATED, payer);
});

const listPayers = asyncHandler(async (req, res) => {
  const query = schemas.listPayersSchema.query.parse(req.query);
  return sendCachedList(res, 'payers', `list:${hashKey(query)}`, () => service.listPayers(query));
});

const getPayer = asyncHandler(async (req, res) => {
  return sendCachedItem(res, 'payers', `item:${req.params.id}`, () => service.getPayer(req.params.id));
});

const updatePayer = asyncHandler(async (req, res) => {
  const payer = await service.updatePayer(req.params.id, req.body, actor(req));
  await afterMutation(res, PAYER_REFERENCE_NAMESPACES);
  return sendSuccess(res, HTTP_STATUS.OK, payer);
});

const deletePayer = asyncHandler(async (req, res) => {
  const payer = await service.deletePayer(req.params.id, actor(req));
  await afterMutation(res, PAYER_REFERENCE_NAMESPACES);
  return sendSuccess(res, HTTP_STATUS.OK, { deleted: true, id: payer.id });
});

// ============================================================================
// KAN-33: Insurance Plans
// ============================================================================

const createPlan = asyncHandler(async (req, res) => {
  const plan = await service.createPlan(req.body, actor(req));
  await afterMutation(res, PAYER_REFERENCE_NAMESPACES);
  return sendSuccess(res, HTTP_STATUS.CREATED, plan);
});

const listPlans = asyncHandler(async (req, res) => {
  const query = schemas.listPlansSchema.query.parse(req.query);
  return sendCachedList(res, 'plans', `list:${hashKey(query)}`, () => service.listPlans(query));
});

const getPlan = asyncHandler(async (req, res) => {
  return sendCachedItem(res, 'plans', `item:${req.params.id}`, () => service.getPlan(req.params.id));
});

const updatePlan = asyncHandler(async (req, res) => {
  const plan = await service.updatePlan(req.params.id, req.body, actor(req));
  await afterMutation(res, PAYER_REFERENCE_NAMESPACES);
  return sendSuccess(res, HTTP_STATUS.OK, plan);
});

const deletePlan = asyncHandler(async (req, res) => {
  const plan = await service.deletePlan(req.params.id, actor(req));
  await afterMutation(res, PAYER_REFERENCE_NAMESPACES);
  return sendSuccess(res, HTTP_STATUS.OK, { deleted: true, id: plan.id });
});

// ============================================================================
// KAN-36, KAN-37, KAN-38: Code Libraries
// ============================================================================

const listCodeLibrary = (kind, schema) =>
  asyncHandler(async (req, res) => {
    const rawQuery = Object.assign({}, req.query || {});
    const query = schema.query.parse(rawQuery);
    return sendCachedList(res, `codes:${kind}`, `list:${hashKey({ rawQuery, query })}`, () =>
      service.listCodes(kind, rawQuery, query)
    );
  });

const getCodeItem = (kind) =>
  asyncHandler(async (req, res) => {
    // Exact membership must reflect PostgreSQL, even after an external import.
    if (codeMembership.isBloomKind(kind)) {
      return sendSuccess(res, HTTP_STATUS.OK, await service.getCode(kind, req.params.code));
    }
    const code = String(req.params.code || '').trim().toUpperCase();
    return sendCachedItem(res, `codes:${kind}`, `item:${code}`, () => service.getCode(kind, req.params.code));
  });

const createCodeItem = (kind) =>
  asyncHandler(async (req, res) => {
    const code = await service.createCode(kind, req.body, actor(req));
    await afterMutation(res, [`codes:${kind}`]);
    return sendSuccess(res, HTTP_STATUS.CREATED, code);
  });

const updateCodeItem = (kind) =>
  asyncHandler(async (req, res) => {
    const code = await service.updateCode(kind, req.params.code, req.body, actor(req));
    await afterMutation(res, [`codes:${kind}`]);
    return sendSuccess(res, HTTP_STATUS.OK, code);
  });

const deleteCodeItem = (kind) =>
  asyncHandler(async (req, res) => {
    const code = await service.deleteCode(kind, req.params.code, actor(req));
    await afterMutation(res, [`codes:${kind}`]);
    return sendSuccess(res, HTTP_STATUS.OK, { deleted: true, code: code.code });
  });

// ============================================================================
// KAN-34: Payer Rules
// ============================================================================

const getPayerRules = asyncHandler(async (req, res) => {
  return sendCachedItem(res, 'rules', `payer:${req.params.payerId}`, () =>
    service.getPayerRulesByPayer(req.params.payerId)
  );
});

const listPayerRules = asyncHandler(async (req, res) => {
  const query = schemas.listPayerRulesSchema.query.parse(req.query);
  return sendCachedList(res, 'rules', `list:${hashKey(query)}`, () => service.listPayerRules(query));
});

const createPayerRule = asyncHandler(async (req, res) => {
  const rule = await service.createPayerRule(req.body, actor(req));
  await afterMutation(res, ['rules']);
  return sendSuccess(res, HTTP_STATUS.CREATED, rule);
});

const updatePayerRule = asyncHandler(async (req, res) => {
  const rule = await service.updatePayerRule(req.params.id, req.body, actor(req));
  await afterMutation(res, ['rules']);
  return sendSuccess(res, HTTP_STATUS.OK, rule);
});

const deletePayerRule = asyncHandler(async (req, res) => {
  const rule = await service.deletePayerRule(req.params.id, actor(req));
  await afterMutation(res, ['rules']);
  return sendSuccess(res, HTTP_STATUS.OK, { deleted: true, id: rule.id });
});

// ============================================================================
// KAN-35: Claim Edit Rules
// ============================================================================

const getClaimEditRules = asyncHandler(async (req, res) => {
  const rawQuery = Object.assign({}, req.query || {});
  const query = schemas.listClaimEditRulesSchema.query.parse(rawQuery);
  return sendCachedList(res, 'claimEdits', `list:${hashKey({ rawQuery, query })}`, () =>
    service.listClaimEditRules(rawQuery, query)
  );
});

const getClaimEditRule = asyncHandler(async (req, res) => {
  return sendCachedItem(res, 'claimEdits', `item:${req.params.id}`, () =>
    service.getClaimEditRule(req.params.id)
  );
});

const createClaimEditRule = asyncHandler(async (req, res) => {
  const rule = await service.createClaimEditRule(req.body, actor(req));
  await afterMutation(res, ['claimEdits']);
  return sendSuccess(res, HTTP_STATUS.CREATED, rule);
});

const updateClaimEditRule = asyncHandler(async (req, res) => {
  const rule = await service.updateClaimEditRule(req.params.id, req.body, actor(req));
  await afterMutation(res, ['claimEdits']);
  return sendSuccess(res, HTTP_STATUS.OK, rule);
});

const deleteClaimEditRule = asyncHandler(async (req, res) => {
  const rule = await service.deleteClaimEditRule(req.params.id, actor(req));
  await afterMutation(res, ['claimEdits']);
  return sendSuccess(res, HTTP_STATUS.OK, { deleted: true, id: rule.id });
});

// ============================================================================
// KAN-39: Rate References
// ============================================================================

const getRateReferences = asyncHandler(async (req, res) => {
  const rawQuery = Object.assign({}, req.query || {});
  const query = schemas.listRatesSchema.query.parse(rawQuery);
  return sendCachedList(res, 'rates', `list:${hashKey({ rawQuery, query })}`, () =>
    service.listRateReferences(rawQuery, query)
  );
});

const getRateReference = asyncHandler(async (req, res) => {
  return sendCachedItem(res, 'rates', `item:${req.params.id}`, () =>
    service.getRateReference(req.params.id)
  );
});

const createRateReference = asyncHandler(async (req, res) => {
  const rate = await service.createRateReference(req.body, actor(req));
  await afterMutation(res, ['rates']);
  return sendSuccess(res, HTTP_STATUS.CREATED, rate);
});

const updateRateReference = asyncHandler(async (req, res) => {
  const rate = await service.updateRateReference(req.params.id, req.body, actor(req));
  await afterMutation(res, ['rates']);
  return sendSuccess(res, HTTP_STATUS.OK, rate);
});

const deleteRateReference = asyncHandler(async (req, res) => {
  const rate = await service.deleteRateReference(req.params.id, actor(req));
  await afterMutation(res, ['rates']);
  return sendSuccess(res, HTTP_STATUS.OK, { deleted: true, id: rate.id });
});

// ============================================================================
// Phase 11: Bloom filter status and manual refresh (Admin)
// ============================================================================

const refreshBloomFilters = asyncHandler(async (_req, res) => {
  const refreshed = await codeMembership.refreshAllBloomFilters();
  const namespaces = await codeMembership.getBloomStatus();
  return sendSuccess(res, HTTP_STATUS.OK, { refreshed, namespaces });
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
  refreshBloomFilters,
};
