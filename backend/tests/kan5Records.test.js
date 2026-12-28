const mockFs = {
  mkdir: jest.fn(), writeFile: jest.fn(), unlink: jest.fn(), readFile: jest.fn(),
};
jest.mock('node:fs/promises', () => mockFs);
const mockPrisma = {
  encounter: { findUnique: jest.fn() },
  medicalRecord: {
    create: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn(),
    update: jest.fn(), delete: jest.fn(), deleteMany: jest.fn(),
  },
  medicalRecordBlob: { create: jest.fn(), findUnique: jest.fn() },
  aiAnalysis: { count: jest.fn() },
  $transaction: jest.fn(),
};
jest.mock('../src/config/prisma', () => ({ prisma: mockPrisma }));
jest.mock('../src/config/env', () => ({ env: { MEDICAL_UPLOAD_STORAGE: 'local' } }));
jest.mock('../src/modules/audit', () => ({
  AuditService: { log: jest.fn().mockResolvedValue({id:1}) },
  AUDIT_ACTIONS: {RECORD_UPLOADED:'RECORD_UPLOADED',RECORD_UPDATED:'RECORD_UPDATED',RECORD_DELETED:'RECORD_DELETED'},
  AUDIT_ENTITIES: {MEDICAL_RECORD:'MEDICAL_RECORD'},
}));
const service = require('../src/modules/records/records.service');
const { AuditService } = require('../src/modules/audit');
const { env } = require('../src/config/env');
const user = {id:7};
const content = Buffer.from('Synthetic clinical note only');
const input = { encounterId:3,fileName:'visit.txt',mimeType:'text/plain',contentBase64:content.toString('base64') };
const record = {
  id:9, encounterId:3, uploadedBy:7,filePath:require('node:path').resolve('storage','medical-records','example.txt'),
  fileType:'text/plain',status:'UPLOADED',createdAt:new Date(),
};
beforeEach(()=>{
  jest.resetAllMocks();
  env.MEDICAL_UPLOAD_STORAGE = 'local';
  mockFs.mkdir.mockResolvedValue(undefined);
  mockFs.writeFile.mockResolvedValue(undefined);
  mockFs.unlink.mockResolvedValue(undefined);
  mockFs.readFile.mockResolvedValue(content);
  mockPrisma.encounter.findUnique.mockResolvedValue({id:3,status:'OPEN'});
  mockPrisma.medicalRecord.create.mockResolvedValue(record);
  mockPrisma.medicalRecord.findUnique.mockResolvedValue(record);
  mockPrisma.medicalRecord.count.mockResolvedValue(1);
  mockPrisma.medicalRecord.findMany.mockResolvedValue([record]);
  mockPrisma.medicalRecord.update.mockResolvedValue(record);
  mockPrisma.medicalRecord.delete.mockResolvedValue(record);
  mockPrisma.aiAnalysis.count.mockResolvedValue(0);
  mockPrisma.$transaction.mockImplementation(async value=>Array.isArray(value)?Promise.all(value):value(mockPrisma));
  AuditService.log.mockResolvedValue({});
});

describe('PostgreSQL medical record storage', () => {
  const dbRecord = { ...record, filePath: 'postgres:medical_record_blobs' };

  test('writes bytes in the same transaction as metadata and the upload audit', async () => {
    env.MEDICAL_UPLOAD_STORAGE = 'postgres';
    mockPrisma.medicalRecord.create.mockResolvedValue(dbRecord);
    await expect(service.upload(input, user, null)).resolves.not.toHaveProperty('filePath');
    expect(mockPrisma.medicalRecordBlob.create).toHaveBeenCalledWith({
      data: { recordId: dbRecord.id, content },
    });
    expect(AuditService.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'RECORD_UPLOADED' }), { tx: mockPrisma }
    );
    expect(mockFs.writeFile).not.toHaveBeenCalled();
  });

  test('reads the exact bytes based on the saved record even if the default changes', async () => {
    mockPrisma.medicalRecord.findUnique.mockResolvedValue(dbRecord);
    mockPrisma.medicalRecordBlob.findUnique.mockResolvedValue({ content: new Uint8Array(content) });
    await expect(service.download(dbRecord.id)).resolves.toEqual({ record: dbRecord, bytes: content });
    expect(mockFs.readFile).not.toHaveBeenCalled();
    mockPrisma.medicalRecordBlob.findUnique.mockResolvedValue(null);
    await expect(service.download(dbRecord.id)).rejects.toMatchObject({ code: 'FILE_UNAVAILABLE' });
  });

  test('deletes metadata and audits without touching the filesystem for a database upload', async () => {
    mockPrisma.medicalRecord.findUnique.mockResolvedValue(dbRecord);
    mockPrisma.medicalRecord.deleteMany.mockResolvedValue({ count: 1 });
    await expect(service.remove(dbRecord.id, user, null)).resolves.toBe(true);
    expect(mockPrisma.medicalRecord.deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: dbRecord.id }) })
    );
    expect(mockFs.unlink).not.toHaveBeenCalled();
  });
});
describe('KAN-5 medical record storage service',()=>{
  test('rejects invalid base64 before touching filesystem',async()=>{
    await expect(service.upload({...input,contentBase64:'!!!'},user,null))
      .rejects.toMatchObject({code:'INVALID_FILE'});
    expect(mockFs.writeFile).not.toHaveBeenCalled();
  });
  test('large base64 PDF is bounded without a recursive regular expression', async () => {
    const bytes = Buffer.alloc(10 * 1024 * 1024 + 1);
    bytes.write('%PDF-1.4');
    const upload = data => service.upload({
      ...input, fileName: 'visit.pdf', mimeType: 'application/pdf', contentBase64: data.toString('base64'),
    }, user, null);
    await expect(upload(bytes)).rejects.toMatchObject({ code: 'INVALID_FILE_SIZE' });
    await expect(upload(bytes.subarray(1, 2 * 1024 * 1024))).rejects.toMatchObject({ code: 'INVALID_FILE' });
    await expect(upload(bytes.subarray(0, -1))).resolves.toMatchObject({ id: 9 });
  });
  test('rejects file extension mismatch',async()=>{
    await expect(service.upload({...input,fileName:'visit.pdf'},user,null))
      .rejects.toMatchObject({code:'INVALID_FILE_EXTENSION'});
  });
  test('rejects false PDF magic header',async()=>{
    await expect(service.upload({...input,fileName:'visit.pdf',mimeType:'application/pdf'},user,null))
      .rejects.toMatchObject({code:'INVALID_FILE'});
  });
  test('rejects unknown encounter',async()=>{
    mockPrisma.encounter.findUnique.mockResolvedValue(null);
    await expect(service.upload(input,user,null)).rejects.toMatchObject({code:'ENCOUNTER_NOT_FOUND'});
  });
  test('accepts valid text upload and strips internal filepath from response',async()=>{
    const result=await service.upload(input,user,'127.0.0.1');
    expect(result.id).toBe(9);
    expect(result.filePath).toBeUndefined();
    expect(mockFs.writeFile).toHaveBeenCalledWith(expect.stringMatching(/\.txt$/),content,
      expect.objectContaining({flag:'wx',mode:0o600}));
    expect(AuditService.log).toHaveBeenCalledWith(expect.objectContaining({action:'RECORD_UPLOADED'}),{tx:mockPrisma});
  });
  test('cleans up file if database transaction rejects',async()=>{
    mockPrisma.$transaction.mockRejectedValueOnce(new Error('Database unavailable'));
    await expect(service.upload(input,user,null)).rejects.toThrow('Database unavailable');
    expect(mockFs.unlink).toHaveBeenCalled();
  });
  test('returns only metadata and paginated search results',async()=>{
    expect((await service.get(9)).filePath).toBeUndefined();
    const {items,meta}=await service.list({page:1,limit:10,encounterId:3});
    expect(items[0].filePath).toBeUndefined();
    expect(meta.total).toBe(1);
    expect(mockPrisma.medicalRecord.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where:{encounterId:3},take:10,skip:0,
    }));
  });
  test('forbids deletion of processed records',async()=>{
    mockPrisma.medicalRecord.findUnique.mockResolvedValue({...record,status:'ANALYZED'});
    await expect(service.remove(9,user,null)).rejects.toMatchObject({code:'RECORD_LOCKED'});
  });
  test('forbids deletion when analysis history exists',async()=>{
    mockPrisma.aiAnalysis.count.mockResolvedValue(1);
    await expect(service.remove(9,user,null)).rejects.toMatchObject({code:'RECORD_HAS_ANALYSES'});
  });
});
