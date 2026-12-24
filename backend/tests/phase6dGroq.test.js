const path = require('node:path');
const fs = require('node:fs');
const child = require('node:child_process');
jest.mock('node:child_process', () => ({ execFileSync: jest.fn() }));
jest.mock('node:fs', () => ({ lstatSync: jest.fn(), readFileSync: jest.fn() }));
const { settings } = require('../scripts/phase6d-groq');
const key = 'gsk_' + 'x'.repeat(32);
const config = {
  MEDCODE_LLM_PROVIDER: 'openai', MEDCODE_LLM_MODEL: 'openai/gpt-oss-120b',
  MEDCODE_LLM_URL: 'https://api.groq.com/openai/v1/chat/completions', MEDCODE_LLM_API_KEY: key,
};
const git = child.execFileSync;
const read = fs.readFileSync;

beforeEach(() => {
  jest.resetAllMocks();
  git.mockReturnValue('');
  fs.lstatSync.mockReturnValue({ isFile: () => true });
  read.mockReturnValue(Buffer.alloc(0));
});

test('unignored or tracked credential file stops before parsing', () => {
  git.mockImplementationOnce(() => { throw Error('unignored'); });
  expect(settings).toThrow('unignored');
  git.mockReturnValueOnce('').mockReturnValueOnce('.env.groq');
  expect(settings).toThrow('Unsafe credential file');
  expect(read).not.toHaveBeenCalledWith(path.resolve(__dirname, '../.env.groq'));
});

test('provider file cannot override database, process or evaluation pacing', () => {
  const input = Object.entries({ ...config, DATABASE_URL: 'forbidden', NODE_ENV: 'production', MEDCODE_EVAL_DELAY_MS: '0' })
    .map(([k, v]) => `${k}=${v}`).join('\n');
  read.mockReturnValue(Buffer.from(input));
  expect(settings()).toEqual({ ...config, MEDCODE_EVAL_DELAY_MS: '30000' });
  expect(git.mock.calls.map(args => args[1][0])).toEqual(['check-ignore', 'ls-files']);
});

test.each([
  { MEDCODE_LLM_URL: 'https://example.invalid/chat' },
  { MEDCODE_LLM_MODEL: 'another-model' },
  { MEDCODE_LLM_API_KEY: '' },
])('private configuration rejects endpoint, model or credential mismatch', override => {
  read.mockReturnValue(Buffer.from(Object.entries({ ...config, ...override }).map(([k, v]) => `${k}=${v}`).join('\n')));
  expect(settings).toThrow();
});
