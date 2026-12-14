const { z } = require('zod');
const { prisma } = require('../../config/prisma');
const HTTP = require('../../constants/httpStatus');
const ApiError = require('../../utils/ApiError');
const { AuditService } = require('../audit');

// Common to the two KAN-7 modules. Use only the shared Prisma client and audit writer.
async function transaction(work) {
  try {
    return await prisma.$transaction(work, { isolationLevel: 'Serializable' });
  } catch (error) {
    if (error.code === 'P2034') {
      throw new ApiError(HTTP.CONFLICT, 'CONCURRENT_MODIFICATION', 'Data changed. Refresh and retry.');
    }
    throw error;
  }
}

function actor(req) {
  return { userId: req.user.id, role: req.user.role, ipAddress: req.ip };
}

function audit(tx, { userId, ipAddress }, action, entity, entityId) {
  return AuditService.log({ userId, ipAddress, action, entity, entityId }, { tx });
}

const positiveId = z.number().int().positive().max(2147483647);
const id = z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(positiveId);
const params = z.object({ id }).strict();
const empty = z.object({}).strict().optional();
const pagination = z.object({
  encounterId: id.optional(),
  page: id.pipe(z.number().max(1000000)).default('1'),
  limit: id.pipe(z.number().max(100)).default('20'),
}).strict();

function pageOf(items, total, page, limit) {
  return { items, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

module.exports = { transaction, actor, audit, positiveId, params, empty, pagination, pageOf };
