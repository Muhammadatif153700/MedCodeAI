const router = require('express').Router();
const { authenticate } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/rbac.middleware');
const { ROLES } = require('../../constants/roles');
const asyncHandler = require('../../utils/asyncHandler');
const { sendSuccess } = require('../../utils/ApiResponse');
const { range, activity } = require('./dashboard.schemas');
const service = require('./dashboard.service');

router.use(authenticate, authorize(...Object.values(ROLES)), (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

function endpoint(schema, operation) {
  return asyncHandler(async (req, res) => {
    sendSuccess(res, 200, await operation(req.user.role, schema.parse(req.query)));
  });
}

router.get('/summary', endpoint(range, service.summary));
router.get('/recent-activity', endpoint(activity, service.recentActivity));
router.get('/statistics', endpoint(range, service.statistics));

module.exports = router;
