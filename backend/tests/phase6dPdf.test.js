const { EventEmitter } = require('node:events');
const { notePdf } = require('../scripts/synthetic-pdf');
const { pdfBytes } = require('../src/modules/reports/report.pdf');
const { extractText } = require('../src/modules/coding/pdf-text');
const { analyzePdf } = require('../src/modules/coding/llm.service');

jest.setTimeout(20000);
const original = global.fetch;
const source = 'Synthetic outpatient visit.\nEssential hypertension confirmed.';
beforeEach(() => {
  global.fetch = jest.fn();
  Object.assign(process.env, {
    MEDCODE_LLM_PROVIDER: 'openai', MEDCODE_LLM_MODEL: 'openai/gpt-oss-120b',
    MEDCODE_LLM_URL: 'https://api.groq.com/openai/v1/chat/completions',
    MEDCODE_LLM_API_KEY: 'fixture',
  });
});
afterEach(() => {
  global.fetch = original;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('Groq receives text excerpts from actual PDF pages; evidence resolves to the source', async () => {
  const output = {
    clinical: { diagnoses: ['Hypertension'], procedures: [], medications: [], summary: 'Synthetic' },
    icd10: [{ code: 'I10', description: 'Fixture', reason: 'Confirmed', units: 1, evidenceIndex: 2 }],
    cpt: [], hcpcs: [],
  };
  global.fetch.mockResolvedValue({ ok: true, json: async () => ({
    choices: [{ message: { content: JSON.stringify(output) } }],
  }) });
  const actual = await analyzePdf(notePdf(...source.split('\n')));
  expect(actual.sourceText).toBe(source);
  expect(actual.output.icd10[0].supportingText).toBe('Essential hypertension confirmed.');
  const request = JSON.parse(global.fetch.mock.calls[0][1].body);
  expect(request.response_format.json_schema.name).toBe('medical_coding_indexed');
  expect(JSON.parse(request.messages[1].content)).toEqual([
    { id: 1, text: 'Synthetic outpatient visit.' }, { id: 2, text: 'Essential hypertension confirmed.' },
  ]);
  expect(JSON.stringify(request)).not.toContain('file_data');
});

test.each([
  ['truncated', () => notePdf(source).subarray(0, -12), 'INVALID_PDF'],
  ['malformed', () => Buffer.from('%PDF-1.4\nstartxref\n5\n%%EOF'), 'INVALID_PDF'],
  ['empty', () => notePdf(''), 'PDF_NO_TEXT'],
  ['image only', () => pdfBytes(['q BI /W 1 /H 1 /CS /RGB /BPC 8 ID abc EI Q\n']), 'PDF_NO_TEXT'],
  ['mixed blank page', () => notePdf(source, ''), 'PDF_NO_TEXT'],
  ['page limit', () => notePdf(...Array(21).fill(source)), 'PDF_LIMIT'],
  ['character limit', () => notePdf(...Array(18).fill(Array(44).fill('x'.repeat(60)).join('\n'))), 'PDF_LIMIT'],
  ['file limit', () => Buffer.alloc(10485761), 'INVALID_PDF'],
])('%s PDF fails before sending any request', async (_, bytes, code) => {
  await expect(analyzePdf(bytes())).rejects.toMatchObject({ code });
  expect(global.fetch).not.toHaveBeenCalled();
});

test('only one isolated parser at a time; hung process is killed and no credentials inherited', async () => {
  jest.useFakeTimers();
  const child = new EventEmitter();
  child.kill = jest.fn(() => child.emit('close'));
  child.send = jest.fn();
  const fork = jest.spyOn(require('node:child_process'), 'fork').mockReturnValue(child);
  jest.isolateModules(() => {
    const parser = require('../src/modules/coding/pdf-text');
    child.pending = parser.extractText(notePdf(source));
    child.concurrent = parser.extractText(notePdf(source));
  });
  await expect(child.concurrent).rejects.toMatchObject({ code: 'PDF_BUSY' });
  expect(fork.mock.calls[0][2].env).not.toHaveProperty('MEDCODE_LLM_API_KEY');
  jest.advanceTimersByTime(10000);
  await expect(child.pending).rejects.toMatchObject({ code: 'PDF_TIMEOUT' });
  expect(child.kill).toHaveBeenCalledWith('SIGKILL');
});

test('parser can be used again after a failed document', async () => {
  await expect(extractText(notePdf(source))).resolves.toBe(source);
});
