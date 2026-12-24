const fs = require('fs');
const path = require('path');
const {
  PrismaClient,
  AccountApprovalStatus,
  MedicalRecordStatus,
  ReviewStatus,
  ClaimStatus,
  CodeType,
  RiskLevel,
} = require('@prisma/client');

describe('Prisma Schema Contract Verification (Phase 3 / KAN-10)', () => {
  test('Exposes all 27 expected ERD model accessors on PrismaClient', () => {
    const client = new PrismaClient();
    const expectedDelegates = [
      'role',
      'user',
      'auditLog',
      'patient',
      'provider',
      'encounter',
      'medicalRecord',
      'aiAnalysis',
      'codingSuggestion',
      'suggestionModifier',
      'icd10Code',
      'cptCode',
      'hcpcsCode',
      'modifier',
      'payer',
      'insurancePlan',
      'payerRule',
      'rateReference',
      'claimEditRule',
      'validationRun',
      'validationResult',
      'denialRisk',
      'report',
      'claim',
      'claimStatusHistory',
      'chatSession',
      'chatMessage',
    ];

    expect(expectedDelegates).toHaveLength(27);
    for (const delegate of expectedDelegates) {
      expect(client[delegate]).toBeDefined();
      expect(typeof client[delegate].findMany).toBe('function');
    }
  });

  test('Exposes shared workflow and status enums matching requirements', () => {
    expect(Object.values(AccountApprovalStatus)).toEqual([
      'PENDING',
      'APPROVED',
      'REJECTED',
    ]);
    expect(Object.values(MedicalRecordStatus)).toEqual([
      'UPLOADED',
      'ANALYZING',
      'ANALYZED',
      'FAILED',
    ]);
    expect(Object.values(ReviewStatus)).toEqual([
      'SUGGESTED',
      'ACCEPTED',
      'EDITED',
      'REJECTED',
    ]);
    expect(Object.values(ClaimStatus)).toEqual([
      'DRAFT',
      'VALIDATED',
      'READY',
      'SUBMITTED',
      'IN_PROCESS',
      'PENDING_INFO',
      'REJECTED',
      'CORRECTED',
      'RESUBMITTED',
      'ACCEPTED',
      'PAID',
      'DENIED',
      'APPEALED',
      'CLOSED',
    ]);
    expect(Object.values(CodeType)).toEqual(['ICD10', 'CPT', 'HCPCS']);
    expect(Object.values(RiskLevel)).toEqual(['LOW', 'MEDIUM', 'HIGH']);
  });

  test('Initial SQL migration defines all 26 tables, PostgreSQL constraints, and no DROP statements', () => {
    const migrationPath = path.resolve(
      __dirname,
      '../prisma/migrations/20261125000000_init/migration.sql'
    );
    const sql = fs.readFileSync(migrationPath, 'utf8');

    expect(sql).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(sql).not.toMatch(/\bTRUNCATE\b/i);
    expect((sql.match(/CREATE TABLE "/g) || [])).toHaveLength(26);
    expect(sql).toContain('coding_suggestions_units_positive');
    expect(sql).toContain('coding_suggestions_code_reference_check');
    expect(sql).toContain('rate_references_rate_non_negative');
    expect(sql).toContain('encounters_plan_payer_fkey');
    expect(sql).toContain('users_approved_requires_role');
  });

  test('Phase 9B forward-only migration adds token_version and nullable audit_logs.user_id without destructive DDL', () => {
    const p9bPath = path.resolve(
      __dirname,
      '../prisma/migrations/20261127000000_phase9b_security_hardening/migration.sql'
    );
    const sql = fs.readFileSync(p9bPath, 'utf8');

    expect(sql).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(sql).not.toMatch(/\bDROP\s+COLUMN\b/i);
    expect(sql).not.toMatch(/\bTRUNCATE\b/i);
    expect(sql).toContain('ADD COLUMN "token_version" INTEGER NOT NULL DEFAULT 0');
    expect(sql).toContain('ALTER COLUMN "user_id" DROP NOT NULL');
  });

  test('Phase 3 validation freshness migration is additive and preserves legacy rows', () => {
    const migrationPath = path.resolve(
      __dirname,
      '../prisma/migrations/20261223000000_validation_freshness/migration.sql'
    );
    const sql = fs.readFileSync(migrationPath, 'utf8');

    expect(sql).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(sql).not.toMatch(/\bDROP\s+COLUMN\b/i);
    expect(sql).not.toMatch(/\bTRUNCATE\b/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect((sql.match(/CREATE TABLE "/g) || [])).toHaveLength(1);
    expect(sql).toContain('CREATE TABLE "validation_runs"');
    expect(sql).toContain('ADD COLUMN "run_id" INTEGER');
    expect(sql).toContain('ADD COLUMN "coding_snapshot_hash" TEXT');
    expect(sql).toContain('ADD COLUMN "effective_date" DATE');
    expect(sql).toContain('ADD COLUMN "end_date" DATE');
    expect(sql).toContain('ADD COLUMN "modifier_code" TEXT');
    expect(sql).toContain('"validation_runs_encounter_id_fkey"');
    expect(sql).toContain('"validation_results_run_id_fkey"');
    expect(sql).toContain('"denial_risks_run_id_fkey"');
  });
});
