const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { PrismaClient } = require('@prisma/client');
const { target, verify } = require('./phase6c-target');

const libraries = ['icd10Code', 'cptCode', 'hcpcsCode', 'modifier'];
const approved = '8fd92fea7f0790e86f6f67645584873d8f56a081a6723756e7eeb591a8c776d2';

function identifiers(source) {
  const sets = libraries.map(() => new Set());
  for (const line of source.trim().split('\n')) {
    const { expected } = JSON.parse(line);
    for (const [i, family] of ['icd10', 'cpt', 'hcpcs'].entries()) {
      for (const item of expected[family]) {
        sets[i].add(item.code);
        for (const modifier of item.modifiers || []) sets[3].add(modifier);
      }
    }
  }
  const groups = sets.map(s => [...s].sort());
  // Fail closed on any change to the reviewed identifiers, including family changes.
  assert.equal(createHash('sha256').update(JSON.stringify(groups)).digest('hex'), approved);
  return groups;
}

async function load(tx, groups, apply) {
  const [identity] = await tx.$queryRaw`SELECT current_database() AS db, current_schema() AS ns`;
  assert.deepEqual(identity, { db: 'medcodeai_test', ns: 'public' });
  const summary = {};
  for (const [i, name] of libraries.entries()) {
    const library = tx[name];
    const before = await library.findMany();
    const missing = groups[i].filter(code => !before.some(row => row.code === code));
    if (apply) {
      for (const code of missing) {
        await library.upsert({
          where: { code }, update: {},
          create: { code, description: `[SYNTHETIC DEMO] ${name} identifier ${code} (academic fixture)` },
        });
      }
    }
    const after = await library.findMany();
    const byCode = new Map(after.map(row => [row.code, row]));
    assert.equal(after.length, byCode.size);
    assert.equal(after.length, before.length + (apply ? missing.length : 0));
    for (const row of before) assert.deepEqual(byCode.get(row.code), row);
    const remaining = groups[i].filter(code => !byCode.has(code));
    if (apply) assert.equal(remaining.length, 0);
    summary[name] = {
      required: groups[i].length, matchedBefore: groups[i].length - missing.length,
      inserted: after.length - before.length, matchedAfter: groups[i].length - remaining.length,
      remaining, total: after.length,
    };
  }
  return summary;
}

async function main() {
  const apply = process.argv[2] === '--apply';
  if (process.argv.length !== (apply ? 3 : 2)) throw Error('Use --apply or no arguments');
  const env = target();
  const groups = identifiers(fs.readFileSync(path.join(__dirname, '../data/kan5/cases.jsonl'), 'utf8'));
  await verify(env);
  const db = new PrismaClient({ datasourceUrl: env.DIRECT_URL, log: [] });
  try {
    const result = await db.$transaction(tx => load(tx, groups, apply),
      { isolationLevel: 'Serializable', timeout: 60000 });
    console.log(JSON.stringify({ apply, result }));
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) main().catch(err => {
  console.error('Guarded catalog check failed:', err.code || err.name);
  process.exitCode = 1;
});

module.exports = { identifiers };
