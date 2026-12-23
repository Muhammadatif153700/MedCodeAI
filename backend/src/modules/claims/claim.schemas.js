const { z } = require('zod');
const { ClaimStatus } = require('@prisma/client');
const { pagination, positiveId } = require('./workflow');

const form = z.object({
  sourceVersion: z.string().regex(/^[a-f0-9]{64}$/),
  authorizationNumber: z.string().trim().regex(/^[A-Za-z0-9._-]{1,64}$/).nullable().optional(),
  billingNote: z.string().trim().max(500).optional(),
}).strict();

const edit = form.extend({ revision: positiveId });
const submit = z.object({ revision: positiveId, confirmed: z.literal(true) }).strict();
const appeal = z.object({ revision: positiveId, reason: z.string().trim().min(1).max(500) }).strict();
const list = pagination.extend({
  status: z.nativeEnum(ClaimStatus).optional(),
  needsFollowUp: z.enum(['true', 'false']).transform(value => value === 'true').optional(),
});

const followUp = list.omit({ needsFollowUp: true, status: true });
module.exports = { form, edit, submit, appeal, list, followUp };
