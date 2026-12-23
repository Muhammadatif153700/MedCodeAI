const ApiError = require('../utils/ApiError');

const LOCAL_ENDPOINT = 'http://127.0.0.1:11434/api/chat';

// Resolve lazily: provider credentials are optional for API startup and CLI tools.
function llmConfig(source = process.env) {
  const provider = source.MEDCODE_LLM_PROVIDER || 'openai';
  const model = source.MEDCODE_LLM_MODEL;
  if (provider === 'ollama') {
    return { provider, endpoint: LOCAL_ENDPOINT, model: model || 'qwen2.5:3b' };
  }
  if (provider === 'gemini') {
    const key = source.MEDCODE_LLM_API_KEY || source.GEMINI_API_KEY;
    if (!key) throw new ApiError(503, 'LLM_NOT_CONFIGURED', 'Gemini API key has not been configured');
    if (!model || !/^gemini-[a-z0-9.-]+$/.test(model)) throw new ApiError(503, 'LLM_CONFIGURATION_ERROR', 'Choose an available Gemini model in AI Studio');
    return { provider, key, model, endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent' };
  }
  if (provider !== 'openai') throw new ApiError(503, 'LLM_CONFIGURATION_ERROR', 'Unsupported LLM provider');
  const key = source.MEDCODE_LLM_API_KEY || source.OPENAI_API_KEY;
  if (!key) throw new ApiError(503, 'LLM_NOT_CONFIGURED', 'External LLM API key has not been configured');
  let url;
  try { url = new URL(source.MEDCODE_LLM_URL || 'https://api.openai.com/v1/chat/completions'); }
  catch { throw new ApiError(503, 'LLM_CONFIGURATION_ERROR', 'Invalid LLM URL'); }
  if (url.protocol !== 'https:' && !(source.NODE_ENV === 'test' && url.protocol === 'http:'))
    throw new ApiError(503, 'LLM_CONFIGURATION_ERROR', 'LLM URL must use HTTPS');
  return { provider, key, endpoint: url.href, model: model || 'gpt-4o-mini' };
}

function localFallback() {
  const model = process.env.MEDCODE_LLM_FALLBACK_MODEL;
  return model && { provider: 'ollama', model, endpoint: LOCAL_ENDPOINT };
}

module.exports = { llmConfig, localFallback };
