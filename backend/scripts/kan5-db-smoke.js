// Disposable local PostgreSQL only. The existing Neon guard and teammate suites remain untouched.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { cases } = require('./kan5-dataset');
function guard() {
  for (const key of ['DATABASE_URL','DIRECT_URL']) {
    const url = new URL(process.env[key]);
    assert(['localhost','127.0.0.1','[::1]'].includes(url.hostname) && url.pathname === '/medcodeai_kan5_test', 'Use disposable local medcodeai_kan5_test only');
  }
  assert.equal(process.env.NODE_ENV,'test');
}
async function main() {
  guard();
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'kan5-smoke-'));
  process.env.MEDICAL_UPLOAD_DIR=dir;
  process.env.MEDCODE_LLM_API_KEY='synthetic-mock-key';
  const { prisma, disconnectPrisma }=require('../src/config/prisma');
  const request=require('supertest');
  const app=require('../src/app');
  const bcrypt=require('bcryptjs');
  const tag='kan5-'+Date.now();
  const cleanup={userIds:[],patientIds:[],encounterIds:[],providerIds:[],payerIds:[],planIds:[]};
  const pass='SyntheticPassword#123';
  let count=0;
  function check(condition,message){assert(condition,message);count++;console.log('PASS '+message);}
  async function api(method,url,token,body,status) {
    let req=request(app)[method]('/api/v1'+url);
    if(token) req=req.set('Authorization','Bearer '+token);
    if(body) req=req.send(body);
    const res=await req;
    assert.equal(res.status,status,method+' '+url+' '+JSON.stringify(res.body));
    return res.body;
  }
  async function actor(role) {
    const r=await prisma.role.upsert({where:{name:role},update:{},create:{name:role}});
    const u=await prisma.user.create({data:{name:'Synthetic '+role,email:tag+'-'+role.toLowerCase()+'@example.invalid',passwordHash:await bcrypt.hash(pass,10),roleId:r.id,accountStatus:'APPROVED'}});
    cleanup.userIds.push(u.id);
    return (await api('post','/auth/login',null,{email:u.email,password:pass},200)).data.token;
  }
  try {
    const coder=await actor('CODER'), reviewer=await actor('REVIEWER'), admin=await actor('ADMIN');
    const patient=await prisma.patient.create({data:{name:'Synthetic Patient '+tag,dob:new Date('1980-01-01'),gender:'OTHER',memberId:tag}});
    cleanup.patientIds.push(patient.id);
    const provider=await prisma.provider.create({data:{name:'Synthetic Provider',npi:String(Date.now()).slice(-10),specialty:'General'}});
    cleanup.providerIds.push(provider.id);
    const payer=await prisma.payer.create({data:{name:tag}});cleanup.payerIds.push(payer.id);
    const plan=await prisma.insurancePlan.create({data:{name:'Synthetic plan',payerId:payer.id}});cleanup.planIds.push(plan.id);
    async function encounter(){const e=await prisma.encounter.create({data:{patientId:patient.id,providerId:provider.id,payerId:payer.id,planId:plan.id,encounterDate:new Date('2026-12-01'),placeOfService:'11'}});cleanup.encounterIds.push(e.id);return e.id;}
    const first=await encounter(), second=await encounter();
    const row=cases.find(x=>x.id==='train-17');
    const dx=cases.find(x=>x.id==='train-01');
    const equipment=cases.find(x=>x.id==='train-15');
    const note=[dx.note,row.note,equipment.note].join('\n');
    const output={clinical:{diagnoses:[...dx.expected.clinical.diagnoses],procedures:[...row.expected.clinical.procedures,...equipment.expected.clinical.procedures],medications:[],summary:'Synthetic combined encounter'},icd10:dx.expected.icd10,cpt:row.expected.cpt,hcpcs:equipment.expected.hcpcs};
    for(const [kind,table] of [['icd10','icd10Code'],['cpt','cptCode'],['hcpcs','hcpcsCode']])for(const item of output[kind]){
      await prisma[table].upsert({where:{code:item.code},update:{},create:{code:item.code,description:item.description}});
    }
    await prisma.modifier.upsert({where:{code:'RT'},update:{},create:{code:'RT',description:'Right side'}});
    const body={encounterId:first,fileName:'synthetic.txt',mimeType:'text/plain',contentBase64:Buffer.from(note).toString('base64')};
    await api('post','/records',null,body,401);check(true,'unauthenticated upload denied');
    const id=(await api('post','/records',coder,body,201)).data.record.id;
    check(!!(await prisma.medicalRecord.findUnique({where:{id}})),'upload persists in PostgreSQL');
    const detail=(await api('get','/records/'+id,coder,null,200)).data.record;
    check(!('filePath' in detail),'record metadata hides storage path');
    const download=await request(app).get('/api/v1/records/'+id+'/download').set('Authorization','Bearer '+coder);
    check(download.status===200 && download.text===note,'original record download');
    await api('patch','/records/'+id,coder,{encounterId:second},200);
    check((await api('get','/records?patientId='+patient.id+'&encounterId='+second+'&status=UPLOADED',coder,null,200)).data.some(x=>x.id===id),'record reassignment and combined filters');
    const disposable=(await api('post','/records',coder,body,201)).data.record.id;
    await api('delete','/records/'+disposable,admin,null,200);
    check(!(await prisma.medicalRecord.findUnique({where:{id:disposable}})),'admin delete');
    const oldFetch=global.fetch;
    try {
      global.fetch=async()=>{throw new Error('synthetic outage');};
      await api('post','/coding/records/'+id+'/analyze',coder,null,503);
      check((await prisma.medicalRecord.findUnique({where:{id}})).status==='FAILED','provider failure persisted');
      global.fetch=async()=>({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(output)}}]})});
      const analysis=(await api('post','/coding/records/'+id+'/analyze',coder,null,201)).data.analysis;
      check(analysis.codingSuggestions.length===3 && analysis.extractedJson.diagnoses.length===1,'retry persists clinical extraction and ICD/CPT/HCPCS (mocked provider)');
      check((await prisma.encounter.findUnique({where:{id:second}})).status==='CODING_IN_PROGRESS','existing encounter lifecycle used');
      await api('post','/coding/records/'+id+'/analyze',coder,null,409);
      check(true,'successful analysis cannot produce duplicates');
      const listed=(await api('get','/coding/suggestions?recordId='+id+'&encounterId='+second,coder,null,200)).data;
      check(listed.length===3,'combined suggestion filters');
      const proc=analysis.codingSuggestions.find(x=>x.codeType==='CPT');
      await api('patch','/coding/suggestions/'+proc.id+'/review',coder,{status:'ACCEPTED'},403);
      await api('patch','/coding/suggestions/'+proc.id+'/modifiers/RT/review',reviewer,{status:'ACCEPTED'},200);
      await api('patch','/coding/suggestions/'+proc.id+'/review',reviewer,{status:'ACCEPTED'},200);
      const saved=await prisma.codingSuggestion.findUnique({where:{id:proc.id},include:{modifiers:true}});
      check(saved.reviewStatus==='ACCEPTED' && saved.modifiers[0].reviewStatus==='ACCEPTED','review and modifier approval persisted');
      check(await prisma.auditLog.count({where:{userId:{in:cleanup.userIds}}})>0,'audit logs persisted');
    } finally {global.fetch=oldFetch;}
    console.log(JSON.stringify({passed:count,provider:'mocked',database:'real local PostgreSQL'}));
  } finally {
    await prisma.auditLog.deleteMany({where:{userId:{in:cleanup.userIds}}});
    await prisma.medicalRecord.deleteMany({where:{encounterId:{in:cleanup.encounterIds}}});
    await prisma.encounter.deleteMany({where:{id:{in:cleanup.encounterIds}}});
    await prisma.insurancePlan.deleteMany({where:{id:{in:cleanup.planIds}}});
    await prisma.payer.deleteMany({where:{id:{in:cleanup.payerIds}}});
    await prisma.patient.deleteMany({where:{id:{in:cleanup.patientIds}}});
    await prisma.provider.deleteMany({where:{id:{in:cleanup.providerIds}}});
    await prisma.user.deleteMany({where:{id:{in:cleanup.userIds}}});
    await disconnectPrisma();
    await fs.rm(dir,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
