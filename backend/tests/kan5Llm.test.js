const { analyze, analyzePdf, llmConfig } = require('../src/modules/coding/llm.service');
const originalFetch = global.fetch;
const originalApiKey = process.env.MEDCODE_LLM_API_KEY;
const sample = {
  clinical:{diagnoses:[],procedures:[],medications:[],summary:'No evidence'},
  icd10:[],cpt:[],hcpcs:[],
};
beforeEach(()=>{
  process.env.MEDCODE_LLM_API_KEY = 'synthetic-test-key';
  delete process.env.MEDCODE_LLM_URL;
  process.env.MEDCODE_LLM_MODEL='gpt-4o-mini';
  global.fetch=jest.fn().mockResolvedValue({
    ok:true, json:jest.fn().mockResolvedValue({
      choices:[{message:{content:JSON.stringify(sample)}}],
    }),
  });
});
afterEach(()=>{
  global.fetch=originalFetch;
  if (originalApiKey === undefined) delete process.env.MEDCODE_LLM_API_KEY;
  else process.env.MEDCODE_LLM_API_KEY=originalApiKey;
  delete process.env.MEDCODE_LLM_MODEL;
});
describe('KAN-24/25 external LLM transport contract',()=>{
  test('validates configured endpoint and model',()=>{
    expect(llmConfig()).toMatchObject({model:'gpt-4o-mini'});
  });
  test('sends synthetic text with an authorized JSON chat completion request',async()=>{
    const result=await analyze('Synthetic patient with hypertension');
    expect(result.output.clinical.summary).toBe('No evidence');
    const [url,options]=global.fetch.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(options.headers.authorization).toBe('Bearer synthetic-test-key');
    expect(JSON.parse(options.body).response_format).toEqual({type:'json_object'});
  });
  test('sends PDF as a PDF file input with no filesystem URL',async()=>{
    const pdf=Buffer.from('%PDF-1.4 fake test payload');
    await analyzePdf(pdf);
    const body=JSON.parse(global.fetch.mock.calls[0][1].body);
    const part=body.messages[1].content[0];
    expect(part.type).toBe('file');
    expect(part.file.filename).toBe('medical-record.pdf');
    expect(part.file.file_data).toBe('data:application/pdf;base64,'+pdf.toString('base64'));
  });
  test('rejects malformed PDF before any remote API call',async()=>{
    await expect(analyzePdf(Buffer.from('not a pdf'))).rejects.toMatchObject({code:'INVALID_PDF'});
    expect(global.fetch).not.toHaveBeenCalled();
  });
  test('does not return malformed upstream AI output',async()=>{
    global.fetch.mockResolvedValueOnce({
      ok:true, json:async()=>({choices:[{message:{content:'{}'}}]}),
    });
    await expect(analyze('Synthetic note')).rejects.toMatchObject({code:'LLM_INVALID_RESPONSE',statusCode:502});
  });
  test('does not expose upstream error body or credentials',async()=>{
    global.fetch.mockResolvedValueOnce({ok:false,status:401});
    await expect(analyze('Synthetic note')).rejects.toMatchObject({code:'LLM_UPSTREAM_ERROR',statusCode:502});
  });
  test('returns retryable error on unavailable upstream service',async()=>{
    global.fetch.mockRejectedValueOnce(new Error('socket closed'));
    await expect(analyze('Synthetic note')).rejects.toMatchObject({code:'LLM_UNAVAILABLE',statusCode:503});
  });
  test('rejects invalid text before network',async()=>{
    await expect(analyze('')).rejects.toMatchObject({code:'INVALID_CLINICAL_TEXT'});
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

test('Groq GPT-OSS uses strict schema without changing other providers', async()=>{
  process.env.MEDCODE_LLM_URL='https://api.groq.com/openai/v1/chat/completions';
  process.env.MEDCODE_LLM_MODEL='openai/gpt-oss-120b';
  try {
    await analyze('Synthetic note');
    const body=JSON.parse(global.fetch.mock.calls[0][1].body);
    const format=body.response_format;
    expect(format).toMatchObject({type:'json_schema',json_schema:{strict:true}});
    expect(body.messages[0].content).toContain('Illustrative synthetic training examples');
    expect(body.messages[0].content).toContain('CPT 73562');
    expect(JSON.parse(body.messages[1].content)).toEqual([{id:1,text:'Synthetic note'}]);
    const schema=format.json_schema.schema;
    expect(schema.required).toEqual(['clinical','icd10','cpt','hcpcs']);
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.clinical.required).toEqual(
      expect.arrayContaining(['symptoms', 'services', 'durations', 'terminology'])
    );
    expect(schema.properties.icd10.items.required).not.toContain('modifiers');
    expect(schema.properties.cpt.items.required).toContain('modifiers');
    expect(schema.properties.cpt.items.properties.evidenceIndex).toEqual({type:'integer'});
    expect(schema.properties.cpt.items.properties).not.toHaveProperty('supportingText');
    expect(schema.properties.cpt.items.required).toContain('evidenceIndex');
    expect(JSON.stringify(schema)).not.toContain('Synthetic note');
    const raw=structuredClone(sample);
    Object.assign(raw.clinical, {
      symptoms: ['knee pain'],
      services: ['radiograph'],
      durations: ['pain for three days'],
      terminology: ['ROM'],
    });
    raw.cpt=[{code:'12345',description:'Synthetic procedure',reason:'Documented',units:1,modifiers:[],evidenceIndex:2}];
    global.fetch.mockResolvedValueOnce({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(raw)}}]})});
    const grounded=await analyze('Synthetic note. Procedure performed. Radiograph completed. Knee pain for three days; ROM documented.');
    expect(grounded.output.clinical).toEqual(raw.clinical);
    expect(grounded.output.cpt[0].supportingText).toBe('Procedure performed.');
    expect(grounded.output.cpt[0]).not.toHaveProperty('evidenceIndex');
    raw.cpt[0].evidenceIndex=9;
    global.fetch.mockResolvedValueOnce({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(raw)}}]})});
    await expect(analyze('Synthetic note. Procedure performed.')).rejects.toMatchObject({code:'LLM_INVALID_RESPONSE'});
    global.fetch.mockResolvedValueOnce({ok:true,json:async()=>({choices:[{message:{content:'{}'}}]})});
    await expect(analyze('Synthetic note')).rejects.toMatchObject({code:'LLM_INVALID_RESPONSE'});
  } finally { delete process.env.MEDCODE_LLM_URL; }
});
test('upstream access failure exposes only safe HTTP status for evaluator', async()=>{
  global.fetch.mockResolvedValueOnce({ok:false,status:403});
  await expect(analyze('Synthetic note')).rejects.toMatchObject({code:'LLM_UPSTREAM_ERROR',upstreamStatus:403});
});


test('source grounding preserves literal sentence excerpts and rejects invalid references',()=>{
  const {sourceExcerpts,resolveEvidence}=require('../src/modules/coding/llm.service');
  const note='Synthetic note. Right-side study performed; no other service.\nFollow-up scheduled.';
  const excerpts=sourceExcerpts(note);
  expect(excerpts).toEqual(['Synthetic note.','Right-side study performed; no other service.','Follow-up scheduled.']);
  expect(excerpts.every(s=>note.includes(s))).toBe(true);
  expect(sourceExcerpts('Another note.')).toEqual(['Another note.']);
  expect(sourceExcerpts('x'.repeat(8001))).toBeNull();
  expect(sourceExcerpts([{type:'file'}])).toBeNull();
  expect(()=>resolveEvidence({icd10:[{evidenceIndex:1,supportingText:'invented'}],cpt:[],hcpcs:[]},excerpts)).toThrow();
  expect(()=>resolveEvidence({icd10:[{evidenceIndex:0}],cpt:[],hcpcs:[]},excerpts)).toThrow();
});
