const { fork } = require('node:child_process');
const path = require('node:path');
const ApiError = require('../../utils/ApiError');

const errors = {
  INVALID_PDF: [422, 'Unable to read the PDF structure.'],
  PDF_ENCRYPTED: [422, 'Encrypted PDFs are unsupported.'],
  PDF_NO_TEXT: [422, 'Every page must have readable text. Scanned images require separate OCR.'],
  PDF_LIMIT: [413, 'PDF exceeds the page, text or processing limit.'],
  PDF_TIMEOUT: [503, 'Local PDF extraction timed out.'],
  PDF_BUSY: [503, 'PDF extraction is busy. Retry shortly.'],
  PDF_UNAVAILABLE: [503, 'Local PDF extraction unavailable.'],
};
const failure = code => new ApiError(errors[code][0], code, errors[code][1]);
let busy = false;

// A process boundary allows cancellation even while the parser is CPU-bound.
async function extractText(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > 10 * 1024 * 1024) throw failure('PDF_LIMIT');
  const trailer = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(bytes.subarray(-1024).toString('latin1'));
  const offset = Number(trailer?.[1]);
  if (!/^%PDF-\d\.\d/.test(bytes.subarray(0, 8).toString('latin1')) ||
      !Number.isSafeInteger(offset) || offset < 8 || offset >= bytes.length ||
      !/^(?:xref\b|\d+\s+\d+\s+obj\b)/.test(bytes.subarray(offset, offset + 64).toString('latin1'))) {
    throw failure('INVALID_PDF');
  }
  if (busy) throw failure('PDF_BUSY');
  busy = true;
  try {
    return await new Promise((resolve, reject) => {
      const entry = require.resolve('./pdf-worker.mjs');
      const library = path.dirname(require.resolve('pdfjs-dist/package.json'));
      const child = fork(entry, [], {
        env: { SystemRoot: process.env.SystemRoot || '' },
        execArgv: [
          '--max-old-space-size=128', '--max-semi-space-size=4', '--disallow-code-generation-from-strings',
          '--permission', `--allow-fs-read=${entry}`, `--allow-fs-read=${library}`,
          `--allow-fs-read=${path.resolve(__dirname, '../../../package.json')}`,
        ],
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'], serialization: 'advanced',
      });
      let result;
      const finish = value => {
        if (result) return;
        result = value;
        child.kill('SIGKILL');
      };
      const timer = setTimeout(() => finish({ error: 'PDF_TIMEOUT' }), 10000);
      child.once('message', finish);
      child.once('error', () => finish({ error: 'PDF_UNAVAILABLE' }));
      child.once('close', () => {
        clearTimeout(timer);
        if (typeof result?.text === 'string' && result.text.trim() && result.text.length <= 40000) {
          resolve(result.text);
        } else {
          reject(failure(Object.hasOwn(errors, result?.error) ? result.error : 'PDF_UNAVAILABLE'));
        }
      });
      child.send(bytes, err => { if (err) finish({ error: 'PDF_UNAVAILABLE' }); });
    });
  } finally {
    busy = false;
  }
}

module.exports = { extractText };
