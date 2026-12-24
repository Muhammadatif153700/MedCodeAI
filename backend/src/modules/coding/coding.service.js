const { prisma } = require('../../config/prisma');
const ApiError = require('../../utils/ApiError');
const { AuditService, AUDIT_ACTIONS, AUDIT_ENTITIES } = require('../audit');
const records = require('../records/records.service');
const llm = require('./llm.service');
const EncounterService = require('../encounters/encounter.service');

const fail = (code, message, status = 400) => new ApiError(status, code, message);
const audit = (tx, user, action, entity, id, ip) => AuditService.log({
  userId: user.id, action, entity, entityId: id, ipAddress: ip,
}, { tx });
const suggestionInclude = { icd10: true, cpt: true, hcpcs: true, modifiers: { include: { modifier: true } } };

async function run(recordId, user, ip) {
  const record = await records.find(recordId);
  if (record.status === 'ANALYZING') throw fail('ANALYSIS_IN_PROGRESS', 'An analysis is already running', 409);
  if (record.status === 'ANALYZED') throw fail('ALREADY_ANALYZED', 'Use the existing analysis rather than duplicate suggestions', 409);
  const encounter = await prisma.encounter.findUnique({ where: { id: record.encounterId } });
  if (!encounter || !['OPEN', 'CODING_IN_PROGRESS'].includes(encounter.status))
    throw fail('ENCOUNTER_LOCKED', 'Encounter does not accept new coding analyses', 409);
  const { bytes } = await records.download(recordId);
  const text = record.fileType === 'text/plain' ? bytes.toString('utf8') : null;
  if (text !== null && (text.length > 40000 || !text.trim())) throw fail('INVALID_CLINICAL_TEXT', 'Record must contain 1 to 40000 text characters');
  // Claim ownership before the network request to prevent parallel analyses.
  const claimed = await prisma.medicalRecord.updateMany({
    where: { id: recordId, encounterId: record.encounterId, status: { in: ['UPLOADED', 'FAILED'] } },
    data: { status: 'ANALYZING' },
  });
  if (claimed.count !== 1) throw fail('ANALYSIS_IN_PROGRESS', 'An analysis is already running', 409);
  let analysis;
  try {
    analysis = await prisma.$transaction(async tx => {
      const row = await tx.aiAnalysis.create({
        data: { recordId, runBy: user.id, extractedJson: {}, modelName: 'pending', status: 'ANALYZING' },
      });
      await audit(tx, user, AUDIT_ACTIONS.AI_ANALYSIS_STARTED, AUDIT_ENTITIES.AI_ANALYSIS, row.id, ip);
      return row;
    });
    const { model, output, sourceText } = text === null ? await llm.analyzePdf(bytes) : await llm.analyze(text);
    const evidence = text ?? sourceText;
    // Validate every suggested code against the official code library stored in this database.
    // Never insert hallucinated codes or unknown modifiers as valid coding suggestions.
    const approved = [];
    const seen = new Set();
    for (const [type, lookup, field] of [
      ['ICD10', 'icd10Code', 'icd10'],
      ['CPT', 'cptCode', 'cpt'],
      ['HCPCS', 'hcpcsCode', 'hcpcs'],
    ]) {
      const modelKey = lookup;
      for (const candidate of output[field]) {
        const exists = await prisma[lookup].findUnique({ where: { code: candidate.code } });
        const key = JSON.stringify([type, candidate.code, candidate.units, [...new Set(candidate.modifiers || [])].sort()]);
        if (!exists || seen.has(key) || (evidence != null && !evidence.includes(candidate.supportingText))) continue;
        seen.add(key);
        const modifierCodes = [];
        if (type !== 'ICD10') {
          for (const modifier of candidate.modifiers || []) {
            if (await prisma.modifier.findUnique({ where: { code: modifier } })) modifierCodes.push(modifier);
          }
        }
        approved.push({
          codeType: type, [modelKey]: candidate.code, description: exists.description,
          supportingText: candidate.supportingText, reason: candidate.reason, units: candidate.units,
          modifiers: { create: [...new Set(modifierCodes)].map(modifierCode => ({ modifierCode })) },
        });
      }
    }
    const saved = await prisma.$transaction(async tx => {
      const current = await tx.encounter.findUnique({ where: { id: record.encounterId } });
      if (current?.status === 'OPEN') {
        await EncounterService.startCoding(record.encounterId, { userId: user.id, role: user.role, ipAddress: ip }, { tx });
      } else if (current?.status !== 'CODING_IN_PROGRESS') {
        throw fail('ENCOUNTER_LOCKED', 'Encounter no longer accepts coding analyses', 409);
      }
      const updated = await tx.aiAnalysis.update({
        where: { id: analysis.id },
        data: {
          modelName: model, extractedJson: output.clinical, status: 'ANALYZED',
          codingSuggestions: { create: approved },
        },
        include: { codingSuggestions: { include: suggestionInclude } },
      });
      await tx.medicalRecord.update({ where: { id: recordId }, data: { status: 'ANALYZED' } });
      await audit(tx, user, AUDIT_ACTIONS.AI_ANALYSIS_COMPLETED, AUDIT_ENTITIES.AI_ANALYSIS, analysis.id, ip);
      return updated;
    });
    return saved;
  } catch (error) {
    // Preserve the failed run and status, but never expose the clinical record or API key.
    await prisma.$transaction(async tx => {
      if (analysis) {
        await tx.aiAnalysis.update({ where: { id: analysis.id }, data: { status: 'FAILED' } });
        await audit(tx, user, AUDIT_ACTIONS.AI_ANALYSIS_FAILED, AUDIT_ENTITIES.AI_ANALYSIS, analysis.id, ip);
      }
      await tx.medicalRecord.update({ where: { id: recordId }, data: { status: 'FAILED' } });
    }).catch(() => {});
    throw error;
  }
}

async function listAnalyses(recordId) {
  await records.find(recordId);
  return prisma.aiAnalysis.findMany({
    where: { recordId }, orderBy: { createdAt: 'desc' },
    include: { codingSuggestions: { include: suggestionInclude } },
  });
}
async function listSuggestions(query = {}) {
  const where = {
    ...(query.analysisId && { analysisId: Number(query.analysisId) }),
    ...((query.recordId || query.encounterId) && { analysis: {
      ...(query.recordId && { recordId: Number(query.recordId) }),
      ...(query.encounterId && { record: { encounterId: Number(query.encounterId) } }),
    } }),
    ...(query.reviewStatus && { reviewStatus: query.reviewStatus }),
    ...(query.codeType && { codeType: query.codeType }),
  };
  const page = Number(query.page) || 1, limit = Number(query.limit) || 20;
  const [items, total] = await prisma.$transaction([
    prisma.codingSuggestion.findMany({ where, include: suggestionInclude, orderBy: { id: 'desc' }, skip: (page - 1) * limit, take: limit }),
    prisma.codingSuggestion.count({ where }),
  ]);
  return { items, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}
async function review(id, body, user, ip) {
  return prisma.$transaction(async tx => {
    const existing = await tx.codingSuggestion.findUnique({ where: { id }, include: { analysis: { include: { record: true } } } });
    if (!existing) throw fail('SUGGESTION_NOT_FOUND', 'Coding suggestion not found', 404);
    if (existing.reviewStatus !== 'SUGGESTED') throw fail('SUGGESTION_ALREADY_REVIEWED', 'Suggestion has already been reviewed', 409);
    const encounter = await tx.encounter.findUnique({ where: { id: existing.analysis.record.encounterId } });
    if (encounter.status !== 'CODING_IN_PROGRESS') throw fail('ENCOUNTER_LOCKED', 'Encounter is not currently in coding review', 409);
    const data = { reviewStatus: body.status, reviewedBy: user.id, reviewComment: body.comment || null };
    if (body.status === 'EDITED') {
      const codeField = { ICD10: 'icd10Code', CPT: 'cptCode', HCPCS: 'hcpcsCode' }[existing.codeType];
      const lookup = { ICD10: 'icd10Code', CPT: 'cptCode', HCPCS: 'hcpcsCode' }[existing.codeType];
      const valid = await tx[lookup].findUnique({ where: { code: body.code } });
      if (!valid) throw fail('INVALID_CODE', 'Edited code must be present in the code library', 422);
      data[codeField] = body.code;
      data.description = valid.description;
      data.units = body.units || existing.units;
    }
    const conditional = await tx.codingSuggestion.updateMany({ where: { id, reviewStatus: 'SUGGESTED' }, data });
    if (conditional.count !== 1) throw fail('SUGGESTION_ALREADY_REVIEWED', 'Suggestion was reviewed concurrently', 409);
    if (body.status === 'EDITED') {
      await tx.suggestionModifier.updateMany({ where: { suggestionId: id }, data: { reviewStatus: 'REJECTED' } });
    }
    const action = {
      ACCEPTED: AUDIT_ACTIONS.CODING_SUGGESTION_ACCEPTED,
      REJECTED: AUDIT_ACTIONS.CODING_SUGGESTION_REJECTED,
      EDITED: AUDIT_ACTIONS.CODING_SUGGESTION_EDITED,
    }[body.status];
    await audit(tx, user, action, AUDIT_ENTITIES.CODING_SUGGESTION, id, ip);
    return tx.codingSuggestion.findUnique({ where: { id }, include: suggestionInclude });
  });
}
async function reviewModifier(suggestionId, modifierCode, status, user, ip) {
  return prisma.$transaction(async tx => {
    const suggestion = await tx.codingSuggestion.findUnique({
      where: { id: suggestionId }, include: { analysis: { include: { record: true } } },
    });
    if (!suggestion) throw fail('SUGGESTION_NOT_FOUND', 'Coding suggestion not found', 404);
    if (['REJECTED', 'EDITED'].includes(suggestion.reviewStatus)) throw fail('MODIFIER_NOT_REVIEWABLE', 'Parent suggestion was rejected or edited', 409);
    const encounter = await tx.encounter.findUnique({ where: { id: suggestion.analysis.record.encounterId } });
    if (encounter.status !== 'CODING_IN_PROGRESS') throw fail('ENCOUNTER_LOCKED', 'Encounter is not in coding review', 409);
    const modified = await tx.suggestionModifier.updateMany({
      where: { suggestionId, modifierCode, reviewStatus: 'SUGGESTED' }, data: { reviewStatus: status },
    });
    if (modified.count !== 1) throw fail('MODIFIER_NOT_REVIEWABLE', 'Modifier is missing or already reviewed', 409);
    await audit(tx, user, AUDIT_ACTIONS.CODING_SUGGESTION_EDITED, AUDIT_ENTITIES.CODING_SUGGESTION, suggestionId, ip);
    return tx.suggestionModifier.findFirst({ where: { suggestionId, modifierCode } });
  });
}
module.exports = { run, listAnalyses, listSuggestions, review, reviewModifier };
