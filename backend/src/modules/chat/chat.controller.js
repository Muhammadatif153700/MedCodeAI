const asyncHandler = require('../../utils/asyncHandler');
const { sendSuccess } = require('../../utils/ApiResponse');
const schemas = require('./chat.schemas');
const service = require('./chat.service');

exports.create = asyncHandler(async (req, res) => {
  sendSuccess(res, 201, { session: await service.create(req.user.id) });
});

exports.get = asyncHandler(async (req, res) => {
  sendSuccess(res, 200, { session: await service.get(req.user.id, req.params.id) });
});

exports.list = asyncHandler(async (req, res) => {
  const { items, meta } = await service.list(req.user.id, req.params.id, schemas.page.parse(req.query));
  sendSuccess(res, 200, items, meta);
});

exports.send = asyncHandler(async (req, res) => {
  const data = await service.send(req.user.id, req.params.id, req.body);
  sendSuccess(res, req.body.retryMessageId ? 200 : 201, data);
});
