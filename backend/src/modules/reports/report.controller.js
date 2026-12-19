const HTTP = require('../../constants/httpStatus');
const { sendSuccess } = require('../../utils/ApiResponse');
const asyncHandler = require('../../utils/asyncHandler');
const { actor, pagination } = require('../claims/workflow');
const service = require('./report.service');

exports.generate = asyncHandler(async (req, res) => {
  const report = await service.generate(req.params.id, actor(req));
  return sendSuccess(res, HTTP.CREATED, { report });
});

exports.get = asyncHandler(async (req, res) => {
  return sendSuccess(res, HTTP.OK, { report: await service.get(req.params.id) });
});

exports.list = asyncHandler(async (req, res) => {
  const { items, meta } = await service.list(pagination.parse(req.query));
  return sendSuccess(res, HTTP.OK, items, meta);
});

exports.exportPdf = asyncHandler(async (req, res) => {
  const pdf = await service.exportPdf(req.params.id, actor(req));
  const mode = req.query.print === 'true' ? 'inline' : 'attachment';
  res.set('Content-Disposition', `${mode}; filename="encounter-report-${req.params.id}.pdf"`);
  return res.type('application/pdf').send(pdf);
});
