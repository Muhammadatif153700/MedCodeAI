const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parse } = require('dotenv');
const { llmConfig } = require('../src/config/llm');

const root = path.resolve(__dirname, '..');
const endpoint = 'https://api.groq.com/openai/v1/chat/completions';
const model = 'openai/gpt-oss-120b';

function settings() {
  const name = '.env.groq';
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  git('check-ignore', '-q', '--', name);
  const file = path.join(root, name);
  if (git('ls-files', '--', name).trim() || !fs.lstatSync(file).isFile()) throw Error('Unsafe credential file');
  const input = parse(fs.readFileSync(file));
  const config = llmConfig(input);
  if (input.MEDCODE_LLM_PROVIDER !== 'openai' || config.endpoint !== endpoint ||
      config.model !== model || !/^gsk_[A-Za-z0-9_-]{20,}$/.test(config.key)) {
    throw Error('Check private Groq settings');
  }
  // Never copy database, process or network overrides from the provider file.
  return {
    MEDCODE_LLM_PROVIDER: 'openai', MEDCODE_LLM_MODEL: model, MEDCODE_LLM_URL: endpoint,
    MEDCODE_LLM_API_KEY: config.key, MEDCODE_EVAL_DELAY_MS: '30000',
  };
}

module.exports = { settings, model, endpoint };
