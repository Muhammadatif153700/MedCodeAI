const {
  BLOCKED_DEV_ENDPOINTS,
  assertIsolatedTestDatabase,
} = require('../src/config/testDbGuard');

function buildValidTestEnv(overrides = {}) {
  return {
    NODE_ENV: 'test',
    TEST_APPROVED_ENDPOINTS: 'ep-isolated-test-123456',
    TEST_EXPECTED_DB_NAME: 'medcodeai_test',
    JWT_SECRET: require('node:crypto').randomBytes(48).toString('hex'),
    DATABASE_URL:
      'postgresql://test_user:test_pass@ep-isolated-test-123456-pooler.us-east-2.aws.neon.tech/medcodeai_test?sslmode=require',
    DIRECT_URL:
      'postgresql://test_user:test_pass@ep-isolated-test-123456.us-east-2.aws.neon.tech/medcodeai_test?sslmode=require',
    ...overrides,
  };
}

describe('Isolated Test Database Guard (testDbGuard)', () => {
  test('allows an explicitly allowlisted disposable Neon test endpoint', () => {
    const result = assertIsolatedTestDatabase(buildValidTestEnv());
    expect(result).toEqual({
      endpointId: 'ep-isolated-test-123456',
      databaseName: 'medcodeai_test',
      verified: true,
    });
  });

  test('rejects non-test NODE_ENV', () => {
    expect(() =>
      assertIsolatedTestDatabase(buildValidTestEnv({ NODE_ENV: 'development' }))
    ).toThrow('Integration tests require NODE_ENV=test');
  });

  test('rejects fallback names, invalid tokens, unsafe options, host lookalikes and cross-region pairs', () => {
    const valid = buildValidTestEnv();
    for (const override of [
      { TEST_EXPECTED_DB_NAME: undefined }, { TEST_EXPECTED_DB_NAME: 'medcodeai' },
      { JWT_SECRET: '' }, { JWT_EXPIRES_IN: 'invalid' },
      { DIRECT_URL: valid.DIRECT_URL.replace('east-2', 'west-1') },
      { DIRECT_URL: valid.DIRECT_URL.replace('neon.tech', 'neon.tech.invalid') },
      { DIRECT_URL: valid.DIRECT_URL.replace('require', 'disable') },
      { DATABASE_URL: valid.DATABASE_URL + '&host=unapproved' },
      { DATABASE_URL: valid.DATABASE_URL + '&options=endpoint%3Dother' },
      { DATABASE_URL: valid.DATABASE_URL + '&schema=other' },
    ]) expect(() => assertIsolatedTestDatabase({ ...valid, ...override })).toThrow();
  });

  test('an incomplete file cannot borrow missing safety values from the shell', () => {
    const fs = require('fs');
    const original = process.env;
    process.env = { ...original, ...buildValidTestEnv() };
    const exists = jest.spyOn(fs, 'existsSync').mockReturnValueOnce(true);
    const read = jest.spyOn(fs, 'readFileSync').mockReturnValueOnce('NODE_ENV=test');
    try {
      expect(() => require('../src/config/testDbGuard').readTestEnv()).toThrow(/TEST_APPROVED_ENDPOINTS/);
    } finally {
      read.mockRestore();
      exists.mockRestore();
      process.env = original;
    }
  });

  test('a missing private file fails before reading any settings', () => {
    const fs = require('fs');
    const exists = jest.spyOn(fs, 'existsSync').mockReturnValueOnce(false);
    try {
      expect(() => require('../src/config/testDbGuard').readTestEnv()).toThrow('backend/.env.test required');
    } finally { exists.mockRestore(); }
  });

  test('cold-start defaults preserve the approved target and explicit settings', () => {
    const fs = require('fs');
    const input = buildValidTestEnv();
    input.DIRECT_URL += '&connect_timeout=22';
    const exists = jest.spyOn(fs, 'existsSync').mockReturnValueOnce(true);
    const read = jest.spyOn(fs, 'readFileSync').mockReturnValueOnce(
      Object.entries(input).map(([key, value]) => `${key}=${value}`).join('\n'));
    try {
      const { env, guard } = require('../src/config/testDbGuard').readTestEnv({ coldStart: true });
      expect(assertIsolatedTestDatabase(env)).toEqual(guard);
      expect(new URL(env.DIRECT_URL).searchParams.get('connect_timeout')).toBe('22');
      expect(new URL(env.DATABASE_URL).searchParams.get('connect_timeout')).toBe('55');
      expect(new URL(env.DATABASE_URL).searchParams.get('pool_timeout')).toBe('65');
    } finally {
      read.mockRestore();
      exists.mockRestore();
    }
  });

  test('rejects missing TEST_APPROVED_ENDPOINTS', () => {
    expect(() =>
      assertIsolatedTestDatabase(buildValidTestEnv({ TEST_APPROVED_ENDPOINTS: '' }))
    ).toThrow('TEST_APPROVED_ENDPOINTS must be explicitly configured');
  });

  test('blocks ali_dev endpoint even if mistakenly added to TEST_APPROVED_ENDPOINTS', () => {
    const devEndpoint = BLOCKED_DEV_ENDPOINTS[0];
    expect(() =>
      assertIsolatedTestDatabase(
        buildValidTestEnv({
          TEST_APPROVED_ENDPOINTS: devEndpoint,
          DATABASE_URL: `postgresql://u:p@${devEndpoint}-pooler.us-east-2.aws.neon.tech/medcodeai`,
          DIRECT_URL: `postgresql://u:p@${devEndpoint}.us-east-2.aws.neon.tech/medcodeai`,
        })
      )
    ).toThrow(`Refusing to run integration tests against protected endpoint "${devEndpoint}"`);
  });

  test('blocks production hostnames', () => {
    expect(() =>
      assertIsolatedTestDatabase(
        buildValidTestEnv({
          TEST_APPROVED_ENDPOINTS: 'ep-production-123',
          DATABASE_URL:
            'postgresql://u:p@ep-production-123-pooler.us-east-2.aws.neon.tech/medcodeai',
          DIRECT_URL: 'postgresql://u:p@ep-production-123.us-east-2.aws.neon.tech/medcodeai',
        })
      )
    ).toThrow('Refusing to run integration tests against protected endpoint');
  });

  test('rejects non-pooled DATABASE_URL and pooled DIRECT_URL', () => {
    expect(() =>
      assertIsolatedTestDatabase(
        buildValidTestEnv({
          DATABASE_URL:
            'postgresql://u:p@ep-isolated-test-123456.us-east-2.aws.neon.tech/medcodeai',
        })
      )
    ).toThrow('DATABASE_URL must be a Neon pooled (-pooler) endpoint');

    expect(() =>
      assertIsolatedTestDatabase(
        buildValidTestEnv({
          DIRECT_URL:
            'postgresql://u:p@ep-isolated-test-123456-pooler.us-east-2.aws.neon.tech/medcodeai',
        })
      )
    ).toThrow('DIRECT_URL must be a Neon direct (non-pooler) endpoint');
  });

  test('rejects endpoint mismatch, DB name mismatch, and unapproved endpoints', () => {
    expect(() =>
      assertIsolatedTestDatabase(
        buildValidTestEnv({
          DIRECT_URL: 'postgresql://u:p@ep-other-999.us-east-2.aws.neon.tech/medcodeai',
        })
      )
    ).toThrow('DATABASE_URL and DIRECT_URL must target the same Neon endpoint');

    expect(() =>
      assertIsolatedTestDatabase(
        buildValidTestEnv({
          DATABASE_URL:
            'postgresql://u:p@ep-isolated-test-123456-pooler.us-east-2.aws.neon.tech/wrong_db',
        })
      )
    ).toThrow('Database name mismatch');

    expect(() =>
      assertIsolatedTestDatabase(
        buildValidTestEnv({
          TEST_APPROVED_ENDPOINTS: 'ep-different-approved',
        })
      )
    ).toThrow('Refusing to run integration tests on unapproved endpoint');
  });
});
