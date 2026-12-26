const express = require('express');
const HTTP_STATUS = require('../constants/httpStatus');
const { ROLES } = require('../constants/roles');
const ApiError = require('../utils/ApiError');
const { sendSuccess } = require('../utils/ApiResponse');
const asyncHandler = require('../utils/asyncHandler');
const { checkDatabaseHealth } = require('../config/prisma');
const { env } = require('../config/env');
const { checkRedisHealth, getRedisState } = require('../config/redis');
const codeMembership = require('../services/code-membership');
const { authenticate } = require('../middleware/auth.middleware');
const { authorize } = require('../middleware/rbac.middleware');
const authRoutes = require('../modules/auth/auth.routes');
const { auditController } = require('../modules/audit');
const { userRoutes, profileRoutes, userController } = require('../modules/users');
const { patientRoutes } = require('../modules/patients');
const { providerRoutes } = require('../modules/providers');
const { encounterRoutes } = require('../modules/encounters');
const payersRoutes = require('../modules/payers/payers.routes');
const validationRoutes = require('../modules/validation/validation.routes');
const recordRoutes = require('../modules/records/records.routes');
const codingRoutes = require('../modules/coding/coding.routes');
const claimRoutes = require('../modules/claims/claim.routes');
const reportRoutes = require('../modules/reports/report.routes');

const router = express.Router();

/**
 * GET /api/v1/health
 * Application liveness check (independent of database readiness).
 */
router.get('/health', (_req, res) => {
  return sendSuccess(res, HTTP_STATUS.OK, {
    service: 'MedCodeAI API',
    status: 'ok',
  });
});

/**
 * GET /api/v1/health/redis
 * Redis readiness check. Returns 503 when Redis is configured (optional or
 * required) but currently unreachable. Never exposes connection details.
 */
router.get(
  '/health/redis',
  asyncHandler(async (_req, res, next) => {
    const health = await checkRedisHealth();
    if (health.status === 'unavailable') {
      return next(
        new ApiError(
          HTTP_STATUS.SERVICE_UNAVAILABLE,
          'REDIS_UNAVAILABLE',
          'Redis service is currently unavailable'
        )
      );
    }
    return sendSuccess(res, HTTP_STATUS.OK, { redis: health.status, mode: env.REDIS_MODE });
  })
);

/**
 * GET /api/v1/health/bloom
 * Aggregate Bloom filter metadata only (counts, parameters, freshness).
 */
router.get(
  '/health/bloom',
  asyncHandler(async (_req, res) => {
    return sendSuccess(res, HTTP_STATUS.OK, {
      namespaces: await codeMembership.getBloomStatus(),
      redis: getRedisState(),
    });
  })
);

/**
 * GET /api/v1/health/db
 * Database readiness check using a non-destructive read-only query.
 * Never exposes hostnames, credentials, or internal SQL errors.
 */
router.get(
  '/health/db',
  asyncHandler(async (_req, res, next) => {
    try {
      await checkDatabaseHealth();
      return sendSuccess(res, HTTP_STATUS.OK, {
        database: 'connected',
      });
    } catch (_err) {
      return next(
        new ApiError(
          HTTP_STATUS.SERVICE_UNAVAILABLE,
          'DATABASE_UNAVAILABLE',
          'Database service is currently unavailable'
        )
      );
    }
  })
);

/**
 * Authentication routes (KAN-12, KAN-13)
 */
router.use('/auth', authRoutes);

/**
 * Self-service Profile routes (KAN-16)
 */
router.use('/profile', profileRoutes);

/**
 * Administrator User & Role Management routes (KAN-15)
 */
router.use('/users', userRoutes);
router.get('/roles', authenticate, authorize(ROLES.ADMIN), userController.listRoles);

/**
 * Administrator-only Audit Log retrieval (FR-29 / UC-29 / KAN-20)
 */
router.get(
  '/audit-logs',
  authenticate,
  authorize(ROLES.ADMIN),
  auditController.listAuditLogs
);

/**
 * Claims & Reports routes (KAN-7).
 * These routers define full paths relative to /api/v1 and are mounted before
 * the generic encounters router to avoid an extra encounter auth/RBAC pass.
 */
router.use(claimRoutes);
router.use(reportRoutes);

/**
 * Core Medical Entity routes (KAN-17, KAN-18, KAN-19)
 */
router.use('/patients', patientRoutes);
router.use('/providers', providerRoutes);
router.use('/encounters', encounterRoutes);

/**
 * Payers & Validation routes (KAN-6)
 */
router.use('/payers', payersRoutes);
router.use('/validation', validationRoutes);

/** Medical Records & AI Coding routes (KAN-5) */
router.use('/records', recordRoutes);
router.use('/coding', codingRoutes);
router.use('/chat', require('../modules/chat/chat.routes'));
router.use('/dashboard', require('../modules/dashboard/dashboard.routes'));

module.exports = router;
