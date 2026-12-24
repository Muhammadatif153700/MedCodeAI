const mockPrisma = {
  encounter: { findUnique: jest.fn(), updateMany: jest.fn() },
  medicalRecord: { updateMany: jest.fn(), update: jest.fn() },
  aiAnalysis: { create: jest.fn(), update: jest.fn(), findMany: jest.fn() },
  codingSuggestion: { findUnique: jest.fn(), updateMany: jest.fn(), findMany: jest.fn(), count: jest.fn() },
  suggestionModifier: { updateMany: jest.fn(), findFirst: jest.fn() },
  icd10Code: { findUnique: jest.fn() }, cptCode: { findUnique: jest.fn() },
  hcpcsCode: { findUnique: jest.fn() }, modifier: { findUnique: jest.fn() },
  $transaction: jest.fn(),
};
jest.mock('../src/config/prisma', () => ({ prisma: mockPrisma }));
jest.mock('../src/modules/audit', () => ({
  AuditService: { log: jest.fn().mockResolvedValue({ id: 1 }) },
  AUDIT_ACTIONS: {
    AI_ANALYSIS_STARTED:'AI_ANALYSIS_STARTED', AI_ANALYSIS_COMPLETED:'AI_ANALYSIS_COMPLETED',
    AI_ANALYSIS_FAILED:'AI_ANALYSIS_FAILED', CODING_SUGGESTION_ACCEPTED:'CODING_SUGGESTION_ACCEPTED',
    CODING_SUGGESTION_EDITED:'CODING_SUGGESTION_EDITED', CODING_SUGGESTION_REJECTED:'CODING_SUGGESTION_REJECTED',
  },
  AUDIT_ENTITIES: { AI_ANALYSIS:'AI_ANALYSIS',CODING_SUGGESTION:'CODING_SUGGESTION' },
}));
jest.mock('../src/modules/records/records.service', () => ({
  find: jest.fn(), download: jest.fn(),
}));
jest.mock('../src/modules/coding/llm.service', () => ({ analyze: jest.fn(), analyzePdf: jest.fn() }));
jest.mock('../src/modules/encounters/encounter.service', () => ({startCoding: jest.fn().mockResolvedValue({})}));
const records = require('../src/modules/records/records.service');
const llm = require('../src/modules/coding/llm.service');
const coding = require('../src/modules/coding/coding.service');
const { AuditService } = require('../src/modules/audit');
const actor = { id: 7, role: 'CODER' };
const note = 'Patient diagnosed with hypertension. Office visit documented.';
const record = { id:1, encounterId:3, fileType:'text/plain', status:'UPLOADED', filePath:'/private/test.txt' };
function setup() {
  records.find.mockResolvedValue({ ...record });
  records.download.mockResolvedValue({ bytes:Buffer.from(note),record:{...record} });
  mockPrisma.encounter.findUnique.mockResolvedValue({ id:3, status:'OPEN' });
  mockPrisma.medicalRecord.updateMany.mockResolvedValue({ count:1 });
  mockPrisma.icd10Code.findUnique.mockImplementation(({where}) => where.code === 'I10' ? {code:'I10',description:'Essential hypertension'} : null);
  mockPrisma.cptCode.findUnique.mockResolvedValue(null);
  mockPrisma.hcpcsCode.findUnique.mockResolvedValue(null);
  mockPrisma.modifier.findUnique.mockResolvedValue(null);
  mockPrisma.aiAnalysis.create.mockResolvedValue({id:4,recordId:1});
  mockPrisma.aiAnalysis.update.mockResolvedValue({id:4,status:'ANALYZED',codingSuggestions:[]});
  mockPrisma.medicalRecord.update.mockResolvedValue({});
  mockPrisma.encounter.updateMany.mockResolvedValue({count:1});
  mockPrisma.$transaction.mockImplementation(async work=>work(mockPrisma));
  llm.analyze.mockResolvedValue({model:'test-model',output:{
    clinical:{diagnoses:['hypertension'],procedures:[],medications:[],summary:'Hypertension.'},
    icd10:[{code:'I10',description:'Wrong AI description',supportingText:'diagnosed with hypertension',reason:'Documented',units:1}],
    cpt:[],hcpcs:[],
  }});
}
beforeEach(()=>{jest.resetAllMocks();setup();AuditService.log.mockResolvedValue({id:1});});
describe('KAN-5 AI processing and review service',()=>{
  test('extracts notes and persists only library-validated codes',async()=>{
    const result=await coding.run(1,actor,'127.0.0.1');
    expect(result.status).toBe('ANALYZED');
    const save=mockPrisma.aiAnalysis.update.mock.calls[0][0];
    expect(save.data.codingSuggestions.create).toEqual([
      expect.objectContaining({codeType:'ICD10',icd10Code:'I10',description:'Essential hypertension'}),
    ]);
    expect(mockPrisma.medicalRecord.update).toHaveBeenCalledWith({where:{id:1},data:{status:'ANALYZED'}});
    expect(AuditService.log).toHaveBeenCalledWith(expect.objectContaining({action:'AI_ANALYSIS_COMPLETED'}),{tx:mockPrisma});
  });
  test('filters hallucinated or unsupported codes',async()=>{
    llm.analyze.mockResolvedValue({model:'model',output:{
      clinical:{diagnoses:[],procedures:[],medications:[],summary:''},
      icd10:[{code:'INVALID',description:'Wrong',supportingText:'documented',reason:'N/A',units:1}],
      cpt:[],hcpcs:[],
    }});
    await coding.run(1,actor,null);
    expect(mockPrisma.aiAnalysis.update.mock.calls[0][0].data.codingSuggestions.create).toEqual([]);
  });
  test('refuses analysis while another analysis is in progress',async()=>{
    records.find.mockResolvedValue({...record,status:'ANALYZING'});
    await expect(coding.run(1,actor,null)).rejects.toMatchObject({code:'ANALYSIS_IN_PROGRESS',statusCode:409});
  });
  test('refuses successful duplicate analysis',async()=>{
    records.find.mockResolvedValue({...record,status:'ANALYZED'});
    await expect(coding.run(1,actor,null)).rejects.toMatchObject({code:'ALREADY_ANALYZED'});
    expect(llm.analyze).not.toHaveBeenCalled();
  });
  test('keeps record and encounter suggestion filters together',async()=>{
    mockPrisma.$transaction.mockResolvedValueOnce([[],0]);
    await coding.listSuggestions({recordId:1,encounterId:3});
    expect(mockPrisma.codingSuggestion.findMany).toHaveBeenCalledWith(expect.objectContaining({where:{analysis:{recordId:1,record:{encounterId:3}}}}));
  });
  test('routes PDF records through the multimodal provider',async()=>{
    records.find.mockResolvedValue({...record,fileType:'application/pdf'});
    const pdf=Buffer.from('%PDF-1.4 synthetic test');
    records.download.mockResolvedValue({bytes:pdf,record:{...record,fileType:'application/pdf'}});
    llm.analyzePdf.mockResolvedValue({model:'pdf-model',output:{clinical:{diagnoses:[],procedures:[],medications:[],summary:''},icd10:[],cpt:[],hcpcs:[]}});
    await coding.run(1,actor,null);
    expect(llm.analyzePdf).toHaveBeenCalledWith(pdf);
  });
  test('PDF text evidence is checked before storing a known code', async () => {
    records.find.mockResolvedValue({ ...record, fileType: 'application/pdf' });
    llm.analyzePdf.mockResolvedValue({ ...await llm.analyze(), sourceText: 'A different synthetic note.' });
    await coding.run(1, actor, null);
    expect(mockPrisma.aiAnalysis.update.mock.calls[0][0].data.codingSuggestions.create).toEqual([]);
  });
  test('marks an LLM failure as failed and records an audit event',async()=>{
    llm.analyze.mockRejectedValue(new Error('service offline'));
    await expect(coding.run(1,actor,null)).rejects.toThrow('service offline');
    expect(mockPrisma.aiAnalysis.update).toHaveBeenCalledWith({where:{id:4},data:{status:'FAILED'}});
    expect(mockPrisma.medicalRecord.update).toHaveBeenCalledWith({where:{id:1},data:{status:'FAILED'}});
  });
  test('returns paginated coding suggestions',async()=>{
    mockPrisma.$transaction.mockResolvedValueOnce([[{id:1}],1]);
    const res=await coding.listSuggestions({page:1,limit:10,encounterId:3});
    expect(res.meta.total).toBe(1);
    expect(mockPrisma.codingSuggestion.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where:{analysis:{record:{encounterId:3}}},take:10,
    }));
  });
  test('reviewer accepts a suggestion and persists audit trail',async()=>{
    mockPrisma.codingSuggestion.findUnique.mockResolvedValue({
      id:8, codeType:'ICD10', reviewStatus:'SUGGESTED', analysis:{record:{encounterId:3}},
    });
    mockPrisma.encounter.findUnique.mockResolvedValue({status:'CODING_IN_PROGRESS'});
    mockPrisma.codingSuggestion.updateMany.mockResolvedValue({count:1});
    const result=await coding.review(8,{status:'ACCEPTED'},actor,null);
    expect(result.reviewStatus).toBe('SUGGESTED'); // mock is unchanged; assert update instead
    expect(mockPrisma.codingSuggestion.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where:{id:8,reviewStatus:'SUGGESTED'},
      data:expect.objectContaining({reviewStatus:'ACCEPTED',reviewedBy:7}),
    }));
  });
  test('rejects editing to code missing from library',async()=>{
    mockPrisma.codingSuggestion.findUnique.mockResolvedValue({
      id:8,codeType:'ICD10',reviewStatus:'SUGGESTED',analysis:{record:{encounterId:3}},
    });
    mockPrisma.encounter.findUnique.mockResolvedValue({status:'CODING_IN_PROGRESS'});
    mockPrisma.icd10Code.findUnique.mockResolvedValue(null);
    await expect(coding.review(8,{status:'EDITED',code:'BAD'},actor,null))
      .rejects.toMatchObject({code:'INVALID_CODE',statusCode:422});
  });
});
