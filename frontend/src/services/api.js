const base = (process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:5000/api/v1').replace(/\/+$/, '');
const useDevProxy = process.env.NODE_ENV === 'development' && base === '/api/v1';
const origin = new URL(base, useDevProxy ? 'http://localhost' : undefined);
if ((!['http:', 'https:'].includes(origin.protocol)) || origin.username || origin.password ||
    origin.search || origin.hash || !origin.pathname.endsWith('/api/v1') ||
    (origin.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))) {
  throw new Error('Configure NEXT_PUBLIC_API_BASE_URL as an HTTPS or loopback HTTP /api/v1 URL.');
}

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function request(path, { token, method = 'GET', query, body, signal, binary = false } = {}) {
  if (!/^\/(?!\/)/.test(path) || /[?#\\]/.test(path)) throw new Error('Use an API-relative path.');
  const url = new URL(base + path, useDevProxy ? window.location.origin : undefined);
  if (!url.pathname.startsWith(origin.pathname + '/')) throw new Error('Invalid API path.');
  for (const [key, value] of Object.entries(query || {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  const headers = { Accept: binary ? '*/*' : 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const deadline = AbortSignal.timeout(90000);
  let response;
  try {
    response = await fetch(url, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      cache: 'no-store', credentials: 'omit', redirect: 'error',
    });
    if (response.ok && binary) {
      if (response.headers.get('content-type')?.includes('application/json')) {
        throw new ApiError(response.status, 'INVALID_RESPONSE', 'The server did not return a file.');
      }
      return await response.blob();
    }
    const payload = await response.json().catch(error => {
      if (signal?.aborted || deadline.aborted) throw error;
      return null;
    });
    if (response.ok && payload?.success === true) return { data: payload.data, meta: payload.meta };
    throw new ApiError(response.status, payload?.error?.code || 'INVALID_RESPONSE',
      payload?.error?.message || 'The server did not return the expected response.', payload?.error?.details);
  } catch (error) {
    if (error instanceof ApiError || signal?.aborted) throw error;
    if (deadline.aborted) throw new ApiError(0, 'TIMEOUT', 'The request took too long. Check the result before retrying.');
    throw new ApiError(0, 'NETWORK_ERROR', 'Could not reach MedCodeAI. Check the API server and connection.');
  }
}

export async function recordUploadBody(encounterId, file) {
  const mimeType = { txt: 'text/plain', pdf: 'application/pdf' }[file?.name.split('.').at(-1).toLowerCase()];
  if (!mimeType || !file.size || file.size > 10 * 1024 * 1024) {
    throw new ApiError(0, 'INVALID_FILE', 'Choose a TXT or PDF file between 1 byte and 10 MiB.');
  }
  const contentBase64 = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new ApiError(0, 'FILE_READ_FAILED', 'Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
  return { encounterId, fileName: file.name, mimeType, contentBase64 };
}

export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
