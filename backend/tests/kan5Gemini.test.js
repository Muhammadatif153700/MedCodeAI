const { analyze, analyzePdf, llmConfig } = require('../src/modules/coding/llm.service');
const originalEnv = process.env;
const originalFetch = global.fetch;
const sample = {clinical:{diagnoses:[],procedures:[],medications:[],summary:'No evidence'},icd10:[],cpt:[],hcpcs:[]};
const gemini = {ok:true,json:async()=>({candidates:[{content:{parts:[{thought:true,text:'internal'},{text:JSON.stringify(sample)}]}}]})};
const ollama = {ok:true,json:async()=>({message:{content:JSON.stringify(sample)}})};
beforeEach(()=>{
  process.env={...originalEnv, MEDCODE_LLM_PROVIDER:'gemini',MEDCODE_LLM_MODEL:'gemini-test',MEDCODE_LLM_API_KEY:'fake-gemini-key'};
  delete process.env.MEDCODE_LLM_FALLBACK_MODEL;
  global.fetch=jest.fn().mockResolvedValue(gemini);
});
afterEach(()=>{process.env=originalEnv;global.fetch=originalFetch;});
test('Gemini generates structured JSON with native API without leaking key in URL',async()=>{
  const result=await analyze('Synthetic clinical record');
  expect(result.model).toBe('gemini-test');
  const [url,options]=global.fetch.mock.calls[0];
  expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent');
  expect(options.headers['x-goog-api-key']).toBe('fake-gemini-key');
  expect(options.redirect).toBe('error');
  expect(JSON.parse(options.body)).toMatchObject({contents:[{role:'user',parts:[{text:'Synthetic clinical record'}]}],generationConfig:{responseMimeType:'application/json'}});
});
test('Gemini native PDF is inline data',async()=>{
  const pdf=Buffer.from('%PDF-1.4 synthetic');
  await analyzePdf(pdf);
  const body=JSON.parse(global.fetch.mock.calls[0][1].body);
  expect(body.contents[0].parts[0].inlineData).toEqual({mimeType:'application/pdf',data:pdf.toString('base64')});
});
test('quota exhaustion returns a typed error without rotating keys',async()=>{
  global.fetch.mockResolvedValueOnce({ok:false,status:429});
  await expect(analyze('Synthetic record')).rejects.toMatchObject({code:'LLM_RATE_LIMITED'});
  expect(global.fetch).toHaveBeenCalledTimes(1);
});
test('quota exhaustion falls back to local CPU model only, no Gemini credentials forwarded',async()=>{
  process.env.MEDCODE_LLM_FALLBACK_MODEL='qwen2.5:3b';
  global.fetch.mockResolvedValueOnce({ok:false,status:429}).mockResolvedValueOnce(ollama);
  const result=await analyze('Synthetic record');
  expect(result.model).toBe('qwen2.5:3b');
  expect(global.fetch).toHaveBeenCalledTimes(2);
  const [url,options]=global.fetch.mock.calls[1];
  expect(url).toBe('http://127.0.0.1:11434/api/chat');
  expect(options.headers).not.toHaveProperty('authorization');
  expect(options.headers).not.toHaveProperty('x-goog-api-key');
  const payload=JSON.parse(options.body);
  expect(payload.stream).toBe(false);
  expect(payload.format.required).toEqual(['clinical','icd10','cpt','hcpcs']);
  expect(payload.format.properties.icd10.items.required).not.toContain('modifiers');
  expect(payload.format.properties.cpt.items.required).toContain('modifiers');
  expect(payload.options.temperature).toBe(0);
});
test('evaluation disables automatic fallback',async()=>{
  process.env.MEDCODE_LLM_FALLBACK_MODEL='qwen2.5:3b';
  global.fetch.mockResolvedValueOnce({ok:false,status:429});
  await expect(analyze('Synthetic record',{allowFallback:false})).rejects.toMatchObject({code:'LLM_RATE_LIMITED'});
  expect(global.fetch).toHaveBeenCalledTimes(1);
});
test('invalid Gemini credentials do not trigger fallback',async()=>{
  process.env.MEDCODE_LLM_FALLBACK_MODEL='qwen2.5:3b';
  global.fetch.mockResolvedValueOnce({ok:false,status:401});
  await expect(analyze('Synthetic record')).rejects.toMatchObject({code:'LLM_UPSTREAM_ERROR'});
  expect(global.fetch).toHaveBeenCalledTimes(1);
});
test('local provider is loopback-only and needs no key; rejects PDF',async()=>{
  process.env.MEDCODE_LLM_PROVIDER='ollama';
  delete process.env.MEDCODE_LLM_MODEL;
  delete process.env.MEDCODE_LLM_API_KEY;
  expect(llmConfig()).toMatchObject({model:'qwen2.5:3b',endpoint:'http://127.0.0.1:11434/api/chat'});
  global.fetch.mockResolvedValueOnce(ollama);
  await expect(analyze('Synthetic record')).resolves.toMatchObject({model:'qwen2.5:3b'});
  await expect(analyzePdf(Buffer.from('%PDF-1.4 synthetic'))).rejects.toMatchObject({code:'LLM_PDF_UNSUPPORTED'});
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test('structured local transport still rejects malformed or unsupported output schema',async()=>{
  process.env.MEDCODE_LLM_PROVIDER='ollama';
  process.env.MEDCODE_LLM_MODEL='qwen2.5:3b';
  global.fetch.mockResolvedValueOnce({ok:true,json:async()=>({message:{content:'{"icd10":[]}'}})});
  await expect(analyze('Synthetic record')).rejects.toMatchObject({code:'LLM_INVALID_RESPONSE'});
});
