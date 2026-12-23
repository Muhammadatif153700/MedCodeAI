const HTTP_STATUS = require('../../constants/httpStatus');
const asyncHandler = require('../../utils/asyncHandler');
const { sendSuccess } = require('../../utils/ApiResponse');
const AuditService = require('./audit.service');

// GET /api/v1/audit-logs is guarded by authenticate + authorize(ADMIN).
const listAuditLogs = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { items, meta } = await AuditService.list(req.query);
  return sendSuccess(res, HTTP_STATUS.OK, items, meta);
});

module.exports = {
  listAuditLogs,
};
