const { z } = require('zod');

const positive = z.number().int().positive().max(2147483647);
const id = z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(positive);
const empty = z.object({}).strict();
const params = z.object({ id }).strict();
const page = z.object({
  page: id.pipe(z.number().max(1000000)).default('1'),
  limit: id.pipe(z.number().max(100)).default('20'),
}).strict();
const message = z.union([
  z.object({ content: z.string().trim().min(1).max(2000).regex(/^[^\0]+$/) }).strict(),
  z.object({ retryMessageId: positive }).strict(),
]);

module.exports = { empty, params, page, message };
