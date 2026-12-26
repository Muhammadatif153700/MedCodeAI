const express = require('express');
const controller = require('./payers.controller');
const schemas = require('./payers.schemas');
const { authenticate } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/rbac.middleware');
const validate = require('../../middleware/validate.middleware');
const { ROLES } = require('../../constants/roles');

const router = express.Router();

const READ_ROLES = [ROLES.ADMIN, ROLES.CODER, ROLES.BILLING_SPECIALIST];
const CODE_READ_ROLES = [ROLES.ADMIN, ROLES.CODER];
const RULE_READ_ROLES = [ROLES.ADMIN, ROLES.BILLING_SPECIALIST];
const ADMIN_ONLY = [ROLES.ADMIN];

const canRead = authorize(...READ_ROLES);
const canReadCodes = authorize(...CODE_READ_ROLES);
const canReadRules = authorize(...RULE_READ_ROLES);
const canManage = authorize(...ADMIN_ONLY);

// ============================================================================
// KAN-36, KAN-37, KAN-38: Code Libraries
// ============================================================================

router.get('/icd10', authenticate, canReadCodes, validate(schemas.listCodesSchema), controller.getIcd10Codes);
router.post('/icd10', authenticate, canManage, validate(schemas.createCodeSchema), controller.createIcd10Code);
router.get('/icd10/:code', authenticate, canReadCodes, validate({ params: schemas.codeParams }), controller.getIcd10Code);
router.patch('/icd10/:code', authenticate, canManage, validate(schemas.updateCodeSchema), controller.updateIcd10Code);
router.delete('/icd10/:code', authenticate, canManage, validate({ params: schemas.codeParams }), controller.deleteIcd10Code);

router.get('/cpt', authenticate, canReadCodes, validate(schemas.listCodesSchema), controller.getCptCodes);
router.post('/cpt', authenticate, canManage, validate(schemas.createCodeSchema), controller.createCptCode);
router.get('/cpt/:code', authenticate, canReadCodes, validate({ params: schemas.codeParams }), controller.getCptCode);
router.patch('/cpt/:code', authenticate, canManage, validate(schemas.updateCodeSchema), controller.updateCptCode);
router.delete('/cpt/:code', authenticate, canManage, validate({ params: schemas.codeParams }), controller.deleteCptCode);

router.get('/hcpcs', authenticate, canReadCodes, validate(schemas.listCodesSchema), controller.getHcpcsCodes);
router.post('/hcpcs', authenticate, canManage, validate(schemas.createCodeSchema), controller.createHcpcsCode);
router.get('/hcpcs/:code', authenticate, canReadCodes, validate({ params: schemas.codeParams }), controller.getHcpcsCode);
router.patch('/hcpcs/:code', authenticate, canManage, validate(schemas.updateCodeSchema), controller.updateHcpcsCode);
router.delete('/hcpcs/:code', authenticate, canManage, validate({ params: schemas.codeParams }), controller.deleteHcpcsCode);

router.get('/modifiers', authenticate, canReadCodes, validate(schemas.listCodesSchema), controller.getModifiers);
router.post('/modifiers', authenticate, canManage, validate(schemas.createCodeSchema), controller.createModifier);
router.get('/modifiers/:code', authenticate, canReadCodes, validate({ params: schemas.codeParams }), controller.getModifier);
router.patch('/modifiers/:code', authenticate, canManage, validate(schemas.updateCodeSchema), controller.updateModifier);
router.delete('/modifiers/:code', authenticate, canManage, validate({ params: schemas.codeParams }), controller.deleteModifier);

// Phase 11: rebuild the shared Bloom snapshots from PostgreSQL (Admin only).
router.post('/bloom/refresh', authenticate, canManage, controller.refreshBloomFilters);

// ============================================================================
// KAN-33: Insurance Plans
// ============================================================================

router.get('/plans', authenticate, canRead, validate(schemas.listPlansSchema), controller.listPlans);
router.post('/plans', authenticate, canManage, validate(schemas.createPlanSchema), controller.createPlan);
router.get('/plans/:id', authenticate, canRead, validate({ params: schemas.idParams }), controller.getPlan);
router.patch('/plans/:id', authenticate, canManage, validate(schemas.updatePlanSchema), controller.updatePlan);
router.delete('/plans/:id', authenticate, canManage, validate({ params: schemas.idParams }), controller.deletePlan);

// ============================================================================
// KAN-34, KAN-35: Payer Rules & Claim Edits
// ============================================================================

router.get('/rules', authenticate, canReadRules, validate(schemas.listPayerRulesSchema), controller.listPayerRules);
router.get(
  '/rules/:payerId',
  authenticate,
  canReadRules,
  validate({ params: schemas.payerIdParams }),
  controller.getPayerRules
);
router.post(
  '/rules',
  authenticate,
  canManage,
  validate(schemas.createPayerRuleSchema),
  controller.createPayerRule
);
router.patch(
  '/rules/:id',
  authenticate,
  canManage,
  validate(schemas.updatePayerRuleSchema),
  controller.updatePayerRule
);
router.delete(
  '/rules/:id',
  authenticate,
  canManage,
  validate({ params: schemas.idParams }),
  controller.deletePayerRule
);

router.get(
  '/claim-edits',
  authenticate,
  canRead,
  validate(schemas.listClaimEditRulesSchema),
  controller.getClaimEditRules
);
router.post(
  '/claim-edits',
  authenticate,
  canManage,
  validate(schemas.createClaimEditRuleSchema),
  controller.createClaimEditRule
);
router.get(
  '/claim-edits/:id',
  authenticate,
  canRead,
  validate({ params: schemas.idParams }),
  controller.getClaimEditRule
);
router.patch(
  '/claim-edits/:id',
  authenticate,
  canManage,
  validate(schemas.updateClaimEditRuleSchema),
  controller.updateClaimEditRule
);
router.delete(
  '/claim-edits/:id',
  authenticate,
  canManage,
  validate({ params: schemas.idParams }),
  controller.deleteClaimEditRule
);

// ============================================================================
// KAN-39: Rate References
// ============================================================================

router.get('/rates', authenticate, canReadRules, validate(schemas.listRatesSchema), controller.getRateReferences);
router.post(
  '/rates',
  authenticate,
  canManage,
  validate(schemas.createRateSchema),
  controller.createRateReference
);
router.get('/rates/:id', authenticate, canReadRules, validate({ params: schemas.idParams }), controller.getRateReference);
router.patch(
  '/rates/:id',
  authenticate,
  canManage,
  validate(schemas.updateRateSchema),
  controller.updateRateReference
);
router.delete('/rates/:id', authenticate, canManage, validate({ params: schemas.idParams }), controller.deleteRateReference);

// ============================================================================
// KAN-32: Payers (dynamic :id routes registered last so static paths win)
// ============================================================================

router.get('/', authenticate, canRead, validate(schemas.listPayersSchema), controller.listPayers);
router.post('/', authenticate, canManage, validate(schemas.createPayerSchema), controller.createPayer);
router.get('/:id', authenticate, canRead, validate({ params: schemas.idParams }), controller.getPayer);
router.patch('/:id', authenticate, canManage, validate(schemas.updatePayerSchema), controller.updatePayer);
router.delete('/:id', authenticate, canManage, validate({ params: schemas.idParams }), controller.deletePayer);

module.exports = router;
