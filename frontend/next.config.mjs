import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js';

export default function config(phase) {
  const hostname = process.env.MEDCODE_DEV_HOSTNAME?.trim();
  if (phase !== PHASE_DEVELOPMENT_SERVER || !hostname) return {};
  if (!/^[a-z\d.-]+$/i.test(hostname)) {
    throw new Error('MEDCODE_DEV_HOSTNAME must be one exact hostname or IPv4 address, without a scheme or port.');
  }

  return {
    allowedDevOrigins: [hostname],
    env: { NEXT_PUBLIC_API_BASE_URL: '/api/v1' },
    experimental: {
      // Match the API's JSON upload limit and preserve the client's request deadline.
      proxyClientMaxBodySize: '15mb',
      proxyTimeout: 90000,
    },
    rewrites: async () => [{
      source: '/api/v1/:path*',
      destination: 'http://127.0.0.1:5000/api/v1/:path*',
    }],
  };
}
