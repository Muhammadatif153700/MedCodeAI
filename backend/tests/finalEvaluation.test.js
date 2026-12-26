const originalArgv = process.argv;
const originalEnv = process.env;
const originalExitCode = process.exitCode;

jest.mock('../src/modules/coding/llm.service', () => {
  const actual = jest.requireActual('../src/modules/coding/llm.service');
  return { ...actual, analyze: jest.fn() };
});

const { analyze, isTransientAvailability } = require('../src/modules/coding/llm.service');
const { main, cases } = require('../scripts/kan5-dataset');

const testRows = cases.filter(row => row.split === 'test');
const env = {
  MEDCODE_LLM_PROVIDER: 'openai',
  MEDCODE_LLM_URL: 'https://api.groq.com/openai/v1/chat/completions',
  MEDCODE_LLM_MODEL: 'openai/gpt-oss-120b',
  MEDCODE_LLM_API_KEY: 'fixture-only',
  MEDCODE_EVAL_DELAY_MS: '0',
  MEDCODE_EVAL_PRIVATE_ENV: '1',
};
async function runEvaluation() {
  const lines = [];
  const spy = jest.spyOn(console, 'log').mockImplementation(line => lines.push(JSON.parse(line)));
  try {
    await main();
  } finally {
    spy.mockRestore();
  }
  return lines;
}
beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...originalEnv, ...env };
  process.argv = ['node', 'kan5-dataset.js', 'evaluate'];
  process.exitCode = 0;
});
afterEach(() => {
  process.argv = originalArgv;
  process.env = originalEnv;
  process.exitCode = originalExitCode;
});

test('transient availability classification excludes quota, timeout, malformed and ambiguous failures', () => {
  expect(isTransientAvailability({ code: 'LLM_UNAVAILABLE', upstreamStatus: 503 })).toBe(true);
  for (const transport of ['EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'ECONNREFUSED']) {
    expect(isTransientAvailability({ code: 'LLM_UNAVAILABLE', transport })).toBe(true);
  }
  expect(isTransientAvailability({ code: 'LLM_UPSTREAM_ERROR', upstreamStatus: 502 })).toBe(true);
  expect(isTransientAvailability({ code: 'LLM_UPSTREAM_ERROR', upstreamStatus: 504 })).toBe(true);
  for (const failure of [
    { code: 'LLM_RATE_LIMITED' },
    { code: 'LLM_TIMEOUT' },
    { code: 'LLM_INVALID_RESPONSE' },
    { code: 'LLM_UNAVAILABLE', transport: 'FETCH_FAILED' },
    { code: 'LLM_UPSTREAM_ERROR', upstreamStatus: 500 },
  ]) expect(isTransientAvailability(failure)).toBe(false);
});

test('one bounded transient retry is reported separately from the first attempt', async () => {
  const transientCase = testRows.find(row => row.id === 'test-15');
  let firstFailureSent = false;
  analyze.mockImplementation(async note => {
    const row = testRows.find(candidate => candidate.note === note);
    if (row.id === transientCase.id && !firstFailureSent) {
      firstFailureSent = true;
      throw Object.assign(new Error('unavailable'), { code: 'LLM_UNAVAILABLE', upstreamStatus: 503 });
    }
    return { output: row.expected };
  });
  const lines = await runEvaluation();
  const summary = lines.at(-1);
  expect(analyze).toHaveBeenCalledTimes(21);
  expect(summary).toMatchObject({
    correct: 20, firstAttemptCorrect: 19, firstAttemptErrors: 1, firstAttemptEvaluated: 19,
    retries: 1, retriesRecovered: 1, errors: 0, evaluated: 20, total: 20,
    accuracy: 1, firstAttemptAccuracy: 0.95, passed: true,
  });
  const retried = lines.find(line => line.id === 'test-15');
  expect(retried).toMatchObject({
    match: true, retryUsed: true,
    firstAttempt: { error: 'LLM_UNAVAILABLE', upstreamStatus: 503 },
  });
  expect(lines.some(line => line.id === 'test-14' && !line.retryUsed)).toBe(true);
});

test('a persistent transient failure is counted as a final error after one retry', async () => {
  analyze.mockImplementation(async note => {
    const row = testRows.find(candidate => candidate.note === note);
    if (row.id === 'test-17') {
      throw Object.assign(new Error('unavailable'), { code: 'LLM_UNAVAILABLE', transport: 'EAI_AGAIN' });
    }
    return { output: row.expected };
  });
  const lines = await runEvaluation();
  const summary = lines.at(-1);
  expect(analyze).toHaveBeenCalledTimes(21);
  expect(summary).toMatchObject({
    correct: 19, firstAttemptCorrect: 19, firstAttemptErrors: 1, retries: 1,
    retriesRecovered: 0, errors: 1, evaluated: 20, total: 20, passed: false,
  });
  expect(process.exitCode).toBe(1);
  expect(lines.find(line => line.id === 'test-17')).toMatchObject({
    match: false, error: 'LLM_UNAVAILABLE', transport: 'EAI_AGAIN', retryUsed: true,
    firstAttempt: { error: 'LLM_UNAVAILABLE', transport: 'EAI_AGAIN' },
  });
});

test('quota or configuration failures stop immediately without retry', async () => {
  analyze.mockRejectedValue(Object.assign(new Error('quota'), { code: 'LLM_RATE_LIMITED' }));
  const lines = await runEvaluation();
  expect(analyze).toHaveBeenCalledTimes(1);
  expect(lines.at(-1)).toMatchObject({
    status: 'incomplete', reason: 'provider quota reached', blockedCase: 'test-01',
    firstAttemptErrors: 1, retries: 0, errors: 0, evaluated: 0, total: 20,
  });
  expect(process.exitCode).toBe(1);
});
