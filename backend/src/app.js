const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');

const { env } = require('./config/env');
const HTTP_STATUS = require('./constants/httpStatus');
const ApiError = require('./utils/ApiError');
const requestIdMiddleware = require('./middleware/requestId.middleware');
const { notFoundHandler, errorHandler } = require('./middleware/error.middleware');
const apiV1Router = require('./routes');
const { mountSwaggerDocs } = require('./config/swagger');
const { createRateLimitStore } = require('./middleware/rate-limit.store');

const app = express();

app.disable('x-powered-by');
// Trust only the configured number of reverse-proxy hops (Nginx = 1).
// Never trust arbitrary client-supplied X-Forwarded-For headers.
if (env.TRUST_PROXY_HOPS > 0) app.set('trust proxy', env.TRUST_PROXY_HOPS);
app.use((req, res, next) => {
  if (env.NODE_ENV === 'development' && env.EXPOSE_INSTANCE_ID) {
    res.setHeader('X-MedCodeAI-Instance', env.INSTANCE_ID);
  }
  next();
});
app.use(requestIdMiddleware);
app.use(helmet());

const corsOptions = {
  origin(origin, callback) {
    if (!origin || env.CORS_ORIGINS.includes(origin)) {
      return callback(null, true);
    }
    return callback(
      new ApiError(
        HTTP_STATUS.FORBIDDEN,
        'CORS_ORIGIN_DENIED',
        'Origin is not allowed by CORS policy'
      )
    );
  },
  credentials: true,
  exposedHeaders: ['X-Reference-Cache', 'X-MedCodeAI-Instance'],
};

app.use(cors(corsOptions));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  // Shared Redis counters when Redis is connected; otherwise the default
  // in-memory store (explicit single-instance fallback).
  store: createRateLimitStore('api'),
  skip: req => env.NODE_ENV === 'test' || /^\/v1\/health(?:\/(?:redis|db))?\/?$/i.test(req.path),
  handler: (_req, _res, next) => {
    next(
      new ApiError(
        HTTP_STATUS.TOO_MANY_REQUESTS,
        'RATE_LIMIT_EXCEEDED',
        'Too many requests, please try again later'
      )
    );
  },
});

app.use('/api', apiLimiter);

// Medical record uploads use base64 JSON: permit up to 10 MiB of binary plus encoding overhead.
// Keep the tighter 1 MiB parser limit for every other API endpoint.
app.post('/api/v1/records', express.json({ limit: '15mb' }));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

if (env.NODE_ENV !== 'test') {
  morgan.token('req-id', (req) => req.id || '-');
  morgan.token('path-only', (req) => (req.originalUrl || req.url || '').split('?')[0]);
  app.use(
    morgan(':req-id :method :path-only :status :res[content-length] - :response-time ms')
  );
}

app.use('/api/v1', apiV1Router);
mountSwaggerDocs(app, env.NODE_ENV);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
