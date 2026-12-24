const fs = require('node:fs');
const path = require('node:path');
const { identifiers } = require('../scripts/phase6c-catalog');
const { target } = require('../scripts/phase6c-target');
const { readTestEnv } = require('../src/config/testDbGuard');

jest.mock('../src/config/testDbGuard', () => ({ readTestEnv: jest.fn() }));

const source = fs.readFileSync(path.join(__dirname, '../data/kan5/cases.jsonl'), 'utf8');

test('demo catalog contains only unique identifier strings, independent of notes or descriptions', () => {
  const groups = identifiers(source);
  expect(groups.map(group => new Set(group).size)).toEqual([21, 9, 4, 2]);
  expect(groups.flat().every(value => /^[A-Z0-9.]+$/.test(value))).toBe(true);
  const redacted = source.trim().split('\n').map(line => {
    const { expected } = JSON.parse(line);
    for (const key of ['icd10', 'cpt', 'hcpcs']) {
      expected[key] = expected[key].map(({ code, modifiers }) => ({ code, modifiers }));
    }
    delete expected.clinical;
    return JSON.stringify({ expected });
  }).join('\n');
  expect(identifiers(redacted)).toEqual(groups);
});

test('a different identifier set of the same size requires explicit review', () => {
  expect(() => identifiers(source.replaceAll('"I10"', '"I99"'))).toThrow();
});

test.each([{ endpointId: 'unapproved' }, { databaseName: 'other' }, { verified: false }])(
  'demo refuses a different guarded target %j without opening a connection', change => {
    readTestEnv.mockReturnValueOnce({ env: {}, guard: {
      endpointId: 'ep-withered-rain-bi13x7sf', databaseName: 'medcodeai_test', verified: true, ...change,
    } });
    expect(() => target()).toThrow('Unexpected demonstration target');
  }
);
