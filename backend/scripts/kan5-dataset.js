const fs = require('node:fs');
const path = require('node:path');
const { SYSTEM_PROMPT, resultSchema, analyze, llmConfig, isGroq, isTransientAvailability } = require('../src/modules/coding/llm.service');
const cases = fs.readFileSync(path.join(__dirname, '../data/kan5/cases.jsonl'), 'utf8').trim().split('\n').map(key => JSON.parse(key));
const kinds = ['icd10', 'cpt', 'hcpcs'];
function verify() {
  const ids = new Set(), notes = new Set();
  for (const row of cases) {
    if (ids.has(row.id) || notes.has(row.note) || !['train','test'].includes(row.split)) throw Error('Duplicate or invalid dataset row');
    ids.add(row.id); notes.add(row.note);
    resultSchema.parse(row.expected);
    for (const kind of kinds) for (const item of row.expected[kind]) {
      if (!row.note.includes(item.supportingText)) throw Error('Missing reference evidence: ' + row.id);
    }
  }
}
function keys(output) {
  return kinds.flatMap(kind => output[kind].map(item => JSON.stringify([kind,item.code,item.units,[...(item.modifiers || [])].sort()]))).sort();
}
function score(expected, actual, note) {
  return JSON.stringify(keys(expected)) === JSON.stringify(keys(actual)) &&
    kinds.every(kind => actual[kind].every(item => note.includes(item.supportingText)));
}
function evaluationDelay(config, value = process.env.MEDCODE_EVAL_DELAY_MS) {
  const delay = value === undefined ? (isGroq(config) ? 30000 : 0) : Number(value);
  if (!Number.isSafeInteger(delay) || delay < 0 || delay > 300000) throw Error('Invalid MEDCODE_EVAL_DELAY_MS (0–300000)');
  return delay;
}
function stopReason(error) {
  if (error.code === 'LLM_RATE_LIMITED') return 'provider quota reached';
  if (['LLM_NOT_CONFIGURED','LLM_CONFIGURATION_ERROR'].includes(error.code) ||
      [400,401,403,404].includes(error.upstreamStatus)) return 'provider configuration or request rejected';
  return null;
}
function failureDetails(error) {
  return { error: error.code || 'REQUEST_FAILED', upstreamStatus: error.upstreamStatus, transport: error.transport };
}
async function main() {
  if (process.env.MEDCODE_EVAL_PRIVATE_ENV !== '1') {
    require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });
  }
  verify();
  const mode = process.argv[2] || 'verify';
  const train = cases.filter(row=>row.split==='train'), test = cases.filter(row=>row.split==='test');
  if (mode === 'verify') { console.log({train:train.length,test:test.length,valid:true}); return; }
  if (mode === 'export') {
    const file = process.argv[3];
    if (!file) throw Error('Supply output path for training JSONL (training split only)');
    fs.writeFileSync(file, train.map(row=>JSON.stringify({messages:[{role:'system',content:SYSTEM_PROMPT},{role:'user',content:row.note},{role:'assistant',content:JSON.stringify(row.expected)}]})).join('\n')+'\n', {flag:'wx'});
    console.log('Exported '+train.length+' synthetic training examples; held-out test data excluded.'); return;
  }
  if (mode !== 'evaluate') throw Error('Use verify, export, or evaluate');
  const config = llmConfig(), {model} = config;
  const delay = evaluationDelay(config);
  // Continue an interrupted, paced evaluation without repeating completed calls.
  // A suffix has no independent passing score; keep the original per-case log.
  const after = process.argv.find(arg => arg.startsWith('--after='))?.slice(8);
  const start = after === undefined ? 0 : test.findIndex(row => row.id === after) + 1;
  if (after !== undefined && (!start || start >= test.length)) throw Error('Invalid continuation case');
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  let correct=0, codesCorrect=0, errors=0, evaluated=0;
  let firstAttemptEvaluated=0, firstAttemptCorrect=0, firstAttemptCodesCorrect=0, firstAttemptErrors=0;
  let retries=0, retriesRecovered=0;
  const summary = extra => console.log(JSON.stringify({
    model, ...extra, firstAttemptCorrect, firstAttemptCodesCorrect, firstAttemptErrors,
    firstAttemptEvaluated, retries, retriesRecovered, correct, codesCorrect, errors, evaluated,
    total: test.length, retryPolicy: 'at most 1 retry for transient availability failures',
  }));
  for (const row of test.slice(start)) {
    if (evaluated && delay) await wait(delay);
    let output, firstFailure = null;
    try {
      ({output} = await analyze(row.note, { allowFallback: false, retry: false }));
      firstAttemptEvaluated++;
    } catch (error) {
      firstFailure = failureDetails(error);
      firstAttemptErrors++;
      const reason = stopReason(error);
      if (reason) {
        console.log(JSON.stringify({id:row.id,match:false,firstAttempt:firstFailure}));
        summary({status:'incomplete',reason,blockedCase:row.id});
        process.exitCode=1; return;
      }
      if (!isTransientAvailability(error)) {
        console.log(JSON.stringify({id:row.id,match:false,...firstFailure}));
        evaluated++; errors++; continue;
      }
      retries++;
      if (delay) await wait(delay);
      try {
        ({output} = await analyze(row.note, { allowFallback: false, retry: false }));
        retriesRecovered++;
      } catch (retryError) {
        const finalFailure = failureDetails(retryError);
        console.log(JSON.stringify({id:row.id,match:false,...finalFailure,retryUsed:true,firstAttempt:firstFailure}));
        const reasonAfterRetry = stopReason(retryError);
        if (reasonAfterRetry) {
          summary({status:'incomplete',reason:reasonAfterRetry,blockedCase:row.id});
          process.exitCode=1; return;
        }
        evaluated++; errors++; continue;
      }
    }
    const match=score(row.expected,output,row.note);
    const codesMatch=JSON.stringify(keys(row.expected)) === JSON.stringify(keys(output));
    if (!firstFailure) {
      if (match) firstAttemptCorrect++;
      if (codesMatch) firstAttemptCodesCorrect++;
    }
    if (match) correct++;
    if (codesMatch) codesCorrect++;
    const details = !match && process.argv.includes('--details')
      ? { expected: keys(row.expected).map(key => JSON.parse(key)), predicted: keys(output).map(key => JSON.parse(key)),
          unsupportedEvidence: kinds.flatMap(kind => output[kind].filter(item => !row.note.includes(item.supportingText)).map(item => ({kind,code:item.code}))) }
      : {};
    console.log(JSON.stringify({id:row.id,match,...details,...(firstFailure ? {firstAttempt:firstFailure,retryUsed:true} : {})}));
    evaluated++;
  }
  if (start) {
    summary({status:'segment',after});
    return;
  }
  const accuracy=correct/test.length;
  summary({
    metric:'case-exact code/type/units/modifiers + verbatim evidence',
    codeAccuracy:codesCorrect/test.length,
    firstAttemptAccuracy:firstAttemptCorrect/test.length,
    firstAttemptCodeAccuracy:firstAttemptCodesCorrect/test.length,
    accuracy, passed:accuracy>0.8 && errors===0,
  });
  if (accuracy<=0.8 || errors) process.exitCode=1;
}
if(require.main===module) main().catch(error=>{console.error(error.code || error.message);process.exitCode=1;});
module.exports={main,verify,score,cases,evaluationDelay,stopReason,failureDetails};
