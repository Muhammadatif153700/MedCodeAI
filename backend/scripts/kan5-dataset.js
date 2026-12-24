const fs = require('node:fs');
const path = require('node:path');
const { SYSTEM_PROMPT, resultSchema, analyze, llmConfig, isGroq } = require('../src/modules/coding/llm.service');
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
  let correct=0, codesCorrect=0, errors=0, evaluated=0;
  for (const row of test.slice(start)) {
    if (evaluated && delay) await new Promise(resolve => setTimeout(resolve, delay));
    try {
      const {output}=await analyze(row.note, { allowFallback: false, retry: false });
      const match=score(row.expected,output,row.note);
      if (match) correct++;
      if (JSON.stringify(keys(row.expected)) === JSON.stringify(keys(output))) codesCorrect++;
      const details = !match && process.argv.includes('--details')
        ? { expected: keys(row.expected).map(key => JSON.parse(key)), predicted: keys(output).map(key => JSON.parse(key)),
            unsupportedEvidence: kinds.flatMap(kind => output[kind].filter(item => !row.note.includes(item.supportingText)).map(item => ({kind,code:item.code}))) }
        : {};
      console.log(JSON.stringify({id:row.id,match,...details}));
      evaluated++;
    } catch (error) {
      console.log(JSON.stringify({id:row.id,match:false,error:error.code || 'REQUEST_FAILED',upstreamStatus:error.upstreamStatus,transport:error.transport}));
      const reason = stopReason(error);
      if (reason) {
        console.log(JSON.stringify({model, status:'incomplete', reason, correct, codesCorrect, total:test.length, evaluated, errors, blockedCase:row.id}));
        process.exitCode=1; return;
      }
      evaluated++;
      errors++;
    }
  }
  if (start) {
    console.log(JSON.stringify({model,status:'segment',after,evaluated,correct,codesCorrect,errors,total:test.length}));
    return;
  }
  const accuracy=correct/test.length;
  console.log(JSON.stringify({model,metric:'case-exact code/type/units/modifiers + verbatim evidence',correct,codesCorrect,codeAccuracy:codesCorrect/test.length,total:test.length,errors,accuracy,passed:accuracy>0.8 && errors===0}));
  if (accuracy<=0.8 || errors) process.exitCode=1;
}
if(require.main===module) main().catch(error=>{console.error(error.code || error.message);process.exitCode=1;});
module.exports={verify,score,cases,evaluationDelay,stopReason};
