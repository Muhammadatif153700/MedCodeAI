const router = require('express').Router();
const { authenticate } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/rbac.middleware');
const validate = require('../../middleware/validate.middleware');
const { ROLES } = require('../../constants/roles');
const { params, empty } = require('./workflow');
const schemas = require('./claim.schemas');
const controller = require('./claim.controller');

// Mounted at /api/v1. Keep guards route-specific so unrelated routes fall through.
const billing = [authenticate, authorize(ROLES.BILLING_SPECIALIST), (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
}];

router.get('/encounters/:id/claim-form', ...billing, validate({ params }), controller.preview);
router.post('/encounters/:id/claims', ...billing, validate({ params, body: schemas.form }), controller.prepare);
router.get('/claims', ...billing, validate({ query: schemas.list }), controller.list);
router.get('/claims/follow-up', ...billing, validate({ query: schemas.followUp }), controller.followUp);
router.get('/claims/:id', ...billing, validate({ params }), controller.get);
router.patch('/claims/:id', ...billing, validate({ params, body: schemas.edit }), controller.edit);
router.post('/claims/:id/submit', ...billing, validate({ params, body: schemas.submit }), controller.submit);
router.post('/claims/:id/poll', ...billing, validate({ params, body: empty }), controller.poll);
router.post('/claims/:id/appeal', ...billing, validate({ params, body: schemas.appeal }), controller.appeal);

module.exports = router;
