const router = require('express').Router();
const { z } = require('zod');
const { authenticate } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/rbac.middleware');
const validate = require('../../middleware/validate.middleware');
const { ROLES } = require('../../constants/roles');
const { params, empty, pagination } = require('../claims/workflow');
const controller = require('./report.controller');

const writers = [ROLES.ADMIN, ROLES.BILLING_SPECIALIST, ROLES.CODER];
const noStore = (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};
const manage = [authenticate, authorize(...writers), noStore];
const view = [authenticate, authorize(...writers, ROLES.REVIEWER), noStore];
const exportOptions = z.object({ print: z.enum(['true', 'false']).optional() }).strict();

router.post('/encounters/:id/reports', ...manage, validate({ params, body: empty }), controller.generate);
router.get('/reports', ...view, validate({ query: pagination }), controller.list);
router.get('/reports/:id', ...view, validate({ params }), controller.get);
router.get('/reports/:id/export', ...manage, validate({ params, query: exportOptions }), controller.exportPdf);

module.exports = router;
