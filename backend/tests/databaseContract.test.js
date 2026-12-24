const { Prisma } = require('@prisma/client');
const { migrations, checksums, contract, assess, assertCompatible } = require('../scripts/database-contract');

// Catalog fixtures exercise stage detection offline. No Prisma client is opened.
function catalog(stage) {
  const expected = contract(stage);
  const defaults = {
    'users.token_version': '0', 'validation_runs.id': "nextval('validation_runs_id_seq'::regclass)",
    'validation_runs.model_version': "'deterministic-v2.0'::text",
  };
  const columns = Object.entries(expected.columns).filter(([, spec]) => spec).map(([name, [type, nullable]]) => ({
    name, type, nullable, value: type === 'timestamp' ? 'CURRENT_TIMESTAMP' : defaults[name] ?? null,
  }));
  const constraints = expected.constraints.map(c => ({
    ...c, valid: true, definition: c.definition.replace(/ON DELETE RESTRICT\s+ON UPDATE CASCADE/, 'ON UPDATE CASCADE ON DELETE RESTRICT'),
  }));
  if (stage >= 3) constraints.push({
    table: 'validation_runs', name: 'validation_runs_pkey', definition: 'PRIMARY KEY (id)', valid: true,
  });
  return {
    identity: { db: 'medcodeai_test' },
    tables: stage ? [...expected.tables, '_prisma_migrations'] : [],
    history: migrations.slice(0, stage).map((migration_name, i) => ({
      migration_name, checksum: checksums[i][i % 2], finished_at: new Date(), applied_steps_count: 1, rolled_back_at: null,
    })),
    columns, constraints, indexes: expected.indexes.map(index => ({ ...index, valid: true })),
  };
}

test.each([
  [0, 'EMPTY', 0, 0], [1, 'INITIAL', 26, 27], [2, 'PRE_FRESHNESS', 26, 27],
  [3, 'PRE_ML', 27, 28], [4, 'CURRENT', 27, 28],
])('distinguishes migration stage %i and refuses premature integration', (stage, state, app, total) => {
  const report = assess(catalog(stage));
  expect(report).toMatchObject({
    state, applicationTables: app, totalTables: total, problems: [], pending: migrations.slice(stage),
  });
  expect(() => assertCompatible(report, false)).not.toThrow();
  if (stage < 4) expect(() => assertCompatible(report)).toThrow();
  else expect(() => assertCompatible(report)).not.toThrow();
});

test('current migration inventory matches Prisma models and adds the expected relationships and indexes', () => {
  const latest = contract(4);
  expect(latest.columns['validation_runs.ml_evidence']).toEqual(['jsonb', true]);
  expect(latest.tables.sort()).toEqual(Prisma.dmmf.datamodel.models.map(m => m.dbName).sort());
  expect(assess(catalog(3)).customConstraints).toHaveLength(5);
  expect(latest.constraints.filter(c => c.definition.startsWith('FOREIGN KEY'))).toHaveLength(34);
  expect(latest.indexes.slice(contract(2).indexes.length).map(i => i.name)).toEqual([
    'validation_runs_encounter_id_idx', 'validation_runs_encounter_id_snapshot_hash_idx',
    'validation_runs_created_at_idx', 'validation_results_run_id_idx', 'denial_risks_run_id_idx',
  ]);
  for (const [model, field, target] of [
    ['ValidationResult', 'run', 'ValidationRun'], ['DenialRisk', 'run', 'ValidationRun'],
    ['ValidationRun', 'encounter', 'Encounter'],
  ]) {
    const { fields } = Prisma.dmmf.datamodel.models.find(m => m.name === model);
    expect(fields.find(f => f.name === field)).toMatchObject({
      type: target, relationOnDelete: 'Restrict', isRequired: field === 'encounter',
    });
  }
});

test.each([
  ['wrong checksum', c => { c.history[0].checksum = 'invalid'; }],
  ['unfinished migration', c => { c.history[1].finished_at = null; }],
  ['rollback', c => { c.history[2].rolled_back_at = new Date(); }],
  ['reordered ledger', c => c.history.reverse()],
  ['wrong table with same count', c => { c.tables[0] = 'other'; }],
  ['invalid token default', c => { c.columns.find(r => r.name === 'users.token_version').value = '1'; }],
  ['required audit user', c => { c.columns.find(r => r.name === 'audit_logs.user_id').nullable = false; }],
  ['required legacy run', c => { c.columns.find(r => r.name === 'denial_risks.run_id').nullable = false; }],
  ['missing modifier', c => { c.columns = c.columns.filter(r => r.name !== 'claim_edit_rules.modifier_code'); }],
  ['missing ML evidence', c => { c.columns = c.columns.filter(r => r.name !== 'validation_runs.ml_evidence'); }],
  ['swapped index columns', c => { c.indexes.find(r => r.name.includes('snapshot_hash')).keys = 'snapshot_hash, encounter_id'; }],
  ['unvalidated check', c => { c.constraints.find(r => r.name === 'users_approved_requires_role').valid = false; }],
  ['wrong FK action', c => {
    const fk = c.constraints.find(r => r.name === 'validation_results_run_id_fkey');
    fk.definition = fk.definition.replace('RESTRICT', 'CASCADE');
  }],
])('blocks drift: %s', (_name, corrupt) => {
  const fixture = catalog(4);
  corrupt(fixture);
  const report = assess(fixture);
  expect(report.state).toBe('DRIFT');
  expect(() => assertCompatible(report, false)).toThrow();
});

test('partial phase 3 schema without ledger entry fails closed', () => {
  const fixture = catalog(2);
  fixture.columns.push({ name: 'validation_results.run_id', type: 'int4', nullable: true, value: null });
  expect(assess(fixture).problems).toContain('validation_results.run_id');
});
