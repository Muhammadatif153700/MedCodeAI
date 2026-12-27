const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { prisma } = require('../../config/prisma');
const { env } = require('../../config/env');
const ApiError = require('../../utils/ApiError');
const { AuditService, AUDIT_ACTIONS, AUDIT_ENTITIES } = require('../audit');

const ROOT = path.resolve(process.env.MEDICAL_UPLOAD_DIR || path.join(process.cwd(), 'storage', 'medical-records'));
const DB_STORAGE_PATH = 'postgres:medical_record_blobs';
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const fail = (code, message, status = 400) => new ApiError(status, code, message);
const audit = (tx, user, action, id, ip) => AuditService.log({
  userId: user.id, action, entity: AUDIT_ENTITIES.MEDICAL_RECORD, entityId: id, ipAddress: ip,
}, { tx });
const safeRecord = (record) => {
  const { filePath, ...rest } = record;
  return rest;
};
async function find(id, db = prisma) {
  const record = await db.medicalRecord.findUnique({ where: { id } });
  if (!record) throw fail('RECORD_NOT_FOUND', 'Medical record not found', 404);
  return record;
}
function decodeBase64(value) {
  // Avoid a repeated group that can exhaust the regex stack on multi-MiB PDFs.
  if (value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw fail('INVALID_FILE', 'File content must be valid base64');
  }
  const bytes = Buffer.from(value, 'base64');
  if (!bytes.length || bytes.length > MAX_FILE_BYTES) throw fail('INVALID_FILE_SIZE', 'File must be 1 byte to 10 MiB');
  return bytes;
}
function verifyFile(bytes, mimeType) {
  if (mimeType === 'application/pdf') {
    if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw fail('INVALID_FILE', 'Invalid PDF signature');
  } else if (mimeType === 'text/plain') {
    const value = bytes.toString('utf8');
    if (value.includes('\uFFFD') || value.includes('\0')) throw fail('INVALID_FILE', 'Invalid UTF-8 text file');
  } else throw fail('UNSUPPORTED_FILE_TYPE', 'Only PDF or UTF-8 text files are accepted');
}
function checkedPath(value) {
  const full = path.resolve(value);
  if (!full.startsWith(ROOT + path.sep)) throw fail('INVALID_STORAGE_PATH', 'Invalid stored file path', 500);
  return full;
}
async function upload(body, user, ip) {
  const bytes = decodeBase64(body.contentBase64);
  verifyFile(bytes, body.mimeType);
  const extension = body.mimeType === 'application/pdf' ? '.pdf' : '.txt';
  if (!body.fileName.toLowerCase().endsWith(extension)) throw fail('INVALID_FILE_EXTENSION', 'File extension does not match file type');
  const encounter = await prisma.encounter.findUnique({ where: { id: body.encounterId } });
  if (!encounter) throw fail('ENCOUNTER_NOT_FOUND', 'Encounter not found', 404);
  if (!['OPEN', 'CODING_IN_PROGRESS'].includes(encounter.status)) throw fail('ENCOUNTER_LOCKED', 'Encounter no longer accepts records', 409);
  const storeInDb = env.MEDICAL_UPLOAD_STORAGE === 'postgres';
  const filePath = storeInDb ? DB_STORAGE_PATH : path.join(ROOT, crypto.randomUUID() + extension);
  if (!storeInDb) {
    await fs.mkdir(ROOT, { recursive: true, mode: 0o700 });
    await fs.writeFile(filePath, bytes, { flag: 'wx', mode: 0o600 });
  }
  try {
    const record = await prisma.$transaction(async tx => {
      const current = await tx.encounter.findUnique({ where: { id: body.encounterId } });
      if (!current || !['OPEN', 'CODING_IN_PROGRESS'].includes(current.status)) throw fail('ENCOUNTER_LOCKED', 'Encounter no longer accepts records', 409);
      const created = await tx.medicalRecord.create({ data: {
        encounterId: body.encounterId, uploadedBy: user.id, filePath, fileType: body.mimeType,
      } });
      if (storeInDb) await tx.medicalRecordBlob.create({ data: { recordId: created.id, content: bytes } });
      await audit(tx, user, AUDIT_ACTIONS.RECORD_UPLOADED, created.id, ip);
      return created;
    });
    return safeRecord(record);
  } catch (error) {
    if (!storeInDb) await fs.unlink(filePath).catch(() => {});
    throw error;
  }
}
async function get(id) { return safeRecord(await find(id)); }
async function list(query = {}) {
  const page = Number(query.page) || 1, limit = Number(query.limit) || 20;
  const where = {
    ...(query.encounterId && { encounterId: Number(query.encounterId) }),
    ...(query.patientId && { encounter: { patientId: Number(query.patientId) } }),
    ...(query.status && { status: query.status }),
    ...((query.from || query.to) && { createdAt: {
      ...(query.from && { gte: new Date(query.from) }),
      ...(query.to && { lte: new Date(query.to) }),
    }}),
  };
  const [items, total] = await prisma.$transaction([
    prisma.medicalRecord.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit }),
    prisma.medicalRecord.count({ where }),
  ]);
  return { items: items.map(safeRecord), meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}
async function download(id) {
  const record = await find(id);
  try {
    if (record.filePath === DB_STORAGE_PATH) {
      const blob = await prisma.medicalRecordBlob.findUnique({ where: { recordId: record.id } });
      if (!blob) throw new Error('Missing medical record blob');
      return { record, bytes: Buffer.from(blob.content) };
    }
    return { record, bytes: await fs.readFile(checkedPath(record.filePath)) };
  } catch {
    throw fail('FILE_UNAVAILABLE', 'Stored medical record is unavailable', 503);
  }
}
async function update(id, body, user, ip) {
  return safeRecord(await prisma.$transaction(async tx => {
    const existing = await find(id, tx);
    if (existing.status !== 'UPLOADED') throw fail('RECORD_LOCKED', 'Analyzed records cannot be reassigned', 409);
    if (body.encounterId) {
      const encounter = await tx.encounter.findUnique({ where: { id: body.encounterId } });
      if (!encounter) throw fail('ENCOUNTER_NOT_FOUND', 'Encounter not found', 404);
      if (encounter.status !== 'OPEN') throw fail('ENCOUNTER_LOCKED', 'Target encounter is not open', 409);
    }
    const changed = await tx.medicalRecord.updateMany({ where: { id, status: 'UPLOADED', encounterId: existing.encounterId }, data: body });
    if (changed.count !== 1) throw fail('RECORD_LOCKED', 'Record changed concurrently', 409);
    const result = await find(id, tx);
    await audit(tx, user, AUDIT_ACTIONS.RECORD_UPDATED, id, ip);
    return result;
  }));
}
async function remove(id, user, ip) {
  const existing = await prisma.$transaction(async tx => {
    const record = await find(id, tx);
    if (!['UPLOADED', 'FAILED'].includes(record.status)) throw fail('RECORD_LOCKED', 'Cannot delete a processed or analyzing record', 409);
    if (await tx.aiAnalysis.count({ where: { recordId: id } })) throw fail('RECORD_HAS_ANALYSES', 'Cannot delete a record with saved analysis history', 409);
    const deleted = await tx.medicalRecord.deleteMany({ where: { id, status: record.status, aiAnalyses: { none: {} } } });
    if (deleted.count !== 1) throw fail('RECORD_LOCKED', 'Record changed concurrently', 409);
    await audit(tx, user, AUDIT_ACTIONS.RECORD_DELETED, id, ip);
    return record;
  });
  if (existing.filePath !== DB_STORAGE_PATH) await fs.unlink(checkedPath(existing.filePath)).catch(() => {});
  return true;
}
module.exports = { upload, get, list, download, update, remove, find, safeRecord, checkedPath };
