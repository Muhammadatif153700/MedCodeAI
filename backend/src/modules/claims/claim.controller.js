const HTTP = require('../../constants/httpStatus');
const { sendSuccess } = require('../../utils/ApiResponse');
const asyncHandler = require('../../utils/asyncHandler');
const { actor } = require('./workflow');
const service = require('./claim.service');
const schemas = require('./claim.schemas');

exports.preview = asyncHandler(async (req, res) => {
  return sendSuccess(res, HTTP.OK, await service.preview(req.params.id));
});

exports.prepare = asyncHandler(async (req, res) => {
  const { claim, created } = await service.prepare(req.params.id, req.body, actor(req));
  return sendSuccess(res, created ? HTTP.CREATED : HTTP.OK, { claim });
});

exports.list = asyncHandler(async (req, res) => {
  // Express 5 query is a getter. The shared validator does not persist transforms.
  const { items, meta } = await service.list(schemas.list.parse(req.query));
  return sendSuccess(res, HTTP.OK, items, meta);
});

exports.followUp = asyncHandler(async (req, res) => {
  const { items, meta } = await service.list({ ...schemas.followUp.parse(req.query), needsFollowUp: true });
  return sendSuccess(res, HTTP.OK, items, meta);
});

exports.get = asyncHandler(async (req, res) => {
  return sendSuccess(res, HTTP.OK, { claim: await service.get(req.params.id) });
});

exports.poll = asyncHandler(async (req, res) => {
  return sendSuccess(res, HTTP.OK, { claim: await service.poll(req.params.id, actor(req)) });
});

for (const name of ['edit', 'submit', 'appeal']) {
  exports[name] = asyncHandler(async (req, res) => {
    const claim = await service[name](req.params.id, req.body, actor(req));
    return sendSuccess(res, HTTP.OK, { claim });
  });
}
