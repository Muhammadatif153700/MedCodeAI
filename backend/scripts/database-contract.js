const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const directory = path.resolve(__dirname, '../prisma/migrations');
const migrations = [
  '20261125000000_init',
  '20261127000000_phase9b_security_hardening',
  '20261223000000_validation_freshness',
  '20261223010000_validation_ml_evidence',
  '20261228000000_medical_record_blobs',
];
const states = ['EMPTY', 'INITIAL', 'PRE_FRESHNESS', 'PRE_ML', 'PRE_BLOB', 'CURRENT'];
const onDisk = fs.readdirSync(directory, { withFileTypes: true })
  .filter(entry => entry.isDirectory() || entry.isSymbolicLink()).map(entry => entry.name).sort();
if (onDisk.join('/') !== migrations.join('/')) throw new Error('Unexpected migration inventory');
const files = migrations.map(name => fs.readFileSync(path.join(directory, name, 'migration.sql'), 'utf8'));
const sha = text => createHash('sha256').update(text).digest('hex');
// Prisma accepts both Git LF and Windows CRLF checkout checksums.
const checksums = files.map(sql => [sha(sql.replace(/\r\n/g, '\n')), sha(sql.replace(/\r?\n/g, '\r\n'))]);
const custom = [
  'coding_suggestions_units_positive', 'coding_suggestions_code_reference_check',
  'rate_references_rate_non_negative', 'encounters_plan_payer_fkey', 'users_approved_requires_role',
];
const normalize = s => s.replace(/"/g, '').replace(/\bpublic\./g, '')
  .replace(/ON DELETE (RESTRICT|CASCADE)\s+ON UPDATE CASCADE/g, 'ON UPDATE CASCADE ON DELETE $1')
  .replace(/\s+/g, '').toLowerCase();
const expression = s => normalize(s.replace(/::(?:"\w+"|numeric)/g, '')).replace(/[()]/g, '');

// Extract the named objects from the checked-in SQL for each historical stage.
// SQL files are read as text only; no migration text is sent to the database.
function contract(stage) {
  const sql = files.slice(0, stage).join('\n');
  const tables = [...sql.matchAll(/CREATE TABLE "(\w+)"/g)].map(m => m[1]);
  const constraints = [...sql.matchAll(/ALTER TABLE "(\w+)"\s+ADD CONSTRAINT "(\w+)"\s+((?:CHECK|FOREIGN KEY)[^;]+);/g)]
    .map(([, table, name, definition]) => ({ table, name, definition }));
  const indexes = [...sql.matchAll(/CREATE (UNIQUE )?INDEX "(\w+)" ON "(\w+)"\(([^)]+)\);/g)]
    .map(([, unique, name, table, keys]) => ({ table, name, unique: !!unique, keys }));
  const columns = {
    'audit_logs.user_id': ['int4', stage >= 2],
    'users.token_version': stage >= 2 ? ['int4', false, /^0$/] : null,
  };
  const timestamp = ['timestamp', false, /^(?:CURRENT_TIMESTAMP|now\(\))$/i];
  const phase3 = {
    'claim_edit_rules.effective_date': ['date', true],
    'claim_edit_rules.end_date': ['date', true],
    'claim_edit_rules.modifier_code': ['text', true],
    'validation_runs.id': ['int4', false, /^nextval\(/],
    'validation_runs.encounter_id': ['int4', false],
    'validation_runs.snapshot_hash': ['text', false],
    'validation_runs.snapshot_json': ['jsonb', false],
    'validation_runs.overall_status': ['ValidationStatus', false],
    'validation_runs.model_version': ['text', false, /^'deterministic-v2\.0'::text$/],
    'validation_runs.created_at': timestamp,
    'validation_results.run_id': ['int4', true],
    'validation_results.coding_snapshot_hash': ['text', true],
    'validation_results.created_at': timestamp,
    'denial_risks.run_id': ['int4', true],
    'denial_risks.created_at': timestamp,
  };
  for (const [key, spec] of Object.entries(phase3)) columns[key] = stage >= 3 ? spec : null;
  columns['validation_runs.ml_evidence'] = stage >= 4 ? ['jsonb', true] : null;
  columns['medical_record_blobs.record_id'] = stage >= 5 ? ['int4', false] : null;
  columns['medical_record_blobs.content'] = stage >= 5 ? ['bytea', false] : null;
  if (stage >= 5) {
    constraints.push({
      table: 'medical_record_blobs', name: 'medical_record_blobs_pkey', definition: 'PRIMARY KEY (record_id)',
    });
    // PostgreSQL creates this backing index implicitly; there is no CREATE INDEX in the SQL.
    indexes.push({ table: 'medical_record_blobs', name: 'medical_record_blobs_pkey', unique: true, keys: 'record_id' });
  }
  return { tables, constraints, indexes, columns };
}

async function readCatalog(db, expectedDb) {
  const [identity] = await db.$queryRaw`SELECT current_database() AS db, current_schema() AS namespace`;
  if (identity.db !== expectedDb || identity.namespace !== 'public') throw new Error('Unexpected database or schema');
  const tables = (await db.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname='public'`)
    .map(row => row.tablename);
  const history = tables.includes('_prisma_migrations') ? await db.$queryRaw`
    SELECT migration_name, checksum, finished_at, rolled_back_at, applied_steps_count
    FROM public."_prisma_migrations" ORDER BY started_at, migration_name` : [];
  const columns = await db.$queryRaw`
    SELECT table_name || '.' || column_name AS name, udt_name AS type,
           is_nullable='YES' AS nullable, column_default AS value
    FROM information_schema.columns WHERE table_schema='public'`;
  const constraints = await db.$queryRaw`
    SELECT t.relname AS "table", c.conname AS name, pg_get_constraintdef(c.oid) AS definition,
           c.convalidated AS valid
    FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
    WHERE t.relnamespace='public'::regnamespace AND c.contype IN ('c','f','p')`;
  const indexes = await db.$queryRaw`
    SELECT t.relname AS "table", x.relname AS name, i.indisunique AS "unique",
      i.indisvalid AND i.indisready AND i.indpred IS NULL AND i.indexprs IS NULL AS valid,
      (SELECT string_agg(pg_get_indexdef(i.indexrelid, k, true), ',' ORDER BY k)
         FROM generate_series(1,i.indnkeyatts::int) k) AS keys
    FROM pg_index i JOIN pg_class x ON x.oid=i.indexrelid JOIN pg_class t ON t.oid=i.indrelid
    WHERE t.relnamespace='public'::regnamespace`;
  return { identity, tables, history, columns, constraints, indexes };
}

function assess({ identity, tables, history, columns, constraints, indexes }) {
  const problems = [];
  const stage = history.length;
  const expected = contract(stage);
  const app = tables.filter(t => t !== '_prisma_migrations');
  const applied = history.map((m, i) => {
    const valid = m.migration_name === migrations[i] && !!m.finished_at && !m.rolled_back_at
      && m.applied_steps_count > 0 && checksums[i]?.includes(String(m.checksum).toLowerCase());
    if (!valid) problems.push(`migration history/checksum at position ${i + 1}`);
    return { name: migrations.includes(m.migration_name) ? m.migration_name : 'UNKNOWN', valid: !!valid };
  });
  if (!stage && tables.length) problems.push('non-empty database without successful history');
  if (stage && !tables.includes('_prisma_migrations')) problems.push('missing migration ledger');
  if (app.length !== expected.tables.length || expected.tables.some(name => !app.includes(name))) {
    problems.push('application table inventory');
  }
  if (stage) {
    for (const [key, spec] of Object.entries(expected.columns)) {
      const actual = columns.find(c => c.name === key);
      if (!spec ? actual : !actual || actual.type !== spec[0] || actual.nullable !== spec[1]
        || (spec[2] ? !spec[2].test(actual.value) : actual.value !== null)) problems.push(key);
    }
    for (const c of expected.constraints) {
      const actual = constraints.find(row => row.table === c.table && row.name === c.name);
      const clean = c.definition.startsWith('CHECK') ? expression : normalize;
      if (!actual?.valid || clean(actual.definition) !== clean(c.definition)) problems.push(c.name);
    }
    for (const index of expected.indexes) {
      const actual = indexes.find(row => row.table === index.table && row.name === index.name);
      if (!actual?.valid || actual.unique !== index.unique || normalize(actual.keys) !== normalize(index.keys)) {
        problems.push(index.name);
      }
    }
    if (stage >= 3 && !constraints.some(c => c.table === 'validation_runs' && c.valid
      && c.name === 'validation_runs_pkey' && normalize(c.definition) === 'primarykey(id)')) {
      problems.push('validation_runs_pkey');
    }
  }
  const state = problems.length ? 'DRIFT' : states[stage];
  return {
    database: identity.db, state, applicationTables: app.length, totalTables: tables.length,
    applied, pending: migrations.filter(name => !applied.some(m => m.name === name && m.valid)),
    customConstraints: custom.filter(name => constraints.some(c => c.name === name && c.valid) && !problems.includes(name)),
    foreignKeys: constraints.filter(c => c.definition.startsWith('FOREIGN KEY')).length,
    publicIndexes: indexes.length, problems,
  };
}

function assertCompatible(report, requireCurrent = true) {
  const allowed = requireCurrent ? ['CURRENT'] : states;
  if (!allowed.includes(report.state)) {
    throw new Error('Database schema verification failed');
  }
}

module.exports = { migrations, checksums, contract, readCatalog, assess, assertCompatible };
