// Run through npm run test:integration only. The shared setup verifies the
// disposable database before helpers or Prisma can connect.
const {
  prisma, disconnectPrisma, uniqueTag, createTracker, cleanupTracked, createSyntheticUser,
} = require('./helpers');
const { startCoding, markValidated } = require('../../src/modules/encounters');
const claims = require('../../src/modules/claims/claim.service');
const reports = require('../../src/modules/reports/report.service');
const { loadCurrentValidationSnapshot } = require('../../src/modules/validation/validation.snapshot');

describe('KAN-7 persisted report and mock claim lifecycle', () => {
  const tracker = createTracker();
  let encounterId;
  let billing;

  beforeAll(async () => {
    const { user: coder } = await createSyntheticUser(tracker, 'CODER');
    const { user: reviewer } = await createSyntheticUser(tracker, 'REVIEWER');
    const { user } = await createSyntheticUser(tracker, 'BILLING_SPECIALIST');
    billing = { userId: user.id, role: user.role.name, ipAddress: null };

    const patient = await prisma.patient.findFirstOrThrow();
    const provider = await prisma.provider.findFirstOrThrow();
    const plan = await prisma.insurancePlan.findFirstOrThrow();
    const encounter = await prisma.encounter.create({
      data: {
        patientId: patient.id, providerId: provider.id, payerId: plan.payerId, planId: plan.id,
        encounterDate: new Date('2026-10-12'), placeOfService: '11',
      },
    });
    encounterId = encounter.id;
    tracker.encounterIds.push(encounterId);
    const record = await prisma.medicalRecord.create({
      data: {
        encounterId, uploadedBy: coder.id, status: 'ANALYZED',
        filePath: 'synthetic/' + uniqueTag('kan7') + '.txt', fileType: 'text/plain',
      },
    });
    tracker.medicalRecordIds.push(record.id);
    await startCoding(encounterId, { userId: coder.id, role: coder.role.name });
    const analysis = await prisma.aiAnalysis.create({
      data: {
        recordId: record.id, runBy: coder.id, status: 'ANALYZED', modelName: 'test', extractedJson: {},
        codingSuggestions: { create: [
          { codeType: 'ICD10', icd10Code: 'SYN-ICD-001', description: 'Test diagnosis',
            supportingText: 'Synthetic', reason: 'Test', reviewedBy: reviewer.id, reviewStatus: 'ACCEPTED' },
          { codeType: 'CPT', cptCode: 'SYN-CPT-001', description: 'Test procedure',
            supportingText: 'Synthetic', reason: 'Test', reviewedBy: reviewer.id, reviewStatus: 'EDITED',
            modifiers: { create: { modifierCode: 'SM1', reviewStatus: 'ACCEPTED' } } },
        ] },
      },
    });
    tracker.aiAnalysisIds.push(analysis.id);
    const current = await loadCurrentValidationSnapshot(prisma, encounterId);
    const run = await prisma.validationRun.create({
      data: {
        encounterId,
        snapshotHash: current.snapshotHash,
        snapshotJson: current.snapshot,
        overallStatus: 'PASSED',
        modelVersion: 'deterministic-v2.0',
      },
    });
    tracker.validationRunIds.push(run.id);
    const check = await prisma.validationResult.create({
      data: {
        encounterId,
        runId: run.id,
        codingSnapshotHash: current.snapshotHash,
        ruleType: 'TEST',
        message: 'Synthetic validation',
        status: 'PASSED',
        modelVersion: 'deterministic-v2.0',
      },
    });
    tracker.validationResultIds.push(check.id);
    await markValidated(encounterId, billing);
  });

  afterAll(async () => {
    try {
      await cleanupTracked(tracker);
    } finally {
      await disconnectPrisma();
    }
  });

  test('report persists the snapshot and export audit', async () => {
    const report = await reports.generate(encounterId, billing);
    tracker.reportIds.push(report.id);
    expect(report.contentJson.codes).toHaveLength(2);
    expect(report.contentJson.rates).toContainEqual(expect.objectContaining({ code: 'SYN-CPT-001' }));
    const pdf = await reports.exportPdf(report.id, billing);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await reports.get(report.id)).status).toBe('EXPORTED');
    const audit = await prisma.auditLog.count({
      where: { userId: billing.userId, action: 'REPORT_EXPORTED', entity: 'REPORT', entityId: report.id },
    });
    expect(audit).toBe(1);
  });

  test('competing submissions produce one receipt, one transition and a complete history', async () => {
    const { sourceVersion } = await claims.preview(encounterId);
    const { claim } = await claims.prepare(encounterId, { sourceVersion, authorizationNumber: 'DEMO-OK' }, billing);
    tracker.claimIds.push(claim.id);
    const confirm = () => claims.submit(claim.id, { revision: claim.revision, confirmed: true }, billing);
    const attempts = await Promise.allSettled([confirm(), confirm()]);
    expect(attempts.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.find(r => r.status === 'rejected').reason.statusCode).toBe(409);
    const encounter = await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId } });
    expect(encounter.status).toBe('CLAIM_SUBMITTED');
    for (const status of ['IN_PROCESS', 'ACCEPTED', 'PAID']) {
      const result = await claims.poll(claim.id, billing);
      expect(result.status).toBe(status);
    }
    const paid = await claims.get(claim.id);
    expect(paid.statusHistory.map(e => e.status)).toEqual([
      'DRAFT', 'VALIDATED', 'READY', 'SUBMITTED', 'IN_PROCESS', 'ACCEPTED', 'PAID',
    ]);
  }, 120000);
});
