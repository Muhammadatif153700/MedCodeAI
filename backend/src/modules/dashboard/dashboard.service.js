const { prisma } = require('../../config/prisma');
const { ROLES } = require('../../constants/roles');
const { needsAttention } = require('../claims/claim.service');

const actions = {
  [ROLES.ADMIN]: ['REVIEW_ACCOUNTS', 'VIEW_AUDIT_LOGS', 'MANAGE_PAYERS'],
  [ROLES.BILLING_SPECIALIST]: ['FOLLOW_UP_CLAIMS', 'VALIDATE_ENCOUNTER', 'ESTIMATE_REIMBURSEMENT'],
  [ROLES.CODER]: ['ANALYZE_RECORD', 'VALIDATE_ENCOUNTER'],
  [ROLES.REVIEWER]: ['REVIEW_SUGGESTIONS', 'VIEW_REPORTS'],
};

function range({ startDate, endDate }) {
  return {
    ...(startDate && { gte: startDate }),
    ...(endDate && { lt: new Date(endDate.getTime() + 86400000) }),
  };
}

// Prisma's distinct + findMany may materialize the full run history. Select
// the latest run *before* filtering risks, with the same tie-break as validation.
async function currentRisks({ startDate, endDate }) {
  const [row] = await prisma.$queryRaw`
    SELECT count(*)::int AS total
    FROM (
      SELECT DISTINCT ON (v.encounter_id) v.encounter_id, v.id
      FROM validation_runs v JOIN encounters e ON e.id = v.encounter_id
      WHERE (${startDate ?? null}::date IS NULL OR e.encounter_date >= ${startDate ?? null}::date)
        AND (${endDate ?? null}::date IS NULL OR e.encounter_date <= ${endDate ?? null}::date)
      ORDER BY v.encounter_id, v.created_at DESC, v.id DESC
    ) latest
    JOIN denial_risks r ON r.run_id = latest.id AND r.encounter_id = latest.encounter_id
    WHERE r.risk_level IN ('MEDIUM', 'HIGH')`;
  return row.total;
}

async function summary(role, dates) {
  const encounter = { encounterDate: range(dates) };
  const [totalEncounters, recordsAnalyzed, pendingReviews, potentialDenialRisks, extra] = await Promise.all([
    prisma.encounter.count({ where: encounter }),
    prisma.medicalRecord.count({ where: { encounter, status: 'ANALYZED' } }),
    prisma.codingSuggestion.count({ where: { reviewStatus: 'SUGGESTED', analysis: { record: { encounter } } } }),
    currentRisks(dates),
    role === ROLES.ADMIN ? prisma.user.count({ where: { accountStatus: 'PENDING', createdAt: range(dates) } })
      : role === ROLES.BILLING_SPECIALIST ? prisma.claim.count({ where: { encounter, status: { in: needsAttention } } })
        : undefined,
  ]);
  return {
    totalEncounters, recordsAnalyzed, pendingReviews, potentialDenialRisks,
    ...(role === ROLES.ADMIN && { pendingApprovals: extra }),
    ...(role === ROLES.BILLING_SPECIALIST && { claimsRequiringFollowUp: extra }),
    quickActions: [...actions[role], 'OPEN_CHAT'],
  };
}

async function breakdown(model, where) {
  const groups = await model.groupBy({ by: ['status'], where, _count: { _all: true } });
  return Object.fromEntries(groups.map(row => [row.status, row._count._all]));
}

async function statistics(role, dates) {
  const encounter = { encounterDate: range(dates) };
  const [encounterStatus, claimStatus] = await Promise.all([
    breakdown(prisma.encounter, encounter),
    role === ROLES.BILLING_SPECIALIST ? breakdown(prisma.claim, { encounter }) : undefined,
  ]);
  return { encounterStatus, ...(claimStatus && { claimStatus }) };
}

async function recentActivity(_role, dates) {
  const analyses = await prisma.aiAnalysis.findMany({
    where: { createdAt: range(dates) }, take: dates.limit,
    select: { id: true, status: true, createdAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  return { analyses };
}

module.exports = { summary, statistics, recentActivity };
