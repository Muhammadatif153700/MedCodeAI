const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { checkTarget } = require('../scripts/start-dev');
const { analyze } = require('../src/modules/coding/llm.service');

test('frontend contract lists each mounted operation exactly once', () => {
  const mounts = new Map();
  const use = express.Router.prototype.use;
  const spy = jest.spyOn(express.Router.prototype, 'use').mockImplementation(function (...args) {
    for (const handler of args) {
      if (handler.stack) mounts.set(handler, typeof args[0] === 'string' ? args[0] : '');
    }
    return use.apply(this, args);
  });
  const operations = [];
  function visit(router, prefix) {
    for (const layer of router.stack) {
      if (layer.route) {
        const suffix = layer.route.path === '/' ? '' : layer.route.path;
        for (const method of Object.keys(layer.route.methods)) {
          operations.push(`${method.toUpperCase()} ${prefix}${suffix}`);
        }
      } else if (layer.handle.stack) visit(layer.handle, prefix + mounts.get(layer.handle));
    }
  }
  try { visit(require('../src/routes'), ''); }
  finally { spy.mockRestore(); }
  const doc = fs.readFileSync(path.resolve(__dirname, '../../docs/frontend-api-contract.md'), 'utf8');
  const rows = [...doc.matchAll(/^\| `([A-Z]+ \/[^\s`]+)` \|/gm)].map(match => match[1]);
  expect(rows.sort()).toEqual(operations.sort());
  expect(new Set(rows).size).toBe(112);
});

test('personal startup requires matched TLS URLs and excludes protected targets', () => {
  function config(id, db = 'personal') {
    const url = suffix => `postgresql://fixture:fixture@${id}${suffix}.us-east-2.aws.neon.tech/${db}?sslmode=require`;
    return { NODE_ENV: 'development', DEV_NEON_ENDPOINT: id, DATABASE_URL: url('-pooler'), DIRECT_URL: url('') };
  }
  const ok = config('ep-private-123');
  expect(() => checkTarget(ok)).not.toThrow();
  for (const settings of [
    { ...ok, DIRECT_URL: config('ep-other-321').DIRECT_URL },
    { ...ok, DIRECT_URL: ok.DIRECT_URL.replace('require', 'disable') },
    { ...ok, NODE_ENV: 'production' }, { ...ok, DEV_NEON_ENDPOINT: '' },
    config('ep-withered-rain-bi13x7sf'), config('ep-mute-sunset-bixgh0vc'),
    config('ep-private-123', 'medcodeai_test'),
  ]) expect(() => checkTarget(settings)).toThrow();
});

describe('Groq request budget', () => {
  const original = process.env;
  const realFetch = global.fetch;
  const valid = {
    ok: true, status: 200,
    json: async () => ({ choices: [{ message: { content: JSON.stringify({
      clinical: { diagnoses: [], procedures: [], medications: [], summary: '' }, icd10: [], cpt: [], hcpcs: [],
    }) } }] }),
  };
  beforeEach(() => {
    jest.useFakeTimers();
    process.env = { ...original, MEDCODE_LLM_PROVIDER: 'openai', MEDCODE_LLM_API_KEY: 'fixture',
      MEDCODE_LLM_URL: 'https://api.groq.com/openai/v1/chat/completions', MEDCODE_LLM_MODEL: 'openai/gpt-oss-120b' };
    global.fetch = jest.fn();
  });
  afterEach(() => {
    jest.useRealTimers();
    global.fetch = realFetch;
    process.env = original;
  });

  test('one transient connection retry shares the original deadline', async () => {
    fetch.mockRejectedValueOnce({ cause: { code: 'EAI_AGAIN' } }).mockResolvedValueOnce(valid);
    const pending = analyze('Synthetic note');
    await jest.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toHaveProperty('output');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][1].signal).toBe(fetch.mock.calls[1][1].signal);
  });

  test('persistent 503 stops after the second request', async () => {
    fetch.mockResolvedValue({ status: 503 });
    const pending = expect(analyze('Synthetic note')).rejects.toMatchObject({ upstreamStatus: 503 });
    await jest.advanceTimersByTimeAsync(1000);
    await pending;
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test.each([
    [{ status: 503 }, { retry: false }, 'LLM_UNAVAILABLE'],
    [{ status: 503, headers: new Headers({ 'Retry-After': '90' }) }, {}, 'LLM_UNAVAILABLE'],
    [{ status: 429 }, {}, 'LLM_RATE_LIMITED'],
    [{ status: 401 }, {}, 'LLM_UPSTREAM_ERROR'],
    [{ status: 200, ok: true, json: async () => ({}) }, {}, 'LLM_INVALID_RESPONSE'],
  ])('does not retry benchmark, throttled or malformed responses (%#)', async (response, options, code) => {
    fetch.mockResolvedValue(response);
    await expect(analyze('Synthetic note', options)).rejects.toMatchObject({ code });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
