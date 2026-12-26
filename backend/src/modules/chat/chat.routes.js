const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const { env } = require('../../config/env');
const { ROLES } = require('../../constants/roles');
const { authenticate } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/rbac.middleware');
const validate = require('../../middleware/validate.middleware');
const ApiError = require('../../utils/ApiError');
const controller = require('./chat.controller');
const { empty, params, page, message } = require('./chat.schemas');
const { createRateLimitStore } = require('../../middleware/rate-limit.store');

const writes = rateLimit({
  windowMs: 60000, max: env.CHAT_RATE_LIMIT_MAX, keyGenerator: req => String(req.user.id),
  standardHeaders: true, legacyHeaders: false,
  store: createRateLimitStore('chat'),
  handler: (_req, _res, next) => next(new ApiError(429, 'RATE_LIMIT_EXCEEDED', 'Please retry chat later.')),
});
router.use(authenticate, authorize(...Object.values(ROLES)), (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
router.post('/sessions', writes, validate({ query: empty, body: empty.optional() }), controller.create);
router.get('/sessions', validate({ query: page }), controller.list);
router.get('/sessions/:id', validate({ params, query: empty }), controller.get);
router.get('/sessions/:id/messages', validate({ params, query: page }), controller.list);
router.post('/sessions/:id/messages', writes, validate({ params, query: empty, body: message }), controller.send);

module.exports = router;
