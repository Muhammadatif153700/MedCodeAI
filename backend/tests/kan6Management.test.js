process.env.JWT_SECRET =
  process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 32
    ? process.env.JWT_SECRET
    : 'kan6-management-test-jwt-secret-32chars';
process.env.ML_API_URL = 'http://localhost:8000/predict';

const request = require('supertest');

function clone(value) {
  if (value === undefined) return undefined;
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map((item) => clone(item));
  if (value && typeof value === 'object') {
    const copy = {};
    for (const [key, item] of Object.entries(value)) {
      copy[key] = clone(item);
    }
    return copy;
  }
  return value;
}

const db = {
  payers: [],
  plans: [],
  payerRules: [],
  claimEditRules: [],
  icd10Codes: [],
  cptCodes: [],
  hcpcsCodes: [],
  modifiers: [],
  rates: [],
  codingSuggestions: [],
  suggestionModifiers: [],
  encounters: [],
  auditLogs: [],
};
const control = { failAudit: false };

function nextId(rows) {
  return Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1;
}

function matchCondition(rowValue, condition) {
  if (condition === null) return rowValue === null || rowValue === undefined;
  if (condition instanceof Date) {
    return rowValue instanceof Date && rowValue.getTime() === condition.getTime();
  }
  if (condition && typeof condition === 'object' && !Array.isArray(condition)) {
    if (Object.prototype.hasOwnProperty.call(condition, 'not')) {
      return rowValue !== condition.not;
    }
    if (Object.prototype.hasOwnProperty.call(condition, 'lte')) {
      if (rowValue === null || rowValue === undefined) return false;
      return new Date(rowValue).getTime() <= new Date(condition.lte).getTime();
    }
    if (Object.prototype.hasOwnProperty.call(condition, 'gte')) {
      if (rowValue === null || rowValue === undefined) return false;
      return new Date(rowValue).getTime() >= new Date(condition.gte).getTime();
    }
    if (Object.prototype.hasOwnProperty.call(condition, 'in')) {
      return condition.in.includes(rowValue);
    }
    if (Object.prototype.hasOwnProperty.call(condition, 'contains')) {
      return String(rowValue ?? '')
        .toLowerCase()
        .includes(String(condition.contains).toLowerCase());
    }
    return true;
  }
  return rowValue === condition;
}

function matches(row, where) {
  if (!where) return true;
  for (const [key, value] of Object.entries(where)) {
    if (key === 'OR') {
      if (!Array.isArray(value) || !value.some((part) => matches(row, part))) return false;
      continue;
    }
    if (key === 'AND') {
      const parts = Array.isArray(value) ? value : [value];
      if (!parts.every((part) => matches(row, part))) return false;
      continue;
    }
    if (!matchCondition(row[key], value)) return false;
  }
  return true;
}

function sortRows(rows, orderBy) {
  if (!orderBy) return rows;
  const entries = Array.isArray(orderBy) ? orderBy : [orderBy];
  const sorted = [...rows];
  sorted.sort((a, b) => {
    for (const entry of entries) {
      const [field, direction] = Object.entries(entry)[0];
      const av = a[field];
      const bv = b[field];
      if (av === bv) continue;
      const cmp = av > bv ? 1 : -1;
      return direction === 'desc' ? -cmp : cmp;
    }
    return 0;
  });
  return sorted;
}

function makeModel(accessor, definition) {
  const rows = () => db[definition.rows];
  return {
    findMany: jest.fn(async (args = {}) => {
      let result = rows().filter((row) => matches(row, args.where));
      result = sortRows(result, args.orderBy);
      const skip = args.skip || 0;
      const take = args.take === undefined ? result.length : args.take;
      return clone(result.slice(skip, skip + take));
    }),
    count: jest.fn(async (args = {}) =>
      rows().filter((row) => matches(row, args.where)).length
    ),
    findUnique: jest.fn(async (args = {}) => {
      const where = args.where || {};
      const key =
        where[definition.key] !== undefined ? definition.key : Object.keys(where)[0];
      const found = rows().find((row) => row[key] === where[key]);
      return found ? clone(found) : null;
    }),
    findFirst: jest.fn(async (args = {}) => {
      const filtered = sortRows(
        rows().filter((row) => matches(row, args.where)),
        args.orderBy
      );
      return filtered.length ? clone(filtered[0]) : null;
    }),
    create: jest.fn(async (args = {}) => {
      if (accessor === 'auditLog' && control.failAudit) {
        throw new Error('Simulated audit persistence failure');
      }
      const data = clone(args.data || {});
      if (definition.key === 'id') data.id = data.id ?? nextId(rows());
      for (const uniqueFields of definition.unique || []) {
        if (
          rows().some((row) =>
            uniqueFields.every((field) => row[field] === data[field])
          )
        ) {
          throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        }
      }
      rows().push(data);
      return clone(data);
    }),
    update: jest.fn(async (args = {}) => {
      const where = args.where || {};
      const index = rows().findIndex(
        (row) => row[definition.key] === where[definition.key]
      );
      if (index === -1) {
        throw Object.assign(new Error('Record not found'), { code: 'P2025' });
      }
      const next = { ...rows()[index], ...clone(args.data) };
      rows()[index] = next;
      return clone(next);
    }),
    delete: jest.fn(async (args = {}) => {
      const where = args.where || {};
      const index = rows().findIndex(
        (row) => row[definition.key] === where[definition.key]
      );
      if (index === -1) {
        throw Object.assign(new Error('Record not found'), { code: 'P2025' });
      }
      const [removed] = rows().splice(index, 1);
      return clone(removed);
    }),
  };
}

const modelDefinitions = {
  payer: { rows: 'payers', key: 'id', unique: [['name']] },
  insurancePlan: { rows: 'plans', key: 'id', unique: [['payerId', 'name']] },
  payerRule: { rows: 'payerRules', key: 'id' },
  claimEditRule: { rows: 'claimEditRules', key: 'id' },
  icd10Code: { rows: 'icd10Codes', key: 'code', unique: [['code']] },
  cptCode: { rows: 'cptCodes', key: 'code', unique: [['code']] },
  hcpcsCode: { rows: 'hcpcsCodes', key: 'code', unique: [['code']] },
  modifier: { rows: 'modifiers', key: 'code', unique: [['code']] },
  rateReference: { rows: 'rates', key: 'id' },
  codingSuggestion: { rows: 'codingSuggestions', key: 'id' },
  suggestionModifier: { rows: 'suggestionModifiers', key: 'id' },
  encounter: { rows: 'encounters', key: 'id' },
  auditLog: { rows: 'auditLogs', key: 'id' },
};

const mockPrisma = {
  user: { findUnique: jest.fn() },
  $transaction: jest.fn(),
};
for (const [accessor, definition] of Object.entries(modelDefinitions)) {
  mockPrisma[accessor] = makeModel(accessor, definition);
}

jest.mock('../src/config/prisma', () => ({
  prisma: mockPrisma,
  checkDatabaseHealth: jest.fn().mockResolvedValue(true),
  disconnectPrisma: jest.fn().mockResolvedValue(undefined),
}));

const app = require('../src/app');
const { signAccessToken } = require('../src/modules/auth/jwt.util');
const {
  buildValidationSnapshot,
} = require('../src/modules/validation/validation.snapshot');

function tokenFor(role, id = 1) {
  mockPrisma.user.findUnique.mockResolvedValueOnce({
    id,
    name: `Test ${role}`,
    email: `${role.toLowerCase()}@medcodeai.test`,
    isActive: true,
    accountStatus: 'APPROVED',
    tokenVersion: 0,
    roleId: 1,
    role: { id: 1, name: role },
  });
  return signAccessToken({ userId: id, tokenVersion: 0 });
}

function api(method, path, role, body, tokenOverride) {
  const token = tokenOverride || tokenFor(role);
  const req = request(app)[method]('/api/v1' + path).set('Authorization', `Bearer ${token}`);
  return body === undefined ? req : req.send(body);
}

function seedDb() {
  for (const key of Object.keys(db)) db[key] = [];
  control.failAudit = false;
  db.payers.push(
    { id: 1, name: 'Demo Payer', contact: 'alpha@synthetic.local' },
    { id: 2, name: 'Unused Payer', contact: null }
  );
  db.plans.push(
    { id: 1, payerId: 1, name: 'Standard Plan', authRequired: false },
    { id: 2, payerId: 1, name: 'Plus Plan', authRequired: true }
  );
  db.payerRules.push({
    id: 1,
    payerId: 1,
    planId: null,
    ruleType: 'PRIOR_AUTH',
    ruleJson: { required: false },
    effectiveDate: new Date('2026-01-01T00:00:00.000Z'),
  });
  db.claimEditRules.push({
    id: 1,
    ruleType: 'PAIR',
    codeA: 'SYN-CPT-001',
    codeB: 'SYN-CPT-002',
    action: 'WARN',
    effectiveDate: null,
    endDate: null,
    modifierCode: null,
  });
  db.icd10Codes.push({ code: 'SYN-ICD-001', description: 'Synthetic diagnosis' });
  db.cptCodes.push(
    { code: 'SYN-CPT-001', description: 'Synthetic procedure A' },
    { code: 'SYN-CPT-002', description: 'Synthetic procedure B' },
    { code: 'SYN-CPT-003', description: 'Synthetic procedure C' }
  );
  db.hcpcsCodes.push({ code: 'SYN-HCPCS-001', description: 'Synthetic supply' });
  db.modifiers.push(
    { code: 'SM1', description: 'Synthetic modifier 1' },
    { code: 'SM2', description: 'Synthetic modifier 2' }
  );
  db.rates.push(
    {
      id: 1,
      payerId: 1,
      code: 'SYN-CPT-001',
      placeOfService: '11',
      geoArea: 'GEO-A',
      rate: '125.50',
      effectiveDate: new Date('2026-01-01T00:00:00.000Z'),
    },
    {
      id: 2,
      payerId: 1,
      code: 'SYN-CPT-001',
      placeOfService: '11',
      geoArea: 'GEO-B',
      rate: '130.00',
      effectiveDate: new Date('2026-01-01T00:00:00.000Z'),
    }
  );
  db.codingSuggestions.push({
    id: 1,
    icd10Code: 'SYN-ICD-001',
    cptCode: null,
    hcpcsCode: 'SYN-HCPCS-001',
  });
  db.suggestionModifiers.push({ id: 1, modifierCode: 'SM1' });
  db.encounters.push({
    id: 1,
    patientId: 1,
    providerId: 1,
    payerId: 1,
    planId: 1,
    encounterDate: new Date('2026-06-01T00:00:00.000Z'),
    placeOfService: '11',
    status: 'VALIDATED',
    payer: { id: 1, name: 'Demo Payer' },
    plan: { id: 1, payerId: 1, name: 'Standard Plan', authRequired: false },
    patient: { id: 1 },
    provider: { id: 1 },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  seedDb();
  mockPrisma.$transaction.mockImplementation(async (arg) => {
    if (Array.isArray(arg)) return Promise.all(arg);
    const before = clone(db);
    try {
      return await arg(mockPrisma);
    } catch (error) {
      for (const key of Object.keys(db)) db[key] = before[key];
      throw error;
    }
  });
});

const ENCOUNTER_FOR_SNAPSHOT = {
  id: 1,
  patientId: 1,
  providerId: 1,
  payerId: 1,
  planId: 1,
  encounterDate: new Date('2026-06-01T00:00:00.000Z'),
  placeOfService: '11',
  payer: { id: 1, name: 'Demo Payer' },
  plan: { id: 1, payerId: 1, name: 'Standard Plan', authRequired: false },
};
const SUGGESTIONS_FOR_SNAPSHOT = [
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
    units: 1,
    reviewStatus: 'ACCEPTED',
    modifiers: [],
  },
];

function currentSnapshotHash() {
  const payerRules = db.payerRules.filter(
    (rule) =>
      rule.payerId === 1 &&
      (rule.planId === null || rule.planId === undefined || rule.planId === 1) &&
      new Date(rule.effectiveDate).getTime() <=
        ENCOUNTER_FOR_SNAPSHOT.encounterDate.getTime()
  );
  return buildValidationSnapshot({
    encounter: ENCOUNTER_FOR_SNAPSHOT,
    suggestions: SUGGESTIONS_FOR_SNAPSHOT,
    payerRules,
    claimEditRules: db.claimEditRules,
  }).snapshotHash;
}

describe('KAN-6 management APIs (mock Prisma)', () => {
  test('all new management operations require authentication before controllers run', async () => {
    const cases = [
      ['get', '/payers'],
      ['post', '/payers'],
      ['get', '/payers/1'],
      ['patch', '/payers/1'],
      ['delete', '/payers/1'],
      ['get', '/payers/plans'],
      ['post', '/payers/plans'],
      ['get', '/payers/plans/1'],
      ['patch', '/payers/plans/1'],
      ['delete', '/payers/plans/1'],
      ['get', '/payers/rules'],
      ['patch', '/payers/rules/1'],
      ['delete', '/payers/rules/1'],
      ['post', '/payers/claim-edits'],
      ['get', '/payers/claim-edits/1'],
      ['patch', '/payers/claim-edits/1'],
      ['delete', '/payers/claim-edits/1'],
      ['get', '/payers/icd10/SYN-ICD-001'],
      ['patch', '/payers/icd10/SYN-ICD-001'],
      ['delete', '/payers/icd10/SYN-ICD-001'],
      ['get', '/payers/cpt/SYN-CPT-001'],
      ['patch', '/payers/cpt/SYN-CPT-001'],
      ['delete', '/payers/cpt/SYN-CPT-001'],
      ['get', '/payers/hcpcs'],
      ['post', '/payers/hcpcs'],
      ['get', '/payers/hcpcs/SYN-HCPCS-001'],
      ['patch', '/payers/hcpcs/SYN-HCPCS-001'],
      ['delete', '/payers/hcpcs/SYN-HCPCS-001'],
      ['post', '/payers/modifiers'],
      ['get', '/payers/modifiers/SM1'],
      ['patch', '/payers/modifiers/SM1'],
      ['delete', '/payers/modifiers/SM1'],
      ['get', '/payers/rates/1'],
      ['patch', '/payers/rates/1'],
      ['delete', '/payers/rates/1'],
    ];
    for (const [method, path] of cases) {
      const response = await request(app)[method]('/api/v1' + path);
      expect(response.status).toBe(401);
    }
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockPrisma.payer.findMany).not.toHaveBeenCalled();
  });

  test('RBAC separates read roles from ADMIN-only mutations', async () => {
    await api('get', '/payers', 'CODER').expect(200);
    await api('get', '/payers/plans', 'BILLING_SPECIALIST').expect(200);
    await api('get', '/payers/claim-edits', 'CODER').expect(200);
    await api('get', '/payers/icd10', 'CODER').expect(200);
    await api('get', '/payers/hcpcs', 'CODER').expect(200);
    await api('get', '/payers/modifiers', 'CODER').expect(200);

    await api('get', '/payers/rates', 'CODER').expect(403);
    await api('get', '/payers/rules', 'CODER').expect(403);
    await api('get', '/payers/icd10', 'BILLING_SPECIALIST').expect(403);
    await api('get', '/payers', 'REVIEWER').expect(403);
    await api('post', '/payers', 'BILLING_SPECIALIST', { name: 'Denied Payer' }).expect(403);
    await api('post', '/payers/claim-edits', 'CODER', {}).expect(403);
    await api('patch', '/payers/rates/1', 'BILLING_SPECIALIST', { rate: 5 }).expect(403);
    expect(db.payers).toHaveLength(2);
  });

  test('KAN-32 payer CRUD handles search, pagination, duplicates and dependencies', async () => {
    const list = await api('get', '/payers?search=demo&page=1&limit=10', 'ADMIN').expect(200);
    expect(list.body.data).toEqual([
      expect.objectContaining({ id: 1, name: 'Demo Payer' }),
    ]);
    expect(list.body.meta).toEqual({ page: 1, limit: 10, total: 1, totalPages: 1 });

    const invalid = await api('get', '/payers?page=0', 'ADMIN').expect(400);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');

    const created = await api('post', '/payers', 'ADMIN', {
      name: 'New Payer',
      contact: 'new@synthetic.local',
    }).expect(201);
    expect(created.body.data).toMatchObject({ id: 3, name: 'New Payer' });
    expect(db.auditLogs.map((row) => row.action)).toContain('PAYER_CREATED');

    const duplicate = await api('post', '/payers', 'ADMIN', { name: 'Demo Payer' }).expect(409);
    expect(duplicate.body.error.code).toBe('PAYER_NAME_CONFLICT');

    const fetched = await api('get', '/payers/1', 'ADMIN').expect(200);
    expect(fetched.body.data.name).toBe('Demo Payer');
    await api('get', '/payers/999', 'ADMIN').expect(404);

    const updated = await api('patch', '/payers/1', 'ADMIN', {
      contact: 'updated@synthetic.local',
    }).expect(200);
    expect(updated.body.data.contact).toBe('updated@synthetic.local');
    expect(db.auditLogs.map((row) => row.action)).toContain('PAYER_UPDATED');

    const inUse = await api('delete', '/payers/1', 'ADMIN').expect(409);
    expect(inUse.body.error.code).toBe('PAYER_IN_USE');

    const deleted = await api('delete', '/payers/2', 'ADMIN').expect(200);
    expect(deleted.body.data).toEqual({ deleted: true, id: 2 });
    expect(db.payers.find((payer) => payer.id === 2)).toBeUndefined();
    expect(db.auditLogs.map((row) => row.action)).toContain('PAYER_DELETED');
  });

  test('KAN-33 insurance plan CRUD enforces payer ownership, uniqueness and dependencies', async () => {
    const invalid = await api('post', '/payers/plans', 'ADMIN', {
      payerId: 0,
      name: 'Bad Plan',
    }).expect(400);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');

    const missingPayer = await api('post', '/payers/plans', 'ADMIN', {
      payerId: 999,
      name: 'Orphan Plan',
    }).expect(404);
    expect(missingPayer.body.error.code).toBe('PAYER_NOT_FOUND');

    const created = await api('post', '/payers/plans', 'ADMIN', {
      payerId: 2,
      name: 'New Plan',
      authRequired: true,
    }).expect(201);
    expect(created.body.data).toMatchObject({
      id: 3,
      payerId: 2,
      name: 'New Plan',
      authRequired: true,
    });

    const duplicate = await api('post', '/payers/plans', 'ADMIN', {
      payerId: 2,
      name: 'New Plan',
    }).expect(409);
    expect(duplicate.body.error.code).toBe('PLAN_NAME_CONFLICT');

    const list = await api('get', '/payers/plans?payerId=1&limit=1&page=2', 'CODER').expect(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.meta).toMatchObject({ page: 2, limit: 1, total: 2, totalPages: 2 });

    const detail = await api('get', '/payers/plans/1', 'CODER').expect(200);
    expect(detail.body.data.name).toBe('Standard Plan');

    const updated = await api('patch', '/payers/plans/1', 'ADMIN', {
      authRequired: true,
    }).expect(200);
    expect(updated.body.data.authRequired).toBe(true);
    expect(db.auditLogs.map((row) => row.action)).toContain('INSURANCE_PLAN_UPDATED');

    const duplicateUpdate = await api('patch', '/payers/plans/1', 'ADMIN', {
      name: 'Plus Plan',
    }).expect(409);
    expect(duplicateUpdate.body.error.code).toBe('PLAN_NAME_CONFLICT');

    db.encounters[0].planId = 1;
    const inUse = await api('delete', '/payers/plans/1', 'ADMIN').expect(409);
    expect(inUse.body.error.code).toBe('PLAN_IN_USE');

    const deleted = await api('delete', '/payers/plans/3', 'ADMIN').expect(200);
    expect(deleted.body.data).toEqual({ deleted: true, id: 3 });
    expect(db.auditLogs.map((row) => row.action)).toContain('INSURANCE_PLAN_DELETED');
  });

  test('KAN-34 payer rules validate supported structures, references, CRUD and invalidate validation evidence', async () => {
    const beforeHash = currentSnapshotHash();

    const unsupported = await api('post', '/payers/rules', 'ADMIN', {
      payerId: 1,
      ruleType: 'UNSUPPORTED_RULE',
      ruleJson: { required: true },
      effectiveDate: '2026-01-01',
    }).expect(400);
    expect(unsupported.body.error.code).toBe('INVALID_PAYER_RULE');

    const extraKey = await api('post', '/payers/rules', 'ADMIN', {
      payerId: 1,
      ruleType: 'PRIOR_AUTH',
      ruleJson: { required: true, extra: true },
      effectiveDate: '2026-01-01',
    }).expect(400);
    expect(extraKey.body.error.code).toBe('INVALID_PAYER_RULE');

    const missingPayer = await api('post', '/payers/rules', 'ADMIN', {
      payerId: 999,
      ruleType: 'PRIOR_AUTH',
      ruleJson: { required: true },
      effectiveDate: '2026-01-01',
    }).expect(404);
    expect(missingPayer.body.error.code).toBe('PAYER_NOT_FOUND');

    const mismatch = await api('post', '/payers/rules', 'ADMIN', {
      payerId: 2,
      planId: 1,
      ruleType: 'PRIOR_AUTH',
      ruleJson: { required: true },
      effectiveDate: '2026-01-01',
    }).expect(400);
    expect(mismatch.body.error.code).toBe('PAYER_PLAN_MISMATCH');

    const future = await api('post', '/payers/rules', 'ADMIN', {
      payerId: 1,
      planId: 1,
      ruleType: 'NON_PRODUCTION_SYNTHETIC_POLICY',
      ruleJson: { synthetic: true, requiresAuthForPlusPlan: true },
      effectiveDate: '2027-01-01',
    }).expect(201);
    expect(currentSnapshotHash()).toBe(beforeHash);

    const created = await api('post', '/payers/rules', 'ADMIN', {
      payerId: 1,
      planId: 1,
      ruleType: 'PRIOR_AUTH',
      ruleJson: { requiredForPlanNameContains: ['Plus'] },
      effectiveDate: '2026-01-01',
    }).expect(201);
    expect(created.body.data).toMatchObject({ id: 3, payerId: 1, planId: 1 });
    expect(db.auditLogs.map((row) => row.action)).toContain('PAYER_RULE_CREATED');
    const withNewRule = currentSnapshotHash();
    expect(withNewRule).not.toBe(beforeHash);

    const legacyScoped = await api('get', '/payers/rules/1', 'BILLING_SPECIALIST').expect(200);
    expect(Array.isArray(legacyScoped.body.data)).toBe(true);
    expect(legacyScoped.body.data).toHaveLength(3);

    const paginated = await api('get', '/payers/rules?payerId=1&ruleType=PRIOR_AUTH&page=1&limit=1', 'ADMIN').expect(200);
    expect(paginated.body.data).toHaveLength(1);
    expect(paginated.body.meta).toMatchObject({ page: 1, limit: 1, total: 2, totalPages: 2 });

    const invalidUpdate = await api('patch', `/payers/rules/${created.body.data.id}`, 'ADMIN', {
      ruleType: 'NON_PRODUCTION_SYNTHETIC_POLICY',
      ruleJson: { synthetic: false },
    }).expect(400);
    expect(invalidUpdate.body.error.code).toBe('INVALID_PAYER_RULE');

    const updated = await api('patch', `/payers/rules/${created.body.data.id}`, 'ADMIN', {
      ruleJson: { required: true },
    }).expect(200);
    expect(updated.body.data.ruleJson).toEqual({ required: true });
    expect(db.auditLogs.map((row) => row.action)).toContain('PAYER_RULE_UPDATED');
    expect(currentSnapshotHash()).not.toBe(withNewRule);

    const afterUpdate = currentSnapshotHash();
    const deleted = await api('delete', `/payers/rules/${created.body.data.id}`, 'ADMIN').expect(200);
    expect(deleted.body.data.deleted).toBe(true);
    expect(db.auditLogs.map((row) => row.action)).toContain('PAYER_RULE_DELETED');
    expect(currentSnapshotHash()).not.toBe(afterUpdate);

    await api('patch', '/payers/rules/999', 'ADMIN', { ruleType: 'PRIOR_AUTH' }).expect(404);
    const futureDeleted = await api('delete', `/payers/rules/${future.body.data.id}`, 'ADMIN').expect(200);
    expect(futureDeleted.body.data).toEqual({ deleted: true, id: 2 });
    expect(updated.body.data.id).toBe(3);
    await api('delete', '/payers/rules/3', 'ADMIN').expect(404);
  });

  test('KAN-35 claim edit rules validate code/modifier/action/date structures, CRUD and invalidate evidence', async () => {
    const beforeHash = currentSnapshotHash();

    const invalidAction = await api('post', '/payers/claim-edits', 'ADMIN', {
      ruleType: 'PAIR',
      codeA: 'SYN-CPT-001',
      codeB: 'SYN-CPT-002',
      action: 'MAGIC',
    }).expect(400);
    expect(invalidAction.body.error.code).toBe('INVALID_CLAIM_EDIT_RULE');

    const invalidCode = await api('post', '/payers/claim-edits', 'ADMIN', {
      ruleType: 'PAIR',
      codeA: 'MISSING-CODE',
      codeB: 'SYN-CPT-002',
      action: 'WARN',
    }).expect(400);
    expect(invalidCode.body.error.code).toBe('INVALID_CODE_REFERENCE');

    const invalidModifier = await api('post', '/payers/claim-edits', 'ADMIN', {
      ruleType: 'PAIR',
      codeA: 'SYN-CPT-001',
      action: 'REQUIRE_MODIFIER',
      modifierCode: 'NOPE',
    }).expect(400);
    expect(invalidModifier.body.error.code).toBe('INVALID_MODIFIER_REFERENCE');

    const disallowedModifier = await api('post', '/payers/claim-edits', 'ADMIN', {
      ruleType: 'PAIR',
      codeA: 'SYN-CPT-001',
      codeB: 'SYN-CPT-002',
      action: 'DENY',
      modifierCode: 'SM1',
    }).expect(400);
    expect(disallowedModifier.body.error.code).toBe('INVALID_CLAIM_EDIT_RULE');

    const invalidDates = await api('post', '/payers/claim-edits', 'ADMIN', {
      ruleType: 'PAIR',
      codeA: 'SYN-CPT-001',
      codeB: 'SYN-CPT-002',
      action: 'DENY',
      effectiveDate: '2026-07-01',
      endDate: '2026-06-01',
    }).expect(400);
    expect(invalidDates.body.error.code).toBe('INVALID_DATE_WINDOW');

    const created = await api('post', '/payers/claim-edits', 'ADMIN', {
      ruleType: 'NON_PRODUCTION_MODIFIER_CHECK',
      codeA: 'syn-cpt-001',
      codeB: 'syn-hcpcs-001',
      action: 'require_modifier',
      modifierCode: 'sm1',
      effectiveDate: '2026-01-01',
      endDate: '2026-12-31',
    }).expect(201);
    expect(created.body.data).toMatchObject({
      id: 2,
      codeA: 'SYN-CPT-001',
      codeB: 'SYN-HCPCS-001',
      action: 'REQUIRE_MODIFIER',
      modifierCode: 'SM1',
    });
    expect(created.body.data.effectiveDate).toBe('2026-01-01T00:00:00.000Z');
    expect(db.auditLogs.map((row) => row.action)).toContain('CLAIM_EDIT_RULE_CREATED');
    const afterCreate = currentSnapshotHash();
    expect(afterCreate).not.toBe(beforeHash);

    const duplicate = await api('post', '/payers/claim-edits', 'ADMIN', {
      ruleType: 'NON_PRODUCTION_MODIFIER_CHECK',
      codeA: 'SYN-CPT-001',
      codeB: 'SYN-HCPCS-001',
      action: 'REQUIRE_MODIFIER',
      modifierCode: 'SM1',
      effectiveDate: '2026-01-01',
      endDate: '2026-12-31',
    }).expect(409);
    expect(duplicate.body.error.code).toBe('CLAIM_EDIT_RULE_CONFLICT');

    const legacyList = await api('get', '/payers/claim-edits', 'CODER').expect(200);
    expect(Array.isArray(legacyList.body.data)).toBe(true);
    expect(legacyList.body.data).toHaveLength(2);

    const filtered = await api('get', '/payers/claim-edits?action=REQUIRE_MODIFIER&page=1&limit=10', 'BILLING_SPECIALIST').expect(200);
    expect(filtered.body.data).toHaveLength(1);
    expect(filtered.body.meta).toMatchObject({ total: 1, page: 1, limit: 10 });

    await api('get', '/payers/claim-edits/2', 'ADMIN').expect(200);
    const updated = await api('patch', '/payers/claim-edits/2', 'ADMIN', {
      action: 'DENY',
      modifierCode: null,
    }).expect(200);
    expect(updated.body.data).toMatchObject({ action: 'DENY', modifierCode: null });
    expect(db.auditLogs.map((row) => row.action)).toContain('CLAIM_EDIT_RULE_UPDATED');
    expect(currentSnapshotHash()).not.toBe(afterCreate);

    const deleted = await api('delete', '/payers/claim-edits/2', 'ADMIN').expect(200);
    expect(deleted.body.data).toEqual({ deleted: true, id: 2 });
    expect(db.auditLogs.map((row) => row.action)).toContain('CLAIM_EDIT_RULE_DELETED');

    await api('patch', '/payers/claim-edits/999', 'ADMIN', { action: 'WARN' }).expect(404);
    await api('get', '/payers/claim-edits/999', 'ADMIN').expect(404);
  });

  test('KAN-36/37/38 code library CRUD, search, normalization and reference protection', async () => {
    const icdCreate = await api('post', '/payers/icd10', 'ADMIN', {
      code: ' syn-icd-900 ',
      description: 'Synthetic new diagnosis',
    }).expect(201);
    expect(icdCreate.body.data.code).toBe('SYN-ICD-900');

    const icdDuplicate = await api('post', '/payers/icd10', 'ADMIN', {
      code: 'SYN-ICD-900',
      description: 'Duplicate',
    }).expect(409);
    expect(icdDuplicate.body.error.code).toBe('DUPLICATE_CODE');

    const icdList = await api('get', '/payers/icd10', 'CODER').expect(200);
    expect(Array.isArray(icdList.body.data)).toBe(true);

    const icdSearch = await api('get', '/payers/icd10?search=new&page=1&limit=1', 'CODER').expect(200);
    expect(icdSearch.body.data).toHaveLength(1);
    expect(icdSearch.body.meta).toMatchObject({ total: 1, page: 1, limit: 1 });

    const icdGet = await api('get', '/payers/icd10/syn-icd-900', 'CODER').expect(200);
    expect(icdGet.body.data.code).toBe('SYN-ICD-900');
    const icdUpdate = await api('patch', '/payers/icd10/SYN-ICD-900', 'ADMIN', {
      description: 'Updated description',
    }).expect(200);
    expect(icdUpdate.body.data.description).toBe('Updated description');

    const referencedIcd = await api('delete', '/payers/icd10/SYN-ICD-001', 'ADMIN').expect(409);
    expect(referencedIcd.body.error.code).toBe('CODE_IN_USE');
    const deletedIcd = await api('delete', '/payers/icd10/SYN-ICD-900', 'ADMIN').expect(200);
    expect(deletedIcd.body.data).toEqual({ deleted: true, code: 'SYN-ICD-900' });
    expect(db.auditLogs.filter((row) => row.action === 'CODE_LIBRARY_UPDATED')).toHaveLength(3);
    expect(
      db.auditLogs
        .filter((row) => row.action === 'CODE_LIBRARY_UPDATED')
        .every((row) => row.entity === 'CODE_LIBRARY' && row.entityId === null)
    ).toBe(true);

    const cptCreate = await api('post', '/payers/cpt', 'ADMIN', {
      code: 'syn-cpt-900',
      description: 'Synthetic new procedure',
    }).expect(201);
    expect(cptCreate.body.data.code).toBe('SYN-CPT-900');
    await api('get', '/payers/cpt/SYN-CPT-900', 'CODER').expect(200);
    await api('patch', '/payers/cpt/SYN-CPT-900', 'ADMIN', { description: 'Updated CPT' }).expect(200);
    const referencedCpt = await api('delete', '/payers/cpt/SYN-CPT-001', 'ADMIN').expect(409);
    expect(referencedCpt.body.error.code).toBe('CODE_IN_USE');
    await api('delete', '/payers/cpt/SYN-CPT-900', 'ADMIN').expect(200);

    const hcpcsCreate = await api('post', '/payers/hcpcs', 'ADMIN', {
      code: 'syn-hcpcs-900',
      description: 'Synthetic new supply',
    }).expect(201);
    expect(hcpcsCreate.body.data.code).toBe('SYN-HCPCS-900');
    const hcpcsList = await api('get', '/payers/hcpcs?search=SYN-HCPCS', 'CODER').expect(200);
    expect(hcpcsList.body.meta.total).toBe(2);
    await api('get', '/payers/hcpcs/SYN-HCPCS-900', 'CODER').expect(200);
    await api('patch', '/payers/hcpcs/SYN-HCPCS-900', 'ADMIN', { description: 'Updated HCPCS' }).expect(200);
    await api('delete', '/payers/hcpcs/SYN-HCPCS-001', 'ADMIN').expect(409);
    await api('delete', '/payers/hcpcs/SYN-HCPCS-900', 'ADMIN').expect(200);

    const modCreate = await api('post', '/payers/modifiers', 'ADMIN', {
      code: 'sm9',
      description: 'Synthetic new modifier',
    }).expect(201);
    expect(modCreate.body.data.code).toBe('SM9');
    await api('get', '/payers/modifiers/SM9', 'CODER').expect(200);
    await api('patch', '/payers/modifiers/SM9', 'ADMIN', { description: 'Updated modifier' }).expect(200);
    const referencedMod = await api('delete', '/payers/modifiers/SM1', 'ADMIN').expect(409);
    expect(referencedMod.body.error.code).toBe('MODIFIER_IN_USE');
    await api('delete', '/payers/modifiers/SM9', 'ADMIN').expect(200);

    await api('get', '/payers/cpt/MISSING', 'CODER').expect(404);
    await api('patch', '/payers/modifiers/MISSING', 'ADMIN', { description: 'x' }).expect(404);
    await api('delete', '/payers/hcpcs/MISSING', 'ADMIN').expect(404);
  });

  test('KAN-39 rate references validate decimals, codes, duplicates, CRUD and search', async () => {
    const negative = await api('post', '/payers/rates', 'ADMIN', {
      payerId: 1,
      code: 'SYN-CPT-001',
      placeOfService: '11',
      geoArea: 'GEO-C',
      rate: -1,
      effectiveDate: '2026-01-01',
    }).expect(400);
    expect(negative.body.error.code).toBe('VALIDATION_ERROR');

    const tooPrecise = await api('post', '/payers/rates', 'ADMIN', {
      payerId: 1,
      code: 'SYN-CPT-001',
      placeOfService: '11',
      geoArea: 'GEO-C',
      rate: '10.123',
      effectiveDate: '2026-01-01',
    }).expect(400);
    expect(tooPrecise.body.error.code).toBe('VALIDATION_ERROR');

    const invalidCode = await api('post', '/payers/rates', 'ADMIN', {
      payerId: 1,
      code: 'MISSING-CODE',
      placeOfService: '11',
      geoArea: 'GEO-C',
      rate: 10.5,
      effectiveDate: '2026-01-01',
    }).expect(400);
    expect(invalidCode.body.error.code).toBe('INVALID_CODE_REFERENCE');

    const missingPayer = await api('post', '/payers/rates', 'ADMIN', {
      payerId: 999,
      code: 'SYN-CPT-001',
      placeOfService: '11',
      geoArea: 'GEO-C',
      rate: 10.5,
      effectiveDate: '2026-01-01',
    }).expect(404);
    expect(missingPayer.body.error.code).toBe('PAYER_NOT_FOUND');

    const created = await api('post', '/payers/rates', 'ADMIN', {
      payerId: 1,
      code: 'syn-cpt-002',
      codeType: 'CPT',
      placeOfService: '11',
      geoArea: 'GEO-C',
      rate: '210.50',
      effectiveDate: '2026-01-01',
    }).expect(201);
    expect(created.body.data).toMatchObject({
      id: 3,
      payerId: 1,
      code: 'SYN-CPT-002',
      geoArea: 'GEO-C',
      rate: '210.5',
    });
    expect(db.auditLogs.map((row) => row.action)).toContain('RATE_REFERENCE_CREATED');

    const duplicate = await api('post', '/payers/rates', 'ADMIN', {
      payerId: 1,
      code: 'SYN-CPT-002',
      placeOfService: '11',
      geoArea: 'GEO-C',
      rate: 999,
      effectiveDate: '2026-01-01',
    }).expect(409);
    expect(duplicate.body.error.code).toBe('RATE_CONFLICT');

    const legacyList = await api('get', '/payers/rates', 'BILLING_SPECIALIST').expect(200);
    expect(Array.isArray(legacyList.body.data)).toBe(true);
    expect(legacyList.body.data).toHaveLength(3);

    const filtered = await api('get', '/payers/rates?payerId=1&code=SYN-CPT-002&geoArea=GEO-C&page=1&limit=5', 'ADMIN').expect(200);
    expect(filtered.body.data).toHaveLength(1);
    expect(filtered.body.meta).toMatchObject({ total: 1, page: 1, limit: 5 });

    await api('get', '/payers/rates/3', 'ADMIN').expect(200);
    const updated = await api('patch', '/payers/rates/3', 'ADMIN', {
      rate: '225.75',
    }).expect(200);
    expect(updated.body.data.rate).toBe('225.75');
    expect(db.auditLogs.map((row) => row.action)).toContain('RATE_REFERENCE_UPDATED');

    const conflictUpdate = await api('patch', '/payers/rates/3', 'ADMIN', {
      code: 'SYN-CPT-001',
      geoArea: 'GEO-A',
    }).expect(409);
    expect(conflictUpdate.body.error.code).toBe('RATE_CONFLICT');

    const deleted = await api('delete', '/payers/rates/3', 'ADMIN').expect(200);
    expect(deleted.body.data).toEqual({ deleted: true, id: 3 });
    expect(db.auditLogs.map((row) => row.action)).toContain('RATE_REFERENCE_DELETED');
    await api('delete', '/payers/rates/3', 'ADMIN').expect(404);
  });

  test('audit failures roll back mutations atomically and serialization conflicts map to 409', async () => {
    control.failAudit = true;
    const failedPayer = await api('post', '/payers', 'ADMIN', { name: 'Rollback Payer' }).expect(500);
    expect(failedPayer.body.error.code).toBe('AUDIT_LOG_FAILED');
    expect(db.payers.find((payer) => payer.name === 'Rollback Payer')).toBeUndefined();

    const failedRate = await api('patch', '/payers/rates/1', 'ADMIN', { rate: 1 }).expect(500);
    expect(failedRate.body.error.code).toBe('AUDIT_LOG_FAILED');
    expect(db.rates.find((rate) => rate.id === 1).rate).toBe('125.50');
    control.failAudit = false;

    mockPrisma.$transaction.mockImplementationOnce(async () => {
      throw Object.assign(new Error('Concurrent transaction'), { code: 'P2034' });
    });
    const conflict = await api('post', '/payers', 'ADMIN', { name: 'Concurrent Payer' }).expect(409);
    expect(conflict.body.error.code).toBe('CONCURRENT_MODIFICATION');
  });

  test('safe Prisma error mapping and malformed payloads do not leak internals', async () => {
    mockPrisma.payer.create.mockRejectedValueOnce(
      Object.assign(new Error('Unique violation raw SQL'), { code: 'P2002' })
    );
    const duplicate = await api('post', '/payers', 'ADMIN', { name: 'Any' }).expect(409);
    expect(duplicate.body.error).toEqual({
      code: 'PAYER_NAME_CONFLICT',
      message: 'A payer with this name already exists.',
    });

    mockPrisma.payer.delete.mockRejectedValueOnce(
      Object.assign(new Error('Foreign key violation raw SQL'), { code: 'P2003' })
    );
    const inUse = await api('delete', '/payers/2', 'ADMIN').expect(409);
    expect(inUse.body.error.code).toBe('PAYER_IN_USE');

    mockPrisma.payer.update.mockRejectedValueOnce(
      Object.assign(new Error('Record not found raw SQL'), { code: 'P2025' })
    );
    const missing = await api('patch', '/payers/2', 'ADMIN', { name: 'Missing Update' }).expect(404);
    expect(missing.body.error.code).toBe('PAYER_NOT_FOUND');

    const unknownBody = await api('post', '/payers/plans', 'ADMIN', {
      payerId: 1,
      name: 'Plan',
      unexpected: true,
    }).expect(400);
    expect(unknownBody.body.error.code).toBe('VALIDATION_ERROR');

    const malformedDate = await api('post', '/payers/rates', 'ADMIN', {
      payerId: 1,
      code: 'SYN-CPT-001',
      placeOfService: '11',
      geoArea: 'GEO-A',
      rate: 10,
      effectiveDate: 'not-a-date',
    }).expect(400);
    expect(malformedDate.body.error.code).toBe('VALIDATION_ERROR');
  });
});
