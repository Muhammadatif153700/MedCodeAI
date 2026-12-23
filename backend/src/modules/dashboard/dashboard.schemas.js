const { z } = require('zod');

const day = z.string().date().transform(value => new Date(`${value}T00:00:00Z`));
const dates = z.object({ startDate: day.optional(), endDate: day.optional() }).strict();
function ordered(schema) {
  return schema.refine(({ startDate, endDate }) => !startDate || !endDate || startDate <= endDate,
    { path: ['endDate'], message: 'endDate must be on or after startDate' });
}

exports.range = ordered(dates);
exports.activity = ordered(dates.extend({
  limit: z.string().regex(/^[1-9]\d?$/).transform(Number).pipe(z.number().max(50)).default('10'),
}));
