jest.mock('../src/config/prisma', () => ({
  prisma: {
    icd10Code: { findMany: jest.fn(), findUnique: jest.fn() },
    cptCode: { findMany: jest.fn(), findUnique: jest.fn() },
    hcpcsCode: { findMany: jest.fn(), findUnique: jest.fn() },
    modifier: { findUnique: jest.fn() },
    $transaction: jest.fn(),
  },
  disconnectPrisma: jest.fn(),
}));

const { prisma } = require('../src/config/prisma');
const { BloomFilter, theoreticalFalsePositiveRate } = require('../src/services/bloom-filter');
const codeMembership = require('../src/services/code-membership');
const payersService = require('../src/modules/payers/payers.service');

beforeEach(() => {
  jest.clearAllMocks();
  codeMembership.resetLocalStateForTests();
});

afterAll(() => {
  codeMembership.resetLocalStateForTests();
});

describe('BloomFilter bit array and hashing', () => {
  test('allocates a real bit array sized from capacity and false-positive rate', () => {
    const filter = new BloomFilter({ capacity: 2000, falsePositiveRate: 0.01 });
    // m = -n ln(p) / (ln 2)^2, k = (m/n) ln 2
    expect(filter.bitCount).toBe(Math.ceil((-2000 * Math.log(0.01)) / Math.LN2 ** 2));
    expect(filter.hashCount).toBe(Math.round((filter.bitCount / 2000) * Math.LN2));
    expect(filter.hashCount).toBeGreaterThan(1);
    expect(filter.bits.length).toBe(Math.ceil(filter.bitCount / 8));
    expect(filter.setBitCount()).toBe(0);
    expect(filter.estimatedFalsePositiveRate()).toBe(0);
  });

  test('derives multiple hash positions per value and sets their bits', () => {
    const filter = new BloomFilter({ capacity: 100, falsePositiveRate: 0.01 });
    const positions = filter.indexes('J06.9');
    expect(positions).toHaveLength(filter.hashCount);
    expect(positions.every((p) => Number.isInteger(p) && p >= 0 && p < filter.bitCount)).toBe(true);
    expect(filter.add('J06.9')).toBe(true);
    expect(filter.inserted).toBe(1);
    expect(filter.setBitCount()).toBeGreaterThan(0);
    expect(filter.setBitCount()).toBeLessThanOrEqual(filter.hashCount);
    expect(filter.has('J06.9')).toBe(true);
    expect(filter.has('J06.8')).toBe(false);
  });

  test('duplicate insertion is idempotent and does not add bits', () => {
    const filter = new BloomFilter({ capacity: 100, falsePositiveRate: 0.01 });
    expect(filter.add('99213')).toBe(true);
    const bitsAfterFirst = Buffer.from(filter.bits);
    expect(filter.add('99213')).toBe(false);
    expect(filter.add('99213')).toBe(false);
    expect(filter.inserted).toBe(1);
    expect(filter.bits.equals(bitsAfterFirst)).toBe(true);
  });

  test('has no false negatives for inserted members and supports serialization round-trip', () => {
    const filter = new BloomFilter({ capacity: 500, falsePositiveRate: 0.01 });
    const inserted = Array.from({ length: 500 }, (_, i) => `CODE-${i}`);
    for (const code of inserted) filter.add(code);
    expect(inserted.every((code) => filter.has(code))).toBe(true);

    const restored = BloomFilter.fromJSON(JSON.parse(JSON.stringify(filter.toJSON())));
    expect(restored.bitCount).toBe(filter.bitCount);
    expect(restored.hashCount).toBe(filter.hashCount);
    expect(restored.inserted).toBe(filter.inserted);
    expect(restored.bits.equals(filter.bits)).toBe(true);
    expect(inserted.every((code) => restored.has(code))).toBe(true);
  });

  test('rejects corrupted or mismatched snapshots', () => {
    const filter = new BloomFilter({ capacity: 100, falsePositiveRate: 0.01 });
    filter.add('A01');
    const snapshot = filter.toJSON();
    expect(() => BloomFilter.fromJSON({ ...snapshot, bitCount: snapshot.bitCount + 1 })).toThrow();
    expect(() => BloomFilter.fromJSON({ ...snapshot, bitsBase64: 'AA==' })).toThrow(/truncated/);
    expect(() => BloomFilter.fromJSON(null)).toThrow(/Invalid/);
  });

  test('measured false-positive rate stays close to the configured rate', () => {
    const capacity = 2000;
    const configured = 0.01;
    const filter = new BloomFilter({ capacity, falsePositiveRate: configured });
    for (let i = 0; i < capacity; i += 1) filter.add(`CPT-${i}`);
    const probes = 50000;
    let falsePositives = 0;
    for (let i = 0; i < probes; i += 1) {
      if (filter.has(`PROBE-${i}`)) falsePositives += 1;
    }
    const measured = falsePositives / probes;
    const estimated = filter.estimatedFalsePositiveRate();
    // Theoretical estimate matches the closed-form formula and stays at 1%.
    expect(estimated).toBeCloseTo(theoreticalFalsePositiveRate({ capacity, falsePositiveRate: configured, itemCount: filter.inserted }), 10);
    expect(estimated).toBeLessThanOrEqual(configured + 0.0005);
    // Empirical rate is random; allow a wide statistical margin (3x) while still
    // proving the filter is nowhere near "always true".
    expect(measured).toBeGreaterThan(0);
    expect(measured).toBeLessThan(configured * 3);
    console.log(`Bloom false positives: ${falsePositives}/${probes} (${(measured * 100).toFixed(3)}%)`);
    // No false negatives among real members.
    expect(filter.has('CPT-0')).toBe(true);
    expect(filter.has('CPT-1999')).toBe(true);
  });
});

describe('code membership namespaces and catalog synchronization', () => {
  beforeEach(() => {
    prisma.icd10Code.findMany.mockResolvedValue([{ code: 'A01' }, { code: 'B02' }]);
    prisma.cptCode.findMany.mockResolvedValue([{ code: '99213' }]);
    prisma.hcpcsCode.findMany.mockResolvedValue([{ code: 'G0438' }]);
  });

  test('keeps ICD-10, CPT and HCPCS in separate namespaces', async () => {
    expect(await codeMembership.possiblyHas('icd10', 'a01')).toMatchObject({ decision: 'possibly-present', fresh: true });
    expect(await codeMembership.possiblyHas('icd10', '99213')).toMatchObject({ decision: 'definitely-absent', fresh: true });
    expect(await codeMembership.possiblyHas('cpt', '99213')).toMatchObject({ decision: 'possibly-present', fresh: true });
    expect(await codeMembership.possiblyHas('cpt', 'A01')).toMatchObject({ decision: 'definitely-absent', fresh: true });
    expect(await codeMembership.possiblyHas('hcpcs', 'G0438')).toMatchObject({ decision: 'possibly-present', fresh: true });
    expect(await codeMembership.possiblyHas('hcpcs', '99213')).toMatchObject({ decision: 'definitely-absent', fresh: true });
    expect(await codeMembership.possiblyHas('modifiers', '25')).toMatchObject({ decision: 'unknown', fresh: false });
  });

  test('handles existing, missing, duplicate, new and removed codes', async () => {
    // Existing code and case/whitespace normalization.
    expect((await codeMembership.possiblyHas('icd10', '  a01 ')).decision).toBe('possibly-present');
    // Missing code is definitely absent with a fresh filter.
    expect(await codeMembership.possiblyHas('icd10', 'Z99')).toMatchObject({ decision: 'definitely-absent', fresh: true });

    // Duplicate catalog rows do not inflate the filter.
    prisma.icd10Code.findMany.mockResolvedValueOnce([{ code: 'A01' }, { code: 'A01' }, { code: 'B02' }]);
    const duplicateSnapshot = await codeMembership.refreshKind('icd10');
    expect(duplicateSnapshot.itemCount).toBe(2);
    expect(duplicateSnapshot.filter.inserted).toBe(2);

    // A newly added code is visible after the catalog sync refresh.
    prisma.icd10Code.findMany.mockResolvedValue([{ code: 'A01' }, { code: 'B02' }, { code: 'NEW1' }]);
    await codeMembership.onCatalogChanged('icd10');
    expect((await codeMembership.possiblyHas('icd10', 'NEW1')).decision).toBe('possibly-present');

    // A removed code is no longer reported after the rebuild.
    prisma.icd10Code.findMany.mockResolvedValue([{ code: 'A01' }, { code: 'NEW1' }]);
    await codeMembership.onCatalogChanged('icd10');
    expect((await codeMembership.possiblyHas('icd10', 'B02')).decision).toBe('definitely-absent');
  });

  test('marks a filter stale and rebuilds it on the next lookup', async () => {
    expect((await codeMembership.possiblyHas('icd10', 'LATE')).decision).toBe('definitely-absent');
    prisma.icd10Code.findMany.mockResolvedValue([{ code: 'A01' }, { code: 'B02' }, { code: 'LATE' }]);
    await codeMembership.markStale('icd10');
    expect(await codeMembership.possiblyHas('icd10', 'LATE')).toMatchObject({ decision: 'possibly-present', fresh: true });
  });

  test('returns unknown instead of rejecting when the catalog cannot be loaded', async () => {
    prisma.icd10Code.findMany.mockRejectedValueOnce(new Error('database offline'));
    expect(await codeMembership.possiblyHas('icd10', 'A01')).toEqual({
      decision: 'unknown',
      fresh: false,
      source: 'unavailable',
    });
  });
});

describe('getCode uses the Bloom filter only as an optimization', () => {
  beforeEach(() => {
    prisma.icd10Code.findMany.mockResolvedValue([{ code: 'A01' }, { code: 'B02' }]);
    prisma.icd10Code.findUnique.mockReset();
  });

  test('verifies possibly-present codes against PostgreSQL and returns the row', async () => {
    prisma.icd10Code.findUnique.mockResolvedValue({ code: 'A01', description: 'Synthetic diagnosis' });
    const row = await payersService.getCode('icd10', 'a01');
    expect(row).toEqual({ code: 'A01', description: 'Synthetic diagnosis' });
    expect(prisma.icd10Code.findUnique).toHaveBeenCalledWith({ where: { code: 'A01' } });
  });

  test('uses a key-only lookup for an absent hint', async () => {
    await expect(payersService.getCode('icd10', 'Z99')).rejects.toMatchObject({ statusCode: 404, code: 'CODE_NOT_FOUND' });
    expect(prisma.icd10Code.findUnique).toHaveBeenCalledWith({
      where: { code: 'Z99' }, select: { code: true },
    });
  });

  test('a new code missing from an apparently current snapshot is still returned', async () => {
    await codeMembership.possiblyHas('icd10', 'LATE');
    prisma.icd10Code.findUnique
      .mockResolvedValueOnce({ code: 'LATE' })
      .mockResolvedValueOnce({ code: 'LATE', description: 'New' });
    await expect(payersService.getCode('icd10', 'LATE')).resolves.toEqual({
      code: 'LATE', description: 'New',
    });
  });

  test('a Bloom false positive is still rejected after authoritative PostgreSQL verification', async () => {
    const codes = Array.from({ length: 2000 }, (_, i) => ({ code: `TEST${i}` }));
    prisma.icd10Code.findMany.mockResolvedValue(codes);
    const membership = await codeMembership.possiblyHas('icd10', 'A01');
    const filter = membership.snapshot.filter;
    const set = new Set(codes.map((row) => row.code));
    let falsePositive = null;
    for (let i = 0; i < 200000 && !falsePositive; i += 1) {
      const candidate = `FP${i}`;
      if (filter.has(candidate) && !set.has(candidate)) falsePositive = candidate;
    }
    expect(falsePositive).not.toBeNull();

    prisma.icd10Code.findUnique.mockResolvedValue(null);
    await expect(payersService.getCode('icd10', falsePositive)).rejects.toMatchObject({ statusCode: 404, code: 'CODE_NOT_FOUND' });
    // The filter said "possibly present", so PostgreSQL was consulted and the
    // claim was denied by the database, never authorized by the Bloom filter.
    expect(prisma.icd10Code.findUnique).toHaveBeenCalledWith({ where: { code: falsePositive } });
  });

  test('falls back to PostgreSQL when the filter is unavailable or stale', async () => {
    prisma.icd10Code.findUnique.mockResolvedValue({ code: 'A01', description: 'Synthetic diagnosis' });
    await codeMembership.markStale('icd10');
    // Fresh rebuild is attempted; force a load failure by clearing local state and failing the rebuild.
    codeMembership.resetLocalStateForTests();
    prisma.icd10Code.findMany.mockRejectedValue(new Error('database offline'));
    const row = await payersService.getCode('icd10', 'A01');
    expect(row).toEqual({ code: 'A01', description: 'Synthetic diagnosis' });
    expect(prisma.icd10Code.findUnique).toHaveBeenCalledTimes(1);
  });

  test('does not apply Bloom filtering to modifiers (not a configured namespace)', async () => {
    const { prisma: live } = require('../src/config/prisma');
    live.modifier.findUnique.mockResolvedValue({ code: '25', description: 'Synthetic modifier' });
    const row = await payersService.getCode('modifiers', '25');
    expect(row).toMatchObject({ code: '25' });
    expect(live.modifier.findUnique).toHaveBeenCalledWith({ where: { code: '25' } });
  });
});
