const { calculateReimbursementEstimate } = require('./validation.reimbursement');

// These two features aren't part of the historical snapshot hash. Recompute them
// at each write and when checking claim eligibility, without loading record content.
async function context(db, current) {
  const { encounter, approvedItems } = current;
  const [record, estimate] = await Promise.all([
    db.medicalRecord.findFirst({ where: { encounterId: encounter.id }, select: { id: true } }),
    calculateReimbursementEstimate({
      payerId: encounter.payerId, planId: encounter.planId,
      placeOfService: encounter.placeOfService, serviceDate: encounter.encounterDate,
      items: approvedItems.filter(p => p.codeType !== 'ICD10')
        .map(({ code, codeType, units }) => ({ code, codeType, units })),
    }, db),
  ]);
  return {
    estimate,
    indicators: {
      has_medical_record: Boolean(record),
      rates_complete: estimate.items.length ? estimate.items.every(item => item.matched === true) : null,
    },
  };
}

function sameIndicators(a, b) {
  return a.has_medical_record === b.has_medical_record && a.rates_complete === b.rates_complete;
}

module.exports = { context, sameIndicators };
