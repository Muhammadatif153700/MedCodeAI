const { prisma } = require('../../config/prisma');
const ApiError = require('../../utils/ApiError');
const HTTP_STATUS = require('../../constants/httpStatus');
const { AuditService, AUDIT_ACTIONS, AUDIT_ENTITIES } = require('../audit');
const {
  validatePayerRuleConfig,
  CLAIM_EDIT_SUPPORTED_ACTIONS,
} = require('../validation/validation.rules');
const codeMembership = require('../../services/code-membership');

const SERIALIZABLE_TX = { isolationLevel: 'Serializable' };

const badRequest = (code, message) => new ApiError(HTTP_STATUS.BAD_REQUEST, code, message);
const notFound = (code, message) => new ApiError(HTTP_STATUS.NOT_FOUND, code, message);
const conflict = (code, message) => new ApiError(HTTP_STATUS.CONFLICT, code, message);

function actorOf(req) {
  return { userId: req.user.id, ipAddress: req.ip };
}

function audit(tx, actor, action, entity, entityId) {
  return AuditService.log(
    { userId: actor.userId, action, entity, entityId, ipAddress: actor.ipAddress },
    { tx }
  );
}

async function transaction(work) {
  try {
    return await prisma.$transaction(work, SERIALIZABLE_TX);
  } catch (error) {
    if (error && error.code === 'P2034') {
      throw conflict('CONCURRENT_MODIFICATION', 'Data changed concurrently. Refresh and retry.');
    }
    throw error;
  }
}

function mapPrismaError(error, options = {}) {
  if (error instanceof ApiError) return error;
  if (error && error.code === 'P2002') {
    return conflict(
      options.duplicateCode || 'DUPLICATE_RECORD',
      options.duplicateMessage || 'A record with the same unique value already exists.'
    );
  }
  if (error && error.code === 'P2003') {
    return conflict(
      options.inUseCode || 'RECORD_IN_USE',
      options.inUseMessage || 'This record is referenced by other records and cannot be removed.'
    );
  }
  if (error && error.code === 'P2025') {
    return notFound(
      options.notFoundCode || 'RECORD_NOT_FOUND',
      options.notFoundMessage || 'Record not found.'
    );
  }
  return new ApiError(
    HTTP_STATUS.INTERNAL_SERVER_ERROR,
    'DB_ERROR',
    'An internal database error occurred.'
  );
}

function hasQuery(rawQuery) {
  return Boolean(rawQuery && Object.keys(rawQuery).length > 0);
}

function pageMeta(page, limit, total) {
  return { page, limit, total, totalPages: Math.ceil(total / limit) || 0 };
}

function searchOr(search, fields) {
  if (!search) return undefined;
  return { OR: fields.map((field) => ({ [field]: { contains: search, mode: 'insensitive' } })) };
}

function dayStart(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function normalizeCode(value) {
  return String(value ?? '').trim().toUpperCase();
}

// ============================================================================
// KAN-32: Payers
// ============================================================================

async function createPayer(data, actor) {
  try {
    return await transaction(async (tx) => {
      const created = await tx.payer.create({ data: { name: data.name, contact: data.contact ?? null } });
      await audit(tx, actor, AUDIT_ACTIONS.PAYER_CREATED, AUDIT_ENTITIES.PAYER, created.id);
      return created;
    });
  } catch (error) {
    throw mapPrismaError(error, {
      duplicateCode: 'PAYER_NAME_CONFLICT',
      duplicateMessage: 'A payer with this name already exists.',
    });
  }
}

async function listPayers(query) {
  const where = { ...(searchOr(query.search, ['name', 'contact']) || {}) };
  const [items, total] = await prisma.$transaction([
    prisma.payer.findMany({
      where,
      orderBy: { id: 'asc' },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.payer.count({ where }),
  ]);
  return { items, meta: pageMeta(query.page, query.limit, total) };
}

async function getPayer(id) {
  const payer = await prisma.payer.findUnique({ where: { id } });
  if (!payer) throw notFound('PAYER_NOT_FOUND', 'Payer not found.');
  return payer;
}

async function updatePayer(id, data, actor) {
  try {
    return await transaction(async (tx) => {
      const existing = await tx.payer.findUnique({ where: { id } });
      if (!existing) throw notFound('PAYER_NOT_FOUND', 'Payer not found.');
      const updated = await tx.payer.update({ where: { id }, data });
      await audit(tx, actor, AUDIT_ACTIONS.PAYER_UPDATED, AUDIT_ENTITIES.PAYER, id);
      return updated;
    });
  } catch (error) {
    throw mapPrismaError(error, {
      duplicateCode: 'PAYER_NAME_CONFLICT',
      duplicateMessage: 'A payer with this name already exists.',
      notFoundCode: 'PAYER_NOT_FOUND',
      notFoundMessage: 'Payer not found.',
    });
  }
}

async function deletePayer(id, actor) {
  try {
    return await transaction(async (tx) => {
      const existing = await tx.payer.findUnique({ where: { id } });
      if (!existing) throw notFound('PAYER_NOT_FOUND', 'Payer not found.');
      const [plans, encounters, rules, rates] = await Promise.all([
        tx.insurancePlan.count({ where: { payerId: id } }),
        tx.encounter.count({ where: { payerId: id } }),
        tx.payerRule.count({ where: { payerId: id } }),
        tx.rateReference.count({ where: { payerId: id } }),
      ]);
      if (plans + encounters + rules + rates > 0) {
        throw conflict(
          'PAYER_IN_USE',
          'Payer is referenced by insurance plans, encounters, payer rules, or rate references.'
        );
      }
      const deleted = await tx.payer.delete({ where: { id } });
      await audit(tx, actor, AUDIT_ACTIONS.PAYER_DELETED, AUDIT_ENTITIES.PAYER, id);
      return deleted;
    });
  } catch (error) {
    throw mapPrismaError(error, {
      inUseCode: 'PAYER_IN_USE',
      inUseMessage: 'Payer is referenced by other records and cannot be removed.',
      notFoundCode: 'PAYER_NOT_FOUND',
      notFoundMessage: 'Payer not found.',
    });
  }
}

// ============================================================================
// KAN-33: Insurance Plans
// ============================================================================

async function createPlan(data, actor) {
  try {
    return await transaction(async (tx) => {
      const payer = await tx.payer.findUnique({ where: { id: data.payerId } });
      if (!payer) throw notFound('PAYER_NOT_FOUND', 'Payer not found.');
      const duplicate = await tx.insurancePlan.findFirst({
        where: { payerId: data.payerId, name: data.name },
      });
      if (duplicate) throw conflict('PLAN_NAME_CONFLICT', 'This payer already has a plan with this name.');
      const created = await tx.insurancePlan.create({
        data: {
          payerId: data.payerId,
          name: data.name,
          authRequired: data.authRequired ?? false,
        },
      });
      await audit(tx, actor, AUDIT_ACTIONS.INSURANCE_PLAN_CREATED, AUDIT_ENTITIES.INSURANCE_PLAN, created.id);
      return created;
    });
  } catch (error) {
    throw mapPrismaError(error, {
      duplicateCode: 'PLAN_NAME_CONFLICT',
      duplicateMessage: 'This payer already has a plan with this name.',
    });
  }
}

async function listPlans(query) {
  const where = {
    ...(query.payerId ? { payerId: query.payerId } : {}),
    ...(searchOr(query.search, ['name']) || {}),
  };
  const [items, total] = await prisma.$transaction([
    prisma.insurancePlan.findMany({
      where,
      orderBy: { id: 'asc' },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.insurancePlan.count({ where }),
  ]);
  return { items, meta: pageMeta(query.page, query.limit, total) };
}

async function getPlan(id) {
  const plan = await prisma.insurancePlan.findUnique({ where: { id } });
  if (!plan) throw notFound('INSURANCE_PLAN_NOT_FOUND', 'Insurance plan not found.');
  return plan;
}

async function updatePlan(id, data, actor) {
  try {
    return await transaction(async (tx) => {
      const existing = await tx.insurancePlan.findUnique({ where: { id } });
      if (!existing) throw notFound('INSURANCE_PLAN_NOT_FOUND', 'Insurance plan not found.');
      if (data.name && data.name !== existing.name) {
        const duplicate = await tx.insurancePlan.findFirst({
          where: { payerId: existing.payerId, name: data.name, id: { not: id } },
        });
        if (duplicate) throw conflict('PLAN_NAME_CONFLICT', 'This payer already has a plan with this name.');
      }
      const updated = await tx.insurancePlan.update({ where: { id }, data });
      await audit(tx, actor, AUDIT_ACTIONS.INSURANCE_PLAN_UPDATED, AUDIT_ENTITIES.INSURANCE_PLAN, id);
      return updated;
    });
  } catch (error) {
    throw mapPrismaError(error, {
      duplicateCode: 'PLAN_NAME_CONFLICT',
      duplicateMessage: 'This payer already has a plan with this name.',
      notFoundCode: 'INSURANCE_PLAN_NOT_FOUND',
      notFoundMessage: 'Insurance plan not found.',
    });
  }
}

async function deletePlan(id, actor) {
  try {
    return await transaction(async (tx) => {
      const existing = await tx.insurancePlan.findUnique({ where: { id } });
      if (!existing) throw notFound('INSURANCE_PLAN_NOT_FOUND', 'Insurance plan not found.');
      const [encounters, rules] = await Promise.all([
        tx.encounter.count({ where: { planId: id } }),
        tx.payerRule.count({ where: { planId: id } }),
      ]);
      if (encounters + rules > 0) {
        throw conflict('PLAN_IN_USE', 'Insurance plan is referenced by encounters or payer rules.');
      }
      const deleted = await tx.insurancePlan.delete({ where: { id } });
      await audit(tx, actor, AUDIT_ACTIONS.INSURANCE_PLAN_DELETED, AUDIT_ENTITIES.INSURANCE_PLAN, id);
      return deleted;
    });
  } catch (error) {
    throw mapPrismaError(error, {
      inUseCode: 'PLAN_IN_USE',
      inUseMessage: 'Insurance plan is referenced by other records and cannot be removed.',
      notFoundCode: 'INSURANCE_PLAN_NOT_FOUND',
      notFoundMessage: 'Insurance plan not found.',
    });
  }
}

// ============================================================================
// KAN-34: Payer Rules
// ============================================================================

async function validatePayerRuleReferences(tx, { payerId, planId, ruleType, ruleJson }) {
  const payer = await tx.payer.findUnique({ where: { id: payerId } });
  if (!payer) throw notFound('PAYER_NOT_FOUND', 'Payer not found.');
  if (planId !== null && planId !== undefined) {
    const plan = await tx.insurancePlan.findUnique({ where: { id: planId } });
    if (!plan) throw notFound('INSURANCE_PLAN_NOT_FOUND', 'Insurance plan not found.');
    if (plan.payerId !== payerId) {
      throw badRequest('PAYER_PLAN_MISMATCH', 'Selected insurance plan does not belong to the selected payer.');
    }
  }
  const configError = validatePayerRuleConfig(ruleType, ruleJson);
  if (configError) throw badRequest('INVALID_PAYER_RULE', configError);
}

async function createPayerRule(data, actor) {
  try {
    return await transaction(async (tx) => {
      await validatePayerRuleReferences(tx, data);
      const created = await tx.payerRule.create({
        data: {
          payerId: data.payerId,
          planId: data.planId ?? null,
          ruleType: data.ruleType,
          ruleJson: data.ruleJson,
          effectiveDate: data.effectiveDate,
        },
      });
      await audit(tx, actor, AUDIT_ACTIONS.PAYER_RULE_CREATED, AUDIT_ENTITIES.PAYER_RULE, created.id);
      return created;
    });
  } catch (error) {
    throw mapPrismaError(error, {
      inUseCode: 'PAYER_RULE_CONFLICT',
      inUseMessage: 'Payer rule conflicts with existing records.',
    });
  }
}

async function listPayerRules(query) {
  const where = {
    ...(query.payerId ? { payerId: query.payerId } : {}),
    ...(query.planId ? { planId: query.planId } : {}),
    ...(query.ruleType ? { ruleType: query.ruleType } : {}),
    ...(searchOr(query.search, ['ruleType']) || {}),
  };
  const [items, total] = await prisma.$transaction([
    prisma.payerRule.findMany({
      where,
      orderBy: { id: 'asc' },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.payerRule.count({ where }),
  ]);
  return { items, meta: pageMeta(query.page, query.limit, total) };
}

async function getPayerRulesByPayer(payerId) {
  return prisma.payerRule.findMany({ where: { payerId: Number(payerId) } });
}

async function getPayerRule(id) {
  const rule = await prisma.payerRule.findUnique({ where: { id } });
  if (!rule) throw notFound('PAYER_RULE_NOT_FOUND', 'Payer rule not found.');
  return rule;
}

async function updatePayerRule(id, data, actor) {
  try {
    return await transaction(async (tx) => {
      const existing = await tx.payerRule.findUnique({ where: { id } });
      if (!existing) throw notFound('PAYER_RULE_NOT_FOUND', 'Payer rule not found.');
      const merged = {
        payerId: data.payerId ?? existing.payerId,
        planId: data.planId !== undefined ? data.planId : existing.planId,
        ruleType: data.ruleType ?? existing.ruleType,
        ruleJson: data.ruleJson !== undefined ? data.ruleJson : existing.ruleJson,
        effectiveDate: data.effectiveDate ?? existing.effectiveDate,
      };
      await validatePayerRuleReferences(tx, merged);
      const updated = await tx.payerRule.update({
        where: { id },
        data: {
          payerId: merged.payerId,
          planId: merged.planId,
          ruleType: merged.ruleType,
          ruleJson: merged.ruleJson,
          effectiveDate: merged.effectiveDate,
        },
      });
      await audit(tx, actor, AUDIT_ACTIONS.PAYER_RULE_UPDATED, AUDIT_ENTITIES.PAYER_RULE, id);
      return updated;
    });
  } catch (error) {
    throw mapPrismaError(error, {
      notFoundCode: 'PAYER_RULE_NOT_FOUND',
      notFoundMessage: 'Payer rule not found.',
    });
  }
}

async function deletePayerRule(id, actor) {
  try {
    return await transaction(async (tx) => {
      const existing = await tx.payerRule.findUnique({ where: { id } });
      if (!existing) throw notFound('PAYER_RULE_NOT_FOUND', 'Payer rule not found.');
      const deleted = await tx.payerRule.delete({ where: { id } });
      await audit(tx, actor, AUDIT_ACTIONS.PAYER_RULE_DELETED, AUDIT_ENTITIES.PAYER_RULE, id);
      return deleted;
    });
  } catch (error) {
    throw mapPrismaError(error, {
      notFoundCode: 'PAYER_RULE_NOT_FOUND',
      notFoundMessage: 'Payer rule not found.',
    });
  }
}

// ============================================================================
// KAN-35: Claim Edit Rules
// ============================================================================

async function codeExists(tx, code) {
  const [cpt, hcpcs] = await Promise.all([
    tx.cptCode.findUnique({ where: { code } }),
    tx.hcpcsCode.findUnique({ where: { code } }),
  ]);
  return Boolean(cpt || hcpcs);
}

async function validateClaimEditRulePayload(tx, payload) {
  const action = String(payload.action || '').trim().toUpperCase();
  if (!CLAIM_EDIT_SUPPORTED_ACTIONS.has(action)) {
    throw badRequest(
      'INVALID_CLAIM_EDIT_RULE',
      `Unsupported claim edit action "${payload.action}". Supported actions: ${[...CLAIM_EDIT_SUPPORTED_ACTIONS].join(', ')}.`
    );
  }
  const codeA = normalizeCode(payload.codeA);
  if (!codeA || !(await codeExists(tx, codeA))) {
    throw badRequest('INVALID_CODE_REFERENCE', 'codeA must reference an existing CPT or HCPCS code.');
  }
  const codeB = normalizeCode(payload.codeB);
  if (action === 'REQUIRE_MODIFIER') {
    if (codeB && !(await codeExists(tx, codeB))) {
      throw badRequest('INVALID_CODE_REFERENCE', 'codeB must reference an existing CPT or HCPCS code.');
    }
  } else if (!codeB || !(await codeExists(tx, codeB))) {
    throw badRequest('INVALID_CODE_REFERENCE', 'codeB must reference an existing CPT or HCPCS code.');
  }

  const modifierCode = payload.modifierCode ? normalizeCode(payload.modifierCode) : null;
  if (action === 'REQUIRE_MODIFIER') {
    if (modifierCode) {
      const modifier = await tx.modifier.findUnique({ where: { code: modifierCode } });
      if (!modifier) throw badRequest('INVALID_MODIFIER_REFERENCE', 'modifierCode must reference an existing modifier.');
    }
  } else if (modifierCode) {
    throw badRequest('INVALID_CLAIM_EDIT_RULE', 'modifierCode is only supported for REQUIRE_MODIFIER rules.');
  }

  const effectiveDate = payload.effectiveDate ? dayStart(payload.effectiveDate) : null;
  const endDate = payload.endDate ? dayStart(payload.endDate) : null;
  if (effectiveDate && endDate && endDate < effectiveDate) {
    throw badRequest('INVALID_DATE_WINDOW', 'endDate must be on or after effectiveDate.');
  }
  return {
    ruleType: payload.ruleType,
    codeA,
    codeB,
    action,
    effectiveDate,
    endDate,
    modifierCode,
  };
}

async function assertNoDuplicateClaimEditRule(tx, payload, excludeId = null) {
  const duplicate = await tx.claimEditRule.findFirst({
    where: {
      ruleType: payload.ruleType,
      codeA: payload.codeA,
      codeB: payload.codeB,
      action: payload.action,
      effectiveDate: payload.effectiveDate,
      endDate: payload.endDate,
      modifierCode: payload.modifierCode,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
  });
  if (duplicate) {
    throw conflict('CLAIM_EDIT_RULE_CONFLICT', 'An identical claim edit rule already exists.');
  }
}

async function createClaimEditRule(data, actor) {
  try {
    return await transaction(async (tx) => {
      const normalized = await validateClaimEditRulePayload(tx, data);
      await assertNoDuplicateClaimEditRule(tx, normalized);
      const created = await tx.claimEditRule.create({ data: normalized });
      await audit(tx, actor, AUDIT_ACTIONS.CLAIM_EDIT_RULE_CREATED, AUDIT_ENTITIES.CLAIM_EDIT_RULE, created.id);
      return created;
    });
  } catch (error) {
    throw mapPrismaError(error);
  }
}

async function listClaimEditRules(rawQuery, query) {
  const where = {
    ...(query.codeA ? { codeA: normalizeCode(query.codeA) } : {}),
    ...(query.codeB ? { codeB: normalizeCode(query.codeB) } : {}),
    ...(query.action ? { action: normalizeCode(query.action) } : {}),
    ...(searchOr(query.search, ['ruleType', 'codeA', 'codeB', 'action']) || {}),
  };
  if (!hasQuery(rawQuery)) {
    return { items: await prisma.claimEditRule.findMany({ where }) };
  }
  const [items, total] = await prisma.$transaction([
    prisma.claimEditRule.findMany({
      where,
      orderBy: { id: 'asc' },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.claimEditRule.count({ where }),
  ]);
  return { items, meta: pageMeta(query.page, query.limit, total) };
}

async function getClaimEditRule(id) {
  const rule = await prisma.claimEditRule.findUnique({ where: { id } });
  if (!rule) throw notFound('CLAIM_EDIT_RULE_NOT_FOUND', 'Claim edit rule not found.');
  return rule;
}

async function updateClaimEditRule(id, data, actor) {
  try {
    return await transaction(async (tx) => {
      const existing = await tx.claimEditRule.findUnique({ where: { id } });
      if (!existing) throw notFound('CLAIM_EDIT_RULE_NOT_FOUND', 'Claim edit rule not found.');
      const merged = {
        ruleType: data.ruleType ?? existing.ruleType,
        codeA: data.codeA ?? existing.codeA,
        codeB: data.codeB !== undefined ? data.codeB : existing.codeB,
        action: data.action ?? existing.action,
        effectiveDate: data.effectiveDate !== undefined ? data.effectiveDate : existing.effectiveDate,
        endDate: data.endDate !== undefined ? data.endDate : existing.endDate,
        modifierCode: data.modifierCode !== undefined ? data.modifierCode : existing.modifierCode,
      };
      const normalized = await validateClaimEditRulePayload(tx, merged);
      await assertNoDuplicateClaimEditRule(tx, normalized, id);
      const updated = await tx.claimEditRule.update({ where: { id }, data: normalized });
      await audit(tx, actor, AUDIT_ACTIONS.CLAIM_EDIT_RULE_UPDATED, AUDIT_ENTITIES.CLAIM_EDIT_RULE, id);
      return updated;
    });
  } catch (error) {
    throw mapPrismaError(error, {
      notFoundCode: 'CLAIM_EDIT_RULE_NOT_FOUND',
      notFoundMessage: 'Claim edit rule not found.',
    });
  }
}

async function deleteClaimEditRule(id, actor) {
  try {
    return await transaction(async (tx) => {
      const existing = await tx.claimEditRule.findUnique({ where: { id } });
      if (!existing) throw notFound('CLAIM_EDIT_RULE_NOT_FOUND', 'Claim edit rule not found.');
      const deleted = await tx.claimEditRule.delete({ where: { id } });
      await audit(tx, actor, AUDIT_ACTIONS.CLAIM_EDIT_RULE_DELETED, AUDIT_ENTITIES.CLAIM_EDIT_RULE, id);
      return deleted;
    });
  } catch (error) {
    throw mapPrismaError(error, {
      notFoundCode: 'CLAIM_EDIT_RULE_NOT_FOUND',
      notFoundMessage: 'Claim edit rule not found.',
    });
  }
}

// ============================================================================
// KAN-36, KAN-37, KAN-38: Code Libraries
// ============================================================================

const CODE_LIBRARIES = {
  icd10: {
    model: 'icd10Code',
    label: 'ICD10',
    notFoundCode: 'CODE_NOT_FOUND',
    duplicateMessage: 'ICD10 code already exists.',
    inUseCode: 'CODE_IN_USE',
    inUseMessage: 'ICD10 code is referenced by clinical, coding, or claim-edit records.',
    referenceChecks: (tx, code) =>
      Promise.all([
        tx.codingSuggestion.count({ where: { icd10Code: code } }),
        tx.claimEditRule.count({ where: { OR: [{ codeA: code }, { codeB: code }] } }),
      ]),
  },
  cpt: {
    model: 'cptCode',
    label: 'CPT',
    notFoundCode: 'CODE_NOT_FOUND',
    duplicateMessage: 'CPT code already exists.',
    inUseCode: 'CODE_IN_USE',
    inUseMessage: 'CPT code is referenced by clinical, coding, claim-edit, or rate records.',
    referenceChecks: (tx, code) =>
      Promise.all([
        tx.codingSuggestion.count({ where: { cptCode: code } }),
        tx.claimEditRule.count({ where: { OR: [{ codeA: code }, { codeB: code }] } }),
        tx.rateReference.count({ where: { code } }),
      ]),
  },
  hcpcs: {
    model: 'hcpcsCode',
    label: 'HCPCS',
    notFoundCode: 'CODE_NOT_FOUND',
    duplicateMessage: 'HCPCS code already exists.',
    inUseCode: 'CODE_IN_USE',
    inUseMessage: 'HCPCS code is referenced by clinical, coding, claim-edit, or rate records.',
    referenceChecks: (tx, code) =>
      Promise.all([
        tx.codingSuggestion.count({ where: { hcpcsCode: code } }),
        tx.claimEditRule.count({ where: { OR: [{ codeA: code }, { codeB: code }] } }),
        tx.rateReference.count({ where: { code } }),
      ]),
  },
  modifiers: {
    model: 'modifier',
    label: 'Modifier',
    notFoundCode: 'MODIFIER_NOT_FOUND',
    duplicateMessage: 'Modifier code already exists.',
    inUseCode: 'MODIFIER_IN_USE',
    inUseMessage: 'Modifier is referenced by coding suggestions or claim-edit rules.',
    referenceChecks: (tx, code) =>
      Promise.all([
        tx.suggestionModifier.count({ where: { modifierCode: code } }),
        tx.claimEditRule.count({ where: { modifierCode: code } }),
      ]),
  },
};

async function listCodes(kind, rawQuery, query) {
  const config = CODE_LIBRARIES[kind];
  const model = prisma[config.model];
  const where = { ...(searchOr(query.search, ['code', 'description']) || {}) };
  if (!hasQuery(rawQuery)) {
    return { items: await model.findMany({ where }) };
  }
  const [items, total] = await prisma.$transaction([
    model.findMany({
      where,
      orderBy: { code: 'asc' },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    model.count({ where }),
  ]);
  return { items, meta: pageMeta(query.page, query.limit, total) };
}

async function getCode(kind, code) {
  const config = CODE_LIBRARIES[kind];
  const normalized = normalizeCode(code);

  // A negative hint uses an index-only eligible existence query instead of
  // fetching the description. Redis cannot prove freshness against a commit
  // made during an outage or by an out-of-band catalog importer.
  if (codeMembership.isBloomKind(kind)) {
    const membership = await codeMembership.possiblyHas(kind, normalized);
    if (membership.fresh && membership.decision === 'definitely-absent') {
      const exists = await prisma[config.model].findUnique({
        where: { code: normalized }, select: { code: true },
      });
      if (!exists) throw notFound(config.notFoundCode, `${config.label} code not found.`);
    }
  }

  const row = await prisma[config.model].findUnique({ where: { code: normalized } });
  if (!row) throw notFound(config.notFoundCode, `${config.label} code not found.`);
  return row;
}

async function createCode(kind, data, actor) {
  const config = CODE_LIBRARIES[kind];
  try {
    const created = await transaction(async (tx) => {
      const row = await tx[config.model].create({
        data: { code: normalizeCode(data.code), description: data.description },
      });
      await audit(tx, actor, AUDIT_ACTIONS.CODE_LIBRARY_UPDATED, AUDIT_ENTITIES.CODE_LIBRARY, null);
      return row;
    });
    // Publish the new advisory snapshot after the transaction commits.
    if (codeMembership.isBloomKind(kind)) await codeMembership.onCatalogChanged(kind);
    return created;
  } catch (error) {
    throw mapPrismaError(error, {
      duplicateCode: 'DUPLICATE_CODE',
      duplicateMessage: config.duplicateMessage,
    });
  }
}

async function updateCode(kind, code, data, actor) {
  const config = CODE_LIBRARIES[kind];
  const normalized = normalizeCode(code);
  try {
    return await transaction(async (tx) => {
      const existing = await tx[config.model].findUnique({ where: { code: normalized } });
      if (!existing) throw notFound(config.notFoundCode, `${config.label} code not found.`);
      const updated = await tx[config.model].update({
        where: { code: normalized },
        data: { description: data.description },
      });
      await audit(tx, actor, AUDIT_ACTIONS.CODE_LIBRARY_UPDATED, AUDIT_ENTITIES.CODE_LIBRARY, null);
      return updated;
    });
  } catch (error) {
    throw mapPrismaError(error, {
      notFoundCode: config.notFoundCode,
      notFoundMessage: `${config.label} code not found.`,
    });
  }
}

async function deleteCode(kind, code, actor) {
  const config = CODE_LIBRARIES[kind];
  const normalized = normalizeCode(code);
  try {
    const deleted = await transaction(async (tx) => {
      const existing = await tx[config.model].findUnique({ where: { code: normalized } });
      if (!existing) throw notFound(config.notFoundCode, `${config.label} code not found.`);
      const counts = await config.referenceChecks(tx, normalized);
      if (counts.some((count) => count > 0)) {
        throw conflict(config.inUseCode, config.inUseMessage);
      }
      const row = await tx[config.model].delete({ where: { code: normalized } });
      await audit(tx, actor, AUDIT_ACTIONS.CODE_LIBRARY_UPDATED, AUDIT_ENTITIES.CODE_LIBRARY, null);
      return row;
    });
    if (codeMembership.isBloomKind(kind)) await codeMembership.onCatalogChanged(kind);
    return deleted;
  } catch (error) {
    throw mapPrismaError(error, {
      inUseCode: config.inUseCode,
      inUseMessage: config.inUseMessage,
      notFoundCode: config.notFoundCode,
      notFoundMessage: `${config.label} code not found.`,
    });
  }
}

// ============================================================================
// KAN-39: Rate References
// ============================================================================

async function validateRateReferences(tx, payload, excludeId = null) {
  const payer = await tx.payer.findUnique({ where: { id: payload.payerId } });
  if (!payer) throw notFound('PAYER_NOT_FOUND', 'Payer not found.');

  const code = normalizeCode(payload.code);
  let codeExists = false;
  if (payload.codeType === 'CPT') {
    codeExists = Boolean(await tx.cptCode.findUnique({ where: { code } }));
  } else if (payload.codeType === 'HCPCS') {
    codeExists = Boolean(await tx.hcpcsCode.findUnique({ where: { code } }));
  } else {
    const [cpt, hcpcs] = await Promise.all([
      tx.cptCode.findUnique({ where: { code } }),
      tx.hcpcsCode.findUnique({ where: { code } }),
    ]);
    codeExists = Boolean(cpt || hcpcs);
  }
  if (!codeExists) {
    throw badRequest('INVALID_CODE_REFERENCE', 'Rate code must reference an existing CPT or HCPCS code.');
  }

  const effectiveDate = dayStart(payload.effectiveDate);
  if (!effectiveDate) throw badRequest('INVALID_RATE', 'effectiveDate must be a valid date.');
  if (typeof payload.rate !== 'number' || !Number.isFinite(payload.rate) || payload.rate < 0) {
    throw badRequest('INVALID_RATE', 'rate must be a non-negative decimal amount.');
  }

  const duplicate = await tx.rateReference.findFirst({
    where: {
      payerId: payload.payerId,
      code,
      placeOfService: payload.placeOfService,
      geoArea: payload.geoArea,
      effectiveDate,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
  });
  if (duplicate) {
    throw conflict(
      'RATE_CONFLICT',
      'A rate already exists for this payer, code, place of service, geography, and effective date.'
    );
  }
  return {
    payerId: payload.payerId,
    code,
    placeOfService: payload.placeOfService,
    geoArea: payload.geoArea,
    rate: String(payload.rate),
    effectiveDate,
  };
}

async function createRateReference(data, actor) {
  try {
    return await transaction(async (tx) => {
      const normalized = await validateRateReferences(tx, data);
      const created = await tx.rateReference.create({ data: normalized });
      await audit(tx, actor, AUDIT_ACTIONS.RATE_REFERENCE_CREATED, AUDIT_ENTITIES.RATE_REFERENCE, created.id);
      return created;
    });
  } catch (error) {
    throw mapPrismaError(error, {
      duplicateCode: 'RATE_CONFLICT',
      duplicateMessage: 'A conflicting rate reference already exists.',
    });
  }
}

async function listRateReferences(rawQuery, query) {
  const where = {
    ...(query.payerId ? { payerId: query.payerId } : {}),
    ...(query.code ? { code: normalizeCode(query.code) } : {}),
    ...(query.placeOfService ? { placeOfService: query.placeOfService } : {}),
    ...(query.geoArea ? { geoArea: query.geoArea } : {}),
    ...(searchOr(query.search, ['code', 'geoArea']) || {}),
  };
  if (!hasQuery(rawQuery)) {
    return { items: await prisma.rateReference.findMany({ where }) };
  }
  const [items, total] = await prisma.$transaction([
    prisma.rateReference.findMany({
      where,
      orderBy: { id: 'asc' },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.rateReference.count({ where }),
  ]);
  return { items, meta: pageMeta(query.page, query.limit, total) };
}

async function getRateReference(id) {
  const rate = await prisma.rateReference.findUnique({ where: { id } });
  if (!rate) throw notFound('RATE_REFERENCE_NOT_FOUND', 'Rate reference not found.');
  return rate;
}

async function updateRateReference(id, data, actor) {
  try {
    return await transaction(async (tx) => {
      const existing = await tx.rateReference.findUnique({ where: { id } });
      if (!existing) throw notFound('RATE_REFERENCE_NOT_FOUND', 'Rate reference not found.');
      const merged = {
        payerId: data.payerId ?? existing.payerId,
        code: data.code ?? existing.code,
        codeType: data.codeType,
        placeOfService: data.placeOfService ?? existing.placeOfService,
        geoArea: data.geoArea ?? existing.geoArea,
        rate: data.rate !== undefined ? data.rate : Number(existing.rate),
        effectiveDate: data.effectiveDate ?? existing.effectiveDate,
      };
      const normalized = await validateRateReferences(tx, merged, id);
      const updated = await tx.rateReference.update({ where: { id }, data: normalized });
      await audit(tx, actor, AUDIT_ACTIONS.RATE_REFERENCE_UPDATED, AUDIT_ENTITIES.RATE_REFERENCE, id);
      return updated;
    });
  } catch (error) {
    throw mapPrismaError(error, {
      duplicateCode: 'RATE_CONFLICT',
      duplicateMessage: 'A conflicting rate reference already exists.',
      notFoundCode: 'RATE_REFERENCE_NOT_FOUND',
      notFoundMessage: 'Rate reference not found.',
    });
  }
}

async function deleteRateReference(id, actor) {
  try {
    return await transaction(async (tx) => {
      const existing = await tx.rateReference.findUnique({ where: { id } });
      if (!existing) throw notFound('RATE_REFERENCE_NOT_FOUND', 'Rate reference not found.');
      const deleted = await tx.rateReference.delete({ where: { id } });
      await audit(tx, actor, AUDIT_ACTIONS.RATE_REFERENCE_DELETED, AUDIT_ENTITIES.RATE_REFERENCE, id);
      return deleted;
    });
  } catch (error) {
    throw mapPrismaError(error, {
      notFoundCode: 'RATE_REFERENCE_NOT_FOUND',
      notFoundMessage: 'Rate reference not found.',
    });
  }
}

module.exports = {
  actorOf,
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
  createPayerRule,
  listPayerRules,
  getPayerRulesByPayer,
  getPayerRule,
  updatePayerRule,
  deletePayerRule,
  createClaimEditRule,
  listClaimEditRules,
  getClaimEditRule,
  updateClaimEditRule,
  deleteClaimEditRule,
  listCodes,
  getCode,
  createCode,
  updateCode,
  deleteCode,
  createRateReference,
  listRateReferences,
  getRateReference,
  updateRateReference,
  deleteRateReference,
};
