module.exports = {
  testEnvironment: 'node',
  testMatch: ['<rootDir>/tests/integration/**/*.integration.test.js'],
  setupFiles: ['<rootDir>/tests/integration/setup.js'],
  // Remote Neon suites use real round trips, including their cleanup hooks.
  testTimeout: 300000,
  verbose: true,
};
