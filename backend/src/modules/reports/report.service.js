const { prisma } = require('../../config/prisma');
const HTTP = require('../../constants/httpStatus');
const ApiError = require('../../utils/ApiError');
const { AUDIT_ACTIONS: ACTION, AUDIT_ENTITIES: ENTITY } = require('../audit');
const { transaction, audit, pageOf } = require('../claims/workflow');
const { loadEncounter, dateOnly } = require('../claims/encounter-data');
const { renderReport } = require('./report.pdf');

async function references(tx, { payer, plan, encounter, codes }) {
  const effectiveDate = { lte: new Date(encounter.encounterDate) };
  const rules = await tx.payerRule.findMany({
    where: { payerId: payer.id, OR: [{ planId: null }, { planId: plan.id }], effectiveDate },
    orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
    select: { ruleType: true, planId: true, ruleJson: true, effectiveDate: true },
  });
  // No geographic area is recorded on Encounter. Keep the latest applicable
  // rate for each code and area, without guessing one area or summing across them.
  const procedures = codes.filter(c => c.codeType !== 'ICD10').map(c => c.code);
  const rates = await tx.rateReference.findMany({
    where: {
      payerId: payer.id, placeOfService: encounter.placeOfService,
      code: { in: procedures }, effectiveDate,
    },
    orderBy: [{ code: 'asc' }, { geoArea: 'asc' }, { effectiveDate: 'desc' }, { id: 'desc' }],
    distinct: ['code', 'geoArea'],
    select: { code: true, geoArea: true, rate: true, effectiveDate: true },
  });
  return {
    requirements: rules.map(r => ({ ...r, effectiveDate: dateOnly(r.effectiveDate) })),
    rates: rates.map(r => ({ ...r, effectiveDate: dateOnly(r.effectiveDate), rate: r.rate.toFixed(2) })),
  };
}

function generate(encounterId, actor) {
  return transaction(async tx => {
    const data = await loadEncounter(tx, encounterId);
    const { patient, ...details } = data;
    // The report needs a patient identifier, not billing demographics or member ID.
    const contentJson = {
      ...details, patientId: patient.id, generatedAt: new Date().toISOString(),
      ...await references(tx, data),
    };
    const report = await tx.report.create({
      data: { encounterId, contentJson, generatedBy: actor.userId, status: 'GENERATED' },
    });
    await audit(tx, actor, ACTION.REPORT_GENERATED, ENTITY.REPORT, report.id);
    return report;
  });
}

async function get(id) {
  const report = await prisma.report.findUnique({ where: { id } });
  if (!report) throw new ApiError(HTTP.NOT_FOUND, 'REPORT_NOT_FOUND', 'Report not found');
  return report;
}

async function list({ page, limit, encounterId }) {
  const where = { encounterId };
  const [items, total] = await prisma.$transaction([
    prisma.report.findMany({
      where, orderBy: { id: 'desc' }, skip: (page - 1) * limit, take: limit,
      select: { id: true, encounterId: true, status: true, generatedBy: true },
    }),
    prisma.report.count({ where }),
  ], { isolationLevel: 'RepeatableRead' });
  return pageOf(items, total, page, limit);
}

async function exportPdf(id, actor) {
  const report = await get(id);
  let pdf;
  try {
    pdf = renderReport(report);
  } catch {
    throw new ApiError(HTTP.INTERNAL_SERVER_ERROR, 'REPORT_RENDER_FAILED', 'Could not render the report.');
  }
  await transaction(async tx => {
    await tx.report.update({ where: { id }, data: { status: 'EXPORTED' } });
    await audit(tx, actor, ACTION.REPORT_EXPORTED, ENTITY.REPORT, id);
  });
  return pdf;
}

module.exports = { generate, get, list, exportPdf };
