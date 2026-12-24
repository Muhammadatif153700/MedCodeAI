const { loadAndVerifyTestEnv } = require('../../src/config/testDbGuard');

const { endpointId } = loadAndVerifyTestEnv();
if (process.env.TEST_VERIFIED_TARGET !== endpointId) {
  throw new Error('Run integration suites through npm run test:integration after schema verification');
}
// No external model traffic, even if optional provider settings exist locally.
process.env.ML_API_URL = 'https://ml.invalid';
process.env.ML_SERVICE_TOKEN = require('node:crypto').randomBytes(32).toString('hex');
global.fetch = jest.fn().mockRejectedValue(new Error('External fetch disabled during integration tests'));
jest.mock('axios', () => ({ post: jest.fn().mockRejectedValue(new Error('Missing synthetic ML response')) }));
