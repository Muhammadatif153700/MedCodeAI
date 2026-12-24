const { prisma } = require('../../config/prisma');
const ApiError = require('../../utils/ApiError');
const HTTP_STATUS = require('../../constants/httpStatus');
const { dateOnly } = require('./validation.snapshot');

const CURRENCY = 'USD';

function decimalToCents(value) {
  if (value === null || value === undefined) return null;
  const raw =
    typeof value === 'object' && typeof value.toString === 'function'
      ? value.toString()
      : String(value);
  const trimmed = raw.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;

  const [whole, fraction = ''] = trimmed.split('.');
  let cents = BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2));
  if (fraction.length > 2 && Number(fraction[2]) >= 5) {
    cents += 1n;
  }
  return cents;
}

function formatCents(cents) {
  const whole = cents / 100n;
  const fraction = (cents % 100n).toString().padStart(2, '0');
  return `${whole}.${fraction}`;
}

function normalizeUnitCount(units) {
  if (units === undefined || units === null) return 1;
  if (!Number.isInteger(units) || units < 1 || units > 1000000) {
    throw new ApiError(
      HTTP_STATUS.BAD_REQUEST,
      'INVALID_REIMBURSEMENT_ITEM',
      'Reimbursement item units must be a positive integer.'
    );
  }
  return units;
}

function compareEffectiveDateDesc(a, b) {
  const dateA = dateOnly(a.effectiveDate) || '';
  const dateB = dateOnly(b.effectiveDate) || '';
  if (dateA !== dateB) return dateB.localeCompare(dateA);
  const idA = Number.isFinite(Number(a.id)) ? Number(a.id) : -1;
  const idB = Number.isFinite(Number(b.id)) ? Number(b.id) : -1;
  return idB - idA;
}

function rateMatchesContext(rate, { payerId, placeOfService, serviceDate, geoArea }) {
  if (rate.code === null || rate.code === undefined) return false;
  if (
    rate.payerId !== null &&
    rate.payerId !== undefined &&
    Number(rate.payerId) !== Number(payerId)
  ) {
    return false;
  }
  if (
    rate.placeOfService !== null &&
    rate.placeOfService !== undefined &&
    String(rate.placeOfService) !== String(placeOfService)
  ) {
    return false;
  }
  if (geoArea && String(rate.geoArea ?? '').trim() !== geoArea) return false;
  if (serviceDate) {
    const effectiveDate = dateOnly(rate.effectiveDate);
    if (!effectiveDate || effectiveDate > serviceDate) return false;
  }
  return true;
}

async function calculateReimbursementEstimate(params, dbClient = prisma) {
  const {
    payerId,
    planId = null,
    placeOfService,
    serviceDate,
    geoArea = null,
    items = [],
  } = params || {};

  if (!Number.isInteger(Number(payerId)) || Number(payerId) < 1) {
    throw new ApiError(
      HTTP_STATUS.BAD_REQUEST,
      'INVALID_REIMBURSEMENT_QUERY',
      'payerId must be a positive integer.'
    );
  }
  if (!placeOfService) {
    throw new ApiError(
      HTTP_STATUS.BAD_REQUEST,
      'INVALID_REIMBURSEMENT_QUERY',
      'placeOfService is required.'
    );
  }
  const serviceDay = dateOnly(serviceDate);
  if (!serviceDay) {
    throw new ApiError(
      HTTP_STATUS.BAD_REQUEST,
      'INVALID_REIMBURSEMENT_QUERY',
      'A valid serviceDate is required.'
    );
  }

  const requestedGeoArea = geoArea ? String(geoArea).trim() : null;
  const normalizedItems = (items || [])
    .filter(Boolean)
    .map((item) => {
      const code = String(item.code ?? '').trim();
      if (!code) {
        throw new ApiError(
          HTTP_STATUS.BAD_REQUEST,
          'INVALID_REIMBURSEMENT_ITEM',
          'Each reimbursement item requires a code.'
        );
      }
      return {
        code,
        codeType: item.codeType ?? null,
        units: normalizeUnitCount(item.units),
      };
    });

  const warnings = [];
  if (normalizedItems.length === 0) {
    warnings.push({
      code: 'NO_BILLABLE_ITEMS',
      message: 'No procedure codes were provided for reimbursement estimation.',
    });
    return {
      found: false,
      payerId: Number(payerId),
      planId: planId ?? null,
      placeOfService,
      serviceDate: serviceDay,
      geoArea: requestedGeoArea,
      currency: CURRENCY,
      items: [],
      totalAmount: formatCents(0n),
      missingRates: [],
      warnings,
    };
  }

  const uniqueCodes = [...new Set(normalizedItems.map((item) => item.code))];
  const rates = await dbClient.rateReference.findMany({
    where: {
      payerId: Number(payerId),
      code: { in: uniqueCodes },
      placeOfService,
      ...(requestedGeoArea ? { geoArea: requestedGeoArea } : {}),
      effectiveDate: { lte: new Date(`${serviceDay}T00:00:00.000Z`) },
    },
    orderBy: [
      { code: 'asc' },
      { geoArea: 'asc' },
      { effectiveDate: 'desc' },
      { id: 'desc' },
    ],
  });

  const applicableRates = (rates || []).filter((rate) =>
    uniqueCodes.includes(String(rate.code)) &&
    rateMatchesContext(rate, {
      payerId,
      placeOfService,
      serviceDate: serviceDay,
      geoArea: requestedGeoArea,
    })
  );

  let totalCents = 0n;
  const missingRates = [];
  const estimatedItems = normalizedItems.map((item) => {
    const codeCandidates = applicableRates.filter(
      (rate) => String(rate.code) === item.code
    );

    if (codeCandidates.length === 0) {
      if (!missingRates.includes(item.code)) missingRates.push(item.code);
      warnings.push({
        code: 'MISSING_RATE',
        itemCode: item.code,
        message: `No effective rate found for ${item.code} in place of service ${placeOfService}${
          requestedGeoArea ? ` and geography ${requestedGeoArea}` : ''
        } on ${serviceDay}.`,
      });
      return {
        code: item.code,
        codeType: item.codeType,
        units: item.units,
        matched: false,
        rate: null,
        lineTotal: null,
        rateReferenceId: null,
        geoArea: null,
        effectiveDate: null,
      };
    }

    const distinctGeoAreas = [
      ...new Set(
        codeCandidates
          .map((rate) => String(rate.geoArea ?? '').trim())
          .filter(Boolean)
      ),
    ].sort();

    // Never guess a geography when multiple applicable regions exist. The
    // caller must supply geoArea; otherwise the estimate is explicitly
    // ambiguous/incomplete rather than silently selecting an arbitrary rate.
    if (!requestedGeoArea && distinctGeoAreas.length > 1) {
      if (!missingRates.includes(item.code)) missingRates.push(item.code);
      warnings.push({
        code: 'AMBIGUOUS_GEOGRAPHY',
        itemCode: item.code,
        availableGeoAreas: distinctGeoAreas,
        message: `Multiple geographies exist for ${item.code} (${distinctGeoAreas.join(
          ', '
        )}); provide geoArea to select a rate.`,
      });
      return {
        code: item.code,
        codeType: item.codeType,
        units: item.units,
        matched: false,
        rate: null,
        lineTotal: null,
        rateReferenceId: null,
        geoArea: null,
        effectiveDate: null,
      };
    }

    const selectedGeoArea = requestedGeoArea || distinctGeoAreas[0] || null;
    const geoFiltered = selectedGeoArea
      ? codeCandidates.filter(
          (rate) => String(rate.geoArea ?? '').trim() === selectedGeoArea
        )
      : codeCandidates;
    const selectedRate = [...geoFiltered].sort(compareEffectiveDateDesc)[0];
    const rateCents = decimalToCents(selectedRate.rate);

    if (rateCents === null) {
      if (!missingRates.includes(item.code)) missingRates.push(item.code);
      warnings.push({
        code: 'MISSING_RATE',
        itemCode: item.code,
        message: `The selected rate for ${item.code} is not a valid non-negative decimal amount.`,
      });
      return {
        code: item.code,
        codeType: item.codeType,
        units: item.units,
        matched: false,
        rate: null,
        lineTotal: null,
        rateReferenceId: selectedRate.id ?? null,
        geoArea: selectedGeoArea,
        effectiveDate: dateOnly(selectedRate.effectiveDate),
      };
    }

    const lineCents = rateCents * BigInt(item.units);
    totalCents += lineCents;
    return {
      code: item.code,
      codeType: item.codeType,
      units: item.units,
      matched: true,
      rate: formatCents(rateCents),
      lineTotal: formatCents(lineCents),
      rateReferenceId: selectedRate.id ?? null,
      geoArea: selectedGeoArea,
      effectiveDate: dateOnly(selectedRate.effectiveDate),
    };
  });

  if (missingRates.length > 0) {
    warnings.push({
      code: 'ESTIMATE_INCOMPLETE',
      message: `Missing rates for ${missingRates.length} item code(s); total excludes unpriced items.`,
    });
  }

  return {
    found: estimatedItems.some((item) => item.matched),
    payerId: Number(payerId),
    planId: planId ?? null,
    placeOfService,
    serviceDate: serviceDay,
    geoArea: requestedGeoArea,
    currency: CURRENCY,
    items: estimatedItems,
    totalAmount: formatCents(totalCents),
    missingRates,
    warnings,
  };
}

/**
 * Backwards-compatible single-code wrapper around the deterministic estimator.
 */
async function getReimbursementEstimate(
  payerId,
  code,
  placeOfService,
  dbClient = prisma,
  options = {}
) {
  const estimate = await calculateReimbursementEstimate(
    {
      payerId,
      planId: options.planId ?? null,
      placeOfService,
      serviceDate: options.serviceDate ?? new Date(),
      geoArea: options.geoArea ?? null,
      items: [{ code, units: options.units ?? 1 }],
    },
    dbClient
  );
  const item = estimate.items[0] || {
    matched: false,
    lineTotal: null,
    effectiveDate: null,
    geoArea: null,
    rate: null,
  };
  return {
    found: item.matched,
    amount: item.lineTotal ?? formatCents(0n),
    code,
    effectiveDate: item.effectiveDate,
    geoArea: item.geoArea,
    rate: item.rate,
    itemized: estimate.items,
    totalAmount: estimate.totalAmount,
    warnings: estimate.warnings,
  };
}

module.exports = {
  decimalToCents,
  formatCents,
  calculateReimbursementEstimate,
  getReimbursementEstimate,
};
