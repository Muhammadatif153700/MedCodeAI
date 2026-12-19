const express = require('express');
const { z } = require('zod');
const { ROLES } = require('../../constants/roles');
const { authenticate } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/rbac.middleware');
const validate = require('../../middleware/validate.middleware');
const asyncHandler = require('../../utils/asyncHandler');
const { sendSuccess } = require('../../utils/ApiResponse');
const records = require('./records.service');

const router = express.Router();
const id = z.coerce.number().int().positive();
const idParam = { params: z.object({ id }) };
const pagination = {
  query: z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    encounterId: id.optional(),
    patientId: id.optional(),
    status: z.enum(['UPLOADED', 'ANALYZING', 'ANALYZED', 'FAILED']).optional(),
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
  }).strict().refine(q => !q.from || !q.to || Date.parse(q.from) <= Date.parse(q.to), { message: 'from must not be after to' }),
};
const upload = { body: z.object({
  encounterId: id,
  fileName: z.string().trim().min(1).max(160).regex(/^[^\\/]+$/),
  mimeType: z.enum(['text/plain', 'application/pdf']),
  contentBase64: z.string().min(4).max(14000000),
}).strict() };
const update = { body: z.object({ encounterId: id }).strict() };

router.use(authenticate);
router.get('/', authorize(ROLES.ADMIN, ROLES.CODER, ROLES.REVIEWER, ROLES.BILLING_SPECIALIST),
  validate(pagination), asyncHandler(async (req, res) => {
    const { items, meta } = await records.list(req.query);
    sendSuccess(res, 200, items, meta);
  }));
router.post('/', authorize(ROLES.ADMIN, ROLES.CODER), validate(upload),
  asyncHandler(async (req, res) => sendSuccess(res, 201, { record: await records.upload(req.body, req.user, req.ip) })));
router.get('/:id', authorize(ROLES.ADMIN, ROLES.CODER, ROLES.REVIEWER, ROLES.BILLING_SPECIALIST),
  validate(idParam), asyncHandler(async (req, res) => sendSuccess(res, 200, { record: await records.get(req.params.id) })));
router.get('/:id/download', authorize(ROLES.ADMIN, ROLES.CODER, ROLES.REVIEWER),
  validate(idParam), asyncHandler(async (req, res) => {
    const { record, bytes } = await records.download(req.params.id);
    res.set('Content-Type', record.fileType);
    res.set('Content-Disposition', 'attachment; filename="medical-record-' + record.id + (record.fileType === 'application/pdf' ? '.pdf' : '.txt') + '"');
    res.set('Cache-Control', 'no-store');
    res.send(bytes);
  }));
router.patch('/:id', authorize(ROLES.ADMIN, ROLES.CODER), validate(idParam), validate(update),
  asyncHandler(async (req, res) => sendSuccess(res, 200, { record: await records.update(req.params.id, req.body, req.user, req.ip) })));
router.delete('/:id', authorize(ROLES.ADMIN), validate(idParam),
  asyncHandler(async (req, res) => sendSuccess(res, 200, { deleted: await records.remove(req.params.id, req.user, req.ip) })));
module.exports = router;
