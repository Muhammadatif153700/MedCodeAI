const {
  buildValidationSnapshot,
  getValidationFreshness,
  approvedCodingItems,
} = require('../src/modules/validation/validation.snapshot');
const {
  MODEL_VERSION,
  evaluatePayerRules,
  evaluateClaimEditRules,
  combineOverallStatus,
  evaluateDenialRisks,
} = require('../src/modules/validation/validation.rules');
const validationService = require('../src/modules/validation/validation.service');
const reimbursement = require('../src/modules/validation/validation.reimbursement');

function baseEncounter(overrides = {}) {
  return {
    id: 11,
    patientId: 7,
    providerId: 9,
    payerId: 1,
    planId: 2,
    encounterDate: new Date('2026-06-15T00:00:00.000Z'),
    placeOfService: '11',
    status: 'CODING_IN_PROGRESS',
    payer: { id: 1, name: 'Demo Health' },
    plan: { id: 2, payerId: 1, name: 'Standard Plan', authRequired: false },
    ...overrides,
  };
}

function baseCodes() {
  return [
    {
      id: 1,
      codeType: 'ICD10',
      icd10Code: 'SYN-ICD-001',
      units: 1,
      reviewStatus: 'ACCEPTED',
      modifiers: [],
    },
    {
      id: 2,
      codeType: 'CPT',
      cptCode: 'SYN-CPT-001',
      units: 2,
      reviewStatus: 'EDITED',
      modifiers: [{ modifierCode: 'SM1', reviewStatus: 'ACCEPTED' }],
    },
  ];
}

function makeDb({
  encounter = baseEncounter(),
  codes = baseCodes(),
  payerRules = [],
  claimEditRules = [],
  rates = [],
  legacyResults = [],
  legacyRisks = [],
} = {}) {
  const state = {
    encounter,
    codes,
    payerRules,
    claimEditRules,
    rates,
    runs: [],
    results: [...legacyResults],
    risks: [...legacyRisks],
  };
  let runSeq = 0;
  let resultSeq = state.results.length;
  let riskSeq = state.risks.length;

  const db = {
    encounter: {
      findUnique: async ({ where }) =>
        where.id === state.encounter.id ? state.encounter : null,
    },
    codingSuggestion: {
      findMany: async () => state.codes,
    },
    payerRule: {
      findMany: async () => state.payerRules,
    },
    claimEditRule: {
      findMany: async () => state.claimEditRules,
    },
    rateReference: {
      findMany: async () => state.rates,
    },
    validationRun: {
      create: async ({ data }) => {
        runSeq += 1;
        const row = {
          id: runSeq,
          ...data,
          createdAt: new Date(Date.UTC(2026, 5, 15, 1, 0, runSeq)),
        };
        state.runs.push(row);
        return { ...row };
      },
      findFirst: async ({ where }) => {
        const matching = state.runs
          .filter((run) => run.encounterId === where.encounterId)
          .sort((a, b) => b.createdAt - a.createdAt || b.id - a.id);
        if (!matching.length) return null;
        const run = matching[0];
        return {
          ...run,
          results: state.results.filter((row) => row.runId === run.id),
          denialRisks: state.risks.filter((row) => row.runId === run.id),
        };
      },
    },
    validationResult: {
      create: async ({ data }) => {
        resultSeq += 1;
        const row = { id: resultSeq, ...data, createdAt: new Date() };
        state.results.push(row);
        return { ...row };
      },
    },
    denialRisk: {
      create: async ({ data }) => {
        riskSeq += 1;
        const row = { id: riskSeq, ...data, createdAt: new Date() };
        state.risks.push(row);
        return { ...row };
      },
    },
  };

  return { db, state };
}

describe('Phase 3 validation snapshot & freshness', () => {
  test('canonical snapshot hash is deterministic across ordering and Date/string input forms', () => {
    const encounter = baseEncounter();
    const rules = [
      {
        id: 1,
        payerId: 1,
        planId: null,
        ruleType: 'NON_PRODUCTION_SYNTHETIC_POLICY',
        ruleJson: { synthetic: true, note: 'demo', requiresAuthForPlusPlan: true },
        effectiveDate: new Date('2026-01-01T00:00:00.000Z'),
      },
    ];
    const editRules = [
      {
        id: 1,
        ruleType: 'PAIR',
        codeA: '99213',
        codeB: '99214',
        action: 'WARN',
        effectiveDate: new Date('2026-01-01T00:00:00.000Z'),
        endDate: null,
        modifierCode: null,
      },
    ];

    const first = buildValidationSnapshot({
      encounter,
      suggestions: baseCodes(),
      payerRules: rules,
      claimEditRules: editRules,
    });
    const second = buildValidationSnapshot({
      encounter: {
        ...encounter,
        encounterDate: '2026-06-15',
        payer: { name: 'Demo Health', id: 1 },
        plan: { authRequired: false, name: 'Standard Plan', payerId: 1, id: 2 },
      },
      suggestions: [
        baseCodes()[1],
        {
          ...baseCodes()[0],
        },
      ],
      payerRules: [
        {
          ...rules[0],
          effectiveDate: '2026-01-01',
          ruleJson: {
            requiresAuthForPlusPlan: true,
            note: 'demo',
            synthetic: true,
          },
        },
      ],
      claimEditRules: [
        {
          ...editRules[0],
          effectiveDate: '2026-01-01',
        },
      ],
    });

    expect(first.snapshotHash).toMatch(/^[a-f0-9]{64}$/);
    expect(second.snapshotHash).toBe(first.snapshotHash);
    expect(first.snapshot.version).toBe(1);
  });

  test('snapshot hash changes when coding, payer/plan, encounter date, payer rules, or claim-edit rules change', () => {
    const baseInput = {
      encounter: baseEncounter(),
      suggestions: baseCodes(),
      payerRules: [
        {
          id: 1,
          payerId: 1,
          planId: null,
          ruleType: 'PRIOR_AUTH',
          ruleJson: { required: false },
          effectiveDate: new Date('2026-01-01T00:00:00.000Z'),
        },
      ],
      claimEditRules: [
        {
          id: 1,
          ruleType: 'PAIR',
          codeA: 'SYN-CPT-001',
          codeB: 'SYN-CPT-002',
          action: 'WARN',
          effectiveDate: null,
          endDate: null,
          modifierCode: null,
        },
      ],
    };
    const baseline = buildValidationSnapshot(baseInput).snapshotHash;

    const codeChanged = baseCodes();
    codeChanged[1].units = 3;
    const modifierChanged = baseCodes();
    modifierChanged[1].modifiers[0].modifierCode = 'SM9';
    const statusChanged = baseCodes();
    statusChanged[0].reviewStatus = 'SUGGESTED';

    const variants = [
      { ...baseInput, suggestions: codeChanged },
      { ...baseInput, suggestions: modifierChanged },
      { ...baseInput, suggestions: statusChanged },
      { ...baseInput, encounter: baseEncounter({ payerId: 3, payer: { id: 3, name: 'Other' } }) },
      {
        ...baseInput,
        encounter: baseEncounter({
          plan: { id: 2, payerId: 1, name: 'Standard Plan', authRequired: true },
        }),
      },
      {
        ...baseInput,
        encounter: baseEncounter({
          encounterDate: new Date('2026-06-16T00:00:00.000Z'),
        }),
      },
      { ...baseInput, encounter: baseEncounter({ placeOfService: '02' }) },
      {
        ...baseInput,
        payerRules: [
          { ...baseInput.payerRules[0], ruleJson: { required: true } },
        ],
      },
      {
        ...baseInput,
        claimEditRules: [
          { ...baseInput.claimEditRules[0], action: 'DENY' },
        ],
      },
      {
        ...baseInput,
        claimEditRules: [
          { ...baseInput.claimEditRules[0], modifierCode: '25' },
        ],
      },
    ];

    for (const variant of variants) {
      expect(buildValidationSnapshot(variant).snapshotHash).not.toBe(baseline);
    }
  });

  test('legacy ValidationResult/DenialRisk rows without a run are ignored and require revalidation', async () => {
    const { db, state } = makeDb({
      legacyResults: [
        {
          id: 1,
          encounterId: 11,
          ruleType: 'LEGACY',
          status: 'PASSED',
          message: 'Old row',
          runId: null,
        },
      ],
      legacyRisks: [
        {
          id: 1,
          encounterId: 11,
          riskLevel: 'LOW',
          issue: 'Old risk',
          recommendedAction: 'Ignore',
          runId: null,
        },
      ],
    });

    const freshness = await getValidationFreshness(db, 11);
    expect(freshness.state).toBe('MISSING');
    expect(freshness.run).toBeNull();
    expect(state.runs).toHaveLength(0);
  });

  test('freshness distinguishes STALE, FAILED, HIGH_RISK, INCOMPLETE, WARNING-allowed FRESH', async () => {
    const { db, state } = makeDb();
    const { snapshot, snapshotHash } = buildValidationSnapshot({
      encounter: state.encounter,
      suggestions: state.codes,
    });

    const pushRun = (overrides = {}) => {
      const run = {
        id: state.runs.length + 1,
        encounterId: 11,
        snapshotHash,
        snapshotJson: snapshot,
        overallStatus: 'PASSED',
        modelVersion: MODEL_VERSION,
        createdAt: new Date(Date.UTC(2026, 5, 15, 2, 0, state.runs.length)),
        ...overrides,
      };
      state.runs.push(run);
      return run;
    };

    const addResult = (run, status = 'PASSED') => {
      const row = {
        id: state.results.length + 1,
        encounterId: 11,
        runId: run.id,
        ruleType: 'CLAIM_EDIT',
        status,
        message: 'Check',
      };
      state.results.push(row);
      return row;
    };
    const addRisk = (run, riskLevel = 'LOW') => {
      const row = {
        id: state.risks.length + 1,
        encounterId: 11,
        runId: run.id,
        riskLevel,
        issue: 'Risk',
        recommendedAction: 'Review',
      };
      state.risks.push(row);
      return row;
    };

    const incomplete = pushRun({ overallStatus: 'PASSED' });
    expect((await getValidationFreshness(db, 11)).state).toBe('INCOMPLETE');

    addResult(incomplete, 'PASSED');
    expect((await getValidationFreshness(db, 11)).state).toBe('FRESH');

    const stale = pushRun({ snapshotHash: '0'.repeat(64) });
    addResult(stale, 'PASSED');
    expect((await getValidationFreshness(db, 11)).state).toBe('STALE');

    const failed = pushRun({ overallStatus: 'FAILED' });
    addResult(failed, 'FAILED');
    expect((await getValidationFreshness(db, 11)).state).toBe('FAILED');

    const highRisk = pushRun({ overallStatus: 'PASSED' });
    addResult(highRisk, 'PASSED');
    addRisk(highRisk, 'HIGH');
    expect((await getValidationFreshness(db, 11)).state).toBe('HIGH_RISK');

    const warning = pushRun({ overallStatus: 'WARNING' });
    addResult(warning, 'WARNING');
    addRisk(warning, 'LOW');
    expect((await getValidationFreshness(db, 11)).state).toBe('FRESH');
  });

  test('workflow-managed encounter status transitions do not invalidate the snapshot hash', () => {
    const base = {
      encounter: baseEncounter({ status: 'CODING_IN_PROGRESS' }),
      suggestions: baseCodes(),
    };
    const coding = buildValidationSnapshot(base).snapshotHash;
    const validated = buildValidationSnapshot({
      ...base,
      encounter: baseEncounter({ status: 'VALIDATED' }),
    }).snapshotHash;
    const submitted = buildValidationSnapshot({
      ...base,
      encounter: baseEncounter({ status: 'CLAIM_SUBMITTED' }),
    }).snapshotHash;
    expect(validated).toBe(coding);
    expect(submitted).toBe(coding);
  });

  test('approved coding items exclude rejected/suggested rows and pending modifiers', () => {
    const { snapshot, snapshotHash } = buildValidationSnapshot({
      encounter: baseEncounter(),
      suggestions: [
        ...baseCodes(),
        {
          id: 3,
          codeType: 'CPT',
          cptCode: 'SYN-CPT-009',
          units: 1,
          reviewStatus: 'SUGGESTED',
          modifiers: [],
        },
        {
          id: 4,
          codeType: 'CPT',
          cptCode: 'SYN-CPT-010',
          units: 1,
          reviewStatus: 'REJECTED',
          modifiers: [],
        },
      ],
    });
    const approved = approvedCodingItems(snapshot);
    expect(approved.map((item) => item.code).sort()).toEqual([
      'SYN-CPT-001',
      'SYN-ICD-001',
    ]);
    expect(approved.find((item) => item.code === 'SYN-CPT-001')).toMatchObject({
      units: 2,
      modifiers: ['SM1'],
    });
    expect(snapshotHash).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe('Phase 3 deterministic payer & claim-edit rules', () => {
  test('supported payer rules evaluate deterministically; unsupported/malformed applicable rules fail closed', () => {
    const snapshotWith = (payerRules, plan) => ({
      encounter: { plan },
      payerRules,
      coding: [],
    });
    const rule = (ruleType, ruleJson, extra = {}) => ({
      id: 1,
      payerId: 1,
      planId: null,
      ruleType,
      ruleJson,
      effectiveDate: '2026-01-01',
      ...extra,
    });

    expect(
      evaluatePayerRules(
        snapshotWith(
          [rule('PRIOR_AUTH', { required: true })],
          { name: 'Standard' }
        )
      )[0]
    ).toMatchObject({ ruleType: 'PAYER_RULE', status: 'WARNING' });

    expect(
      evaluatePayerRules(
        snapshotWith(
          [rule('PRIOR_AUTH', { required: false })],
          { name: 'Standard' }
        )
      )[0]
    ).toMatchObject({ status: 'PASSED' });

    expect(
      evaluatePayerRules(
        snapshotWith(
          [rule('PRIOR_AUTH', { requiredForPlanNameContains: ['plus'] })],
          { name: 'Gold Plus Plan' }
        )
      )[0]
    ).toMatchObject({ status: 'WARNING' });

    expect(
      evaluatePayerRules(
        snapshotWith(
          [rule('PRIOR_AUTH', { requiredForPlanNameContains: ['plus'] })],
          { name: 'Standard Plan' }
        )
      )[0]
    ).toMatchObject({ status: 'PASSED' });

    expect(
      evaluatePayerRules(
        snapshotWith(
          [
            rule('NON_PRODUCTION_SYNTHETIC_POLICY', {
              synthetic: true,
              note: 'fixture',
              requiresAuthForPlusPlan: true,
            }),
          ],
          { name: 'Plus Plan' }
        )
      )[0]
    ).toMatchObject({ status: 'WARNING' });

    const unsupported = evaluatePayerRules(
      snapshotWith([rule('POLICY', { note: 'unknown' })], { name: 'Standard' })
    )[0];
    expect(unsupported.status).toBe('FAILED');
    expect(unsupported.message).toMatch(/unsupported rule type/i);

    const malformed = evaluatePayerRules(
      snapshotWith([rule('PRIOR_AUTH', { required: 'yes' })], { name: 'Standard' })
    )[0];
    expect(malformed.status).toBe('FAILED');

    const extraKey = evaluatePayerRules(
      snapshotWith(
        [rule('PRIOR_AUTH', { required: true, unknownField: 1 })],
        { name: 'Standard' }
      )
    )[0];
    expect(extraKey.status).toBe('FAILED');

    const missingDate = evaluatePayerRules(
      snapshotWith(
        [rule('PRIOR_AUTH', { required: false }, { effectiveDate: null })],
        { name: 'Standard' }
      )
    )[0];
    expect(missingDate.status).toBe('FAILED');

    const invalidSynthetic = evaluatePayerRules(
      snapshotWith(
        [rule('NON_PRODUCTION_SYNTHETIC_POLICY', { synthetic: false, requiresAuthForPlusPlan: true })],
        { name: 'Plus Plan' }
      )
    )[0];
    expect(invalidSynthetic.status).toBe('FAILED');

    const planAuth = evaluatePayerRules(
      snapshotWith([], { name: 'Standard', authRequired: true })
    );
    expect(planAuth).toEqual([
      expect.objectContaining({ ruleType: 'AUTH_CHECK', status: 'WARNING' }),
    ]);
  });

  test('claim-edit rules distinguish WARNING/FAILED actions, dates, pairs, and required modifiers', () => {
    const evaluate = (rules, suggestions = baseCodes(), encounterDate = '2026-06-15') =>
      evaluateClaimEditRules(
        buildValidationSnapshot({
          encounter: baseEncounter({
            encounterDate: new Date(`${encounterDate}T00:00:00.000Z`),
          }),
          suggestions,
          claimEditRules: rules,
        }).snapshot
      );

    const rule = (overrides = {}) => ({
      id: 1,
      ruleType: 'PAIR',
      codeA: 'SYN-CPT-001',
      codeB: 'SYN-CPT-002',
      action: 'DENY',
      effectiveDate: null,
      endDate: null,
      modifierCode: null,
      ...overrides,
    });
    const pairCodes = [
      ...baseCodes(),
      {
        id: 3,
        codeType: 'CPT',
        cptCode: 'SYN-CPT-002',
        units: 1,
        reviewStatus: 'ACCEPTED',
        modifiers: [],
      },
    ];

    expect(evaluate([rule({ action: 'WARN' })], pairCodes)[0].status).toBe('WARNING');
    expect(evaluate([rule({ action: 'FLAG' })], pairCodes)[0].status).toBe('WARNING');
    expect(evaluate([rule({ action: 'DENY' })], pairCodes)[0].status).toBe('FAILED');
    expect(evaluate([rule({ action: 'ERROR' })], pairCodes)[0].status).toBe('FAILED');
    expect(evaluate([rule({ action: 'MAGIC' })], pairCodes)[0].status).toBe('FAILED');

    // Pair requires both codes.
    expect(evaluate([rule({ action: 'DENY' })])).toEqual([]);

    // Date windows: outside window is inactive; inverted window fails closed when applicable.
    expect(
      evaluate([rule({ action: 'DENY', effectiveDate: '2026-07-01' })], pairCodes)
    ).toEqual([]);
    expect(
      evaluate([rule({ action: 'DENY', endDate: '2026-05-01' })], pairCodes)
    ).toEqual([]);
    expect(
      evaluate(
        [rule({ action: 'DENY', effectiveDate: '2026-06-01', endDate: '2026-06-30' })],
        pairCodes
      )[0].status
    ).toBe('FAILED');
    expect(
      evaluate(
        [rule({ action: 'DENY', effectiveDate: '2026-07-01', endDate: '2026-06-01' })],
        pairCodes,
        '2026-06-15'
      ).length
    ).toBe(0);
    expect(
      evaluate(
        [rule({ action: 'DENY', effectiveDate: '2026-07-01', endDate: '2026-06-01' })],
        pairCodes,
        '2026-08-01'
      )[0].status
    ).toBe('FAILED');

    // Same-code pair requires more than one total unit.
    const singleUnit = baseCodes().map((item) => ({ ...item, units: 1 }));
    expect(
      evaluate([rule({ codeB: 'SYN-CPT-001', action: 'DENY' })], singleUnit)
    ).toEqual([]);
    expect(
      evaluate([rule({ codeB: 'SYN-CPT-001', action: 'DENY' })], baseCodes())
    [0].status
    ).toBe('FAILED');

    // REQUIRE_MODIFIER is scoped to approved modifiers on codeA.
    const modifierRule = (modifierCode) =>
      rule({
        codeB: '',
        action: 'REQUIRE_MODIFIER',
        modifierCode,
      });
    expect(evaluate([modifierRule('SM1')])[0].status).toBe('PASSED');
    expect(evaluate([modifierRule('SM2')])[0].status).toBe('FAILED');
    expect(evaluate([modifierRule(null)])[0].status).toBe('PASSED');

    const withoutModifier = baseCodes().map((item) =>
      item.codeType === 'CPT'
        ? { ...item, modifiers: [{ modifierCode: 'SM1', reviewStatus: 'SUGGESTED' }] }
        : item
    );
    expect(evaluate([modifierRule(null)], withoutModifier)[0].status).toBe('FAILED');

    // ICD-10 codes never participate as procedure pair codes.
    expect(
      evaluate(
        [
          rule({
            codeA: 'SYN-ICD-001',
            codeB: '',
            action: 'DENY',
          }),
        ]
      )
    ).toEqual([]);
  });

  test('overall status combines FAILED over WARNING over PASSED', () => {
    expect(combineOverallStatus([])).toBe('PASSED');
    expect(combineOverallStatus([{ status: 'PASSED' }, { status: 'WARNING' }])).toBe('WARNING');
    expect(
      combineOverallStatus([{ status: 'WARNING' }, { status: 'FAILED' }])
    ).toBe('FAILED');
  });
});

describe('Phase 3 deterministic denial risk & validation service', () => {
  test('denial risk is deterministic, independent of ML output, and persisted with runId', async () => {
    const denyRule = {
      id: 1,
      ruleType: 'BUNDLING',
      codeA: 'SYN-CPT-001',
      codeB: '',
      action: 'DENY',
      effectiveDate: null,
      endDate: null,
      modifierCode: null,
    };
    const { db, state } = makeDb({ claimEditRules: [denyRule] });

    const first = await validationService.validateClaim(11, { cpt_codes: ['A'] }, db);
    expect(first.overallStatus).toBe('FAILED');
    expect(first.runId).toBe(1);
    expect(first.results[0]).toMatchObject({
      runId: 1,
      status: 'FAILED',
      modelVersion: MODEL_VERSION,
    });
    expect(state.runs[0].snapshotHash).toBe(first.snapshotHash);
    expect(state.results[0].codingSnapshotHash).toBe(first.snapshotHash);

    const riskA = await validationService.analyzeDenialRisk(
      11,
      first.overallStatus,
      { cpt_codes: ['A'] },
      db,
      {
        runId: first.runId,
        snapshot: first.snapshot,
        validationResults: first.results,
        estimate: { warnings: [] },
      }
    );
    const riskB = await validationService.analyzeDenialRisk(
      11,
      first.overallStatus,
      { cpt_codes: ['COMPLETELY DIFFERENT ML OUTPUT'] },
      db,
      {
        runId: first.runId,
        snapshot: first.snapshot,
        validationResults: first.results,
        estimate: { warnings: [] },
      }
    );
    const stripIds = (risks) =>
      risks.map(({ id, runId, ...rest }) => rest);
    expect(stripIds(riskB)).toEqual(stripIds(riskA));
    expect(riskA[0]).toMatchObject({ riskLevel: 'HIGH', runId: 1 });
    expect(state.risks.every((risk) => risk.runId === 1)).toBe(true);
  });

  test('corrected revalidation creates a new fresh run while preserving historical failures', async () => {
    const denyRule = {
      id: 1,
      ruleType: 'BUNDLING',
      codeA: 'SYN-CPT-001',
      codeB: '',
      action: 'DENY',
      effectiveDate: null,
      endDate: null,
      modifierCode: null,
    };
    const { db, state } = makeDb({ claimEditRules: [denyRule] });

    const failed = await validationService.validateClaim(11, {}, db);
    expect(failed.overallStatus).toBe('FAILED');
    expect((await getValidationFreshness(db, 11)).state).toBe('FAILED');

    // Correct the ambiguity by rejecting the conflicting suggestion.
    state.codes[1].reviewStatus = 'REJECTED';
    const legacyCountBefore = state.results.length;
    const corrected = await validationService.validateClaim(11, {}, db);
    expect(corrected.runId).toBe(2);
    expect(corrected.overallStatus).toBe('PASSED');
    expect(corrected.snapshotHash).not.toBe(failed.snapshotHash);

    const freshness = await getValidationFreshness(db, 11);
    expect(freshness.state).toBe('FRESH');
    expect(freshness.run.id).toBe(2);
    // History is preserved: old run/results still exist.
    expect(state.runs).toHaveLength(2);
    expect(state.results.length).toBeGreaterThan(legacyCountBefore);
    expect(state.results.some((row) => row.runId === failed.runId && row.status === 'FAILED')).toBe(
      true
    );
  });

  test('denial risk rules cover missing codes, pending review, prior auth, missing rates, and LOW default', () => {
    const cleanSnapshot = buildValidationSnapshot({
      encounter: baseEncounter(),
      suggestions: baseCodes(),
    }).snapshot;
    const cleanResults = [{ ruleType: 'CLAIM_EDIT', status: 'PASSED', message: 'ok' }];

    expect(
      evaluateDenialRisks({
        snapshot: cleanSnapshot,
        validationResults: cleanResults,
        overallStatus: 'PASSED',
        estimate: { warnings: [] },
      })
    ).toEqual([
      expect.objectContaining({
        riskLevel: 'LOW',
        issue: 'No deterministic denial risk factors identified',
      }),
    ]);

    const risks = evaluateDenialRisks({
      snapshot: {
        encounter: {
          ...cleanSnapshot.encounter,
          plan: { ...cleanSnapshot.encounter.plan, authRequired: true },
        },
        coding: [
          {
            id: 1,
            codeType: 'CPT',
            code: 'SYN-CPT-001',
            units: 1,
            reviewStatus: 'SUGGESTED',
            modifiers: [],
          },
        ],
      },
      validationResults: [
        { ruleType: 'AUTH_CHECK', status: 'WARNING', message: 'Prior authorization required' },
      ],
      overallStatus: 'WARNING',
      estimate: {
        warnings: [{ code: 'MISSING_RATE', itemCode: 'SYN-CPT-001' }],
      },
    });
    expect(risks.map((risk) => risk.issue)).toEqual(
      expect.arrayContaining([
        'No reviewed diagnosis codes found',
        'Unreviewed coding suggestions remain',
        'Prior authorization may be required',
        'No reimbursement rate found for: SYN-CPT-001',
      ])
    );
    expect(risks.every((risk) => risk.riskLevel === 'MEDIUM')).toBe(true);
  });
});

describe('Phase 3 deterministic reimbursement estimates', () => {
  const rate = (overrides) => ({
    id: 1,
    payerId: 1,
    code: 'SYN-CPT-001',
    placeOfService: '11',
    geoArea: 'GEO-A',
    rate: '10.00',
    effectiveDate: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  });

  test('calculates multi-item, multi-unit, decimal-safe itemized totals and missing-rate warnings', async () => {
    const { db } = makeDb({
      rates: [
        rate({ id: 1, code: 'A', rate: '10.05' }),
        rate({ id: 2, code: 'B', rate: '0.10' }),
      ],
    });
    const result = await reimbursement.calculateReimbursementEstimate(
      {
        payerId: 1,
        planId: 2,
        placeOfService: '11',
        serviceDate: new Date('2026-06-15T00:00:00.000Z'),
        geoArea: 'GEO-A',
        items: [
          { code: 'A', codeType: 'CPT', units: 3 },
          { code: 'B', units: 7 },
          { code: 'C', units: 2 },
        ],
      },
      db
    );

    expect(result.found).toBe(true);
    expect(result.totalAmount).toBe('30.85');
    expect(result.items[0]).toMatchObject({
      code: 'A',
      units: 3,
      matched: true,
      rate: '10.05',
      lineTotal: '30.15',
    });
    expect(result.items[1]).toMatchObject({
      code: 'B',
      units: 7,
      matched: true,
      rate: '0.10',
      lineTotal: '0.70',
    });
    expect(result.items[2]).toMatchObject({
      code: 'C',
      matched: false,
      rate: null,
      lineTotal: null,
    });
    expect(result.missingRates).toEqual(['C']);
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'MISSING_RATE', itemCode: 'C' }),
        expect.objectContaining({ code: 'ESTIMATE_INCOMPLETE' }),
      ])
    );
  });

  test('selects latest effective rate on/before service date and deterministic geography', async () => {
    const { db } = makeDb({
      rates: [
        rate({ id: 1, rate: '100.00', effectiveDate: new Date('2025-01-01T00:00:00.000Z') }),
        rate({ id: 2, rate: '125.50', effectiveDate: new Date('2026-01-01T00:00:00.000Z') }),
        rate({ id: 3, rate: '999.99', effectiveDate: new Date('2027-01-01T00:00:00.000Z') }),
        rate({ id: 4, geoArea: 'GEO-B', rate: '140.00', effectiveDate: new Date('2026-02-01T00:00:00.000Z') }),
      ],
    });

    const old = await reimbursement.calculateReimbursementEstimate(
      {
        payerId: 1,
        placeOfService: '11',
        serviceDate: new Date('2025-06-01T00:00:00.000Z'),
        geoArea: 'GEO-A',
        items: [{ code: 'SYN-CPT-001', units: 1 }],
      },
      db
    );
    expect(old.totalAmount).toBe('100.00');

    const current = await reimbursement.calculateReimbursementEstimate(
      {
        payerId: 1,
        placeOfService: '11',
        serviceDate: new Date('2026-06-01T00:00:00.000Z'),
        geoArea: 'GEO-A',
        items: [{ code: 'SYN-CPT-001', units: 2 }],
      },
      db
    );
    expect(current.totalAmount).toBe('251.00');

    const ambiguous = await reimbursement.calculateReimbursementEstimate(
      {
        payerId: 1,
        placeOfService: '11',
        serviceDate: new Date('2026-06-01T00:00:00.000Z'),
        items: [{ code: 'SYN-CPT-001', units: 1 }],
      },
      db
    );
    expect(ambiguous.found).toBe(false);
    expect(ambiguous.totalAmount).toBe('0.00');
    expect(ambiguous.items[0]).toMatchObject({
      geoArea: null,
      rate: null,
      lineTotal: null,
      matched: false,
    });
    expect(ambiguous.missingRates).toEqual(['SYN-CPT-001']);
    expect(ambiguous.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'AMBIGUOUS_GEOGRAPHY',
          itemCode: 'SYN-CPT-001',
          availableGeoAreas: ['GEO-A', 'GEO-B'],
        }),
        expect.objectContaining({ code: 'ESTIMATE_INCOMPLETE' }),
      ])
    );
  });

  test('filters by payer/place/code/date and validates inputs', async () => {
    const { db } = makeDb({
      rates: [
        rate({ id: 1, payerId: 2, rate: '500.00' }),
        rate({ id: 2, placeOfService: '02', rate: '500.00' }),
        rate({ id: 3, code: 'OTHER', rate: '500.00' }),
      ],
    });
    const result = await reimbursement.calculateReimbursementEstimate(
      {
        payerId: 1,
        placeOfService: '11',
        serviceDate: new Date('2026-06-01T00:00:00.000Z'),
        items: [{ code: 'SYN-CPT-001', units: 1 }],
      },
      db
    );
    expect(result.found).toBe(false);
    expect(result.totalAmount).toBe('0.00');
    expect(result.warnings[0].code).toBe('MISSING_RATE');

    const empty = await reimbursement.calculateReimbursementEstimate(
      {
        payerId: 1,
        placeOfService: '11',
        serviceDate: new Date('2026-06-01T00:00:00.000Z'),
        items: [],
      },
      db
    );
    expect(empty).toMatchObject({ found: false, totalAmount: '0.00' });
    expect(empty.warnings[0].code).toBe('NO_BILLABLE_ITEMS');

    await expect(
      reimbursement.calculateReimbursementEstimate(
        {
          payerId: 1,
          placeOfService: '11',
          serviceDate: new Date('2026-06-01T00:00:00.000Z'),
          items: [{ code: 'A', units: 0 }],
        },
        db
      )
    ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_REIMBURSEMENT_ITEM' });

    await expect(
      reimbursement.calculateReimbursementEstimate(
        {
          payerId: 1,
          placeOfService: '',
          serviceDate: new Date('2026-06-01T00:00:00.000Z'),
          items: [{ code: 'A' }],
        },
        db
      )
    ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_REIMBURSEMENT_QUERY' });

    const wrapper = await reimbursement.getReimbursementEstimate(
      1,
      'SYN-CPT-001',
      '11',
      db,
      { serviceDate: new Date('2026-06-01T00:00:00.000Z') }
    );
    expect(wrapper.found).toBe(false);
    expect(wrapper.amount).toBe('0.00');
    expect(wrapper.totalAmount).toBe('0.00');
    expect(Array.isArray(wrapper.itemized)).toBe(true);
  });
});
