const axios = require('axios');
const { z } = require('zod');
const { env } = require('../../config/env');

// Validate the outbound allowlist locally. Never pass a snapshot or a user body to Axios.
const modifiers = z.array(z.string().regex(/^(?:[A-Z0-9]{2}|SM[0-9])$/)).max(4)
  .refine(values => new Set(values).size === values.length);
const line = { units: z.number().int().min(1).max(100), modifiers };
const claimSchema = z.object({
  schema_version: z.literal('1.0'),
  place_of_service: z.string().regex(/^[0-9]{2}$/),
  diagnoses: z.array(z.string().regex(/^(?:[A-Z][0-9][A-Z0-9](?:\.?[A-Z0-9]{1,4})?|SYN-ICD-[0-9]{3})$/)).max(100),
  procedures: z.array(z.discriminatedUnion('code_type', [
    z.object({ ...line, code_type: z.literal('CPT'),
      code: z.string().regex(/^(?:[0-9]{4}[0-9FTUM]|SYN-CPT-[0-9]{3})$/) }).strict(),
    z.object({ ...line, code_type: z.literal('HCPCS'),
      code: z.string().regex(/^(?:[A-Z][0-9]{4}|SYN-HCPCS-[0-9]{3})$/) }).strict(),
  ])).max(100),
  plan_auth_required: z.boolean(),
  review_complete: z.boolean(),
  has_medical_record: z.boolean().nullable(),
  rates_complete: z.boolean().nullable(),
}).strict().refine(c => c.diagnoses.length + c.procedures.length > 0);

const issue = z.enum(['CODE_COMPATIBILITY', 'MISSING_MODIFIER', 'MODIFIER_COMBINATION',
  'UNUSUAL_UNITS', 'DUPLICATE_SERVICE', 'AUTHORIZATION', 'DOCUMENTATION', 'RATE_COVERAGE']);
const text = z.string().trim().min(1).max(300);
const version = {
  schema_version: z.literal('1.0'),
  model_version: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/),
};
const compatibility = z.object({
  ...version,
  findings: z.array(z.object({
    issue_type: issue, severity: z.enum(['INFO', 'WARNING', 'ERROR']),
    explanation: text, recommended_action: text,
  }).strict()).max(32),
}).strict();
const risk = z.object({
  ...version, denial_probability: z.number().finite().min(0).max(1),
  risk_level: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  contributing_factors: z.array(issue).max(8).refine(v => new Set(v).size === v.length),
  recommended_actions: z.array(text).max(8),
}).strict();
const endpoints = { validate: compatibility, 'denial-risk': risk };

function project(current, indicators) {
  const { approvedItems, encounter } = current;
  return {
    schema_version: '1.0',
    place_of_service: encounter.placeOfService,
    diagnoses: approvedItems.filter(p => p.codeType === 'ICD10').map(p => p.code),
    procedures: approvedItems.filter(p => p.codeType !== 'ICD10')
      .map(p => ({ code_type: p.codeType, code: p.code, units: p.units, modifiers: p.modifiers })),
    plan_auth_required: encounter.plan.authRequired,
    review_complete: !current.pendingReview,
    has_medical_record: indicators.has_medical_record,
    rates_complete: indicators.rates_complete,
  };
}

const unavailable = reason => ({ status: 'UNAVAILABLE', reason });

async function infer(task, claim) {
  if (!env.ML_API_URL || !env.ML_SERVICE_TOKEN) return unavailable('NOT_CONFIGURED');
  const input = claimSchema.safeParse(claim);
  if (!input.success) return unavailable('UNSUPPORTED_INPUT');
  const url = new URL(`/v1/${task}`, env.ML_API_URL);
  let response;
  try {
    response = await axios.post(url.href, input.data, {
      headers: { Authorization: `Bearer ${env.ML_SERVICE_TOKEN}`, 'Content-Type': 'application/json' },
      timeout: env.ML_API_TIMEOUT_MS, signal: AbortSignal.timeout(env.ML_API_TIMEOUT_MS),
      proxy: false, maxRedirects: 0, maxContentLength: 65536,
    });
  } catch (err) {
    // Axios errors contain the bearer header and request body. Never log or propagate them.
    const status = err.response?.status;
    if (status === 401 || status === 403 || err.response?.data?.code === 'AUTH_NOT_CONFIGURED') {
      return unavailable('AUTH_FAILED');
    }
    if (status === 422) return unavailable('INVALID_REQUEST');
    if (status === 503 && err.response?.data?.code === 'MODEL_NOT_READY') return unavailable('MODEL_NOT_READY');
    if (['ECONNABORTED', 'ETIMEDOUT', 'ERR_CANCELED'].includes(err.code)) return unavailable('TIMEOUT');
    return unavailable('SERVICE_UNAVAILABLE');
  }
  const output = endpoints[task].safeParse(response?.data);
  if (response?.status !== 200 || !output.success ||
      JSON.stringify(output.data).includes(env.ML_SERVICE_TOKEN)) return unavailable('INVALID_RESPONSE');
  return { status: 'AVAILABLE', ...output.data };
}

const failed = z.object({ status: z.literal('UNAVAILABLE'), reason: z.string().min(1) }).strict();
const available = schema => schema.extend({ status: z.literal('AVAILABLE') });
const evidenceSchema = z.object({
  version: z.literal(1),
  mode: z.enum(['RULE_ONLY', 'RULES_AND_ML']),
  indicators: z.object({ has_medical_record: z.boolean(), rates_complete: z.boolean().nullable() }).strict(),
  compatibility: z.union([available(compatibility), failed]),
  risk: z.union([available(risk), failed, z.object({ status: z.literal('PENDING') }).strict()]),
  reviewedBy: z.number().int().positive().nullable(),
}).strict().refine(e => (e.mode === 'RULE_ONLY') === (e.compatibility.status === 'UNAVAILABLE'));

function needsReview(evidence) {
  return evidence.reviewedBy === null && (
    evidence.mode === 'RULE_ONLY' || evidence.compatibility.findings.length > 0 ||
    evidence.risk.status !== 'AVAILABLE' || evidence.risk.risk_level !== 'LOW'
  );
}

module.exports = { infer, project, evidenceSchema, needsReview };
