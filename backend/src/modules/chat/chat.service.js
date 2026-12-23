const { prisma } = require('../../config/prisma');
const ApiError = require('../../utils/ApiError');
const { AuditService, AUDIT_ACTIONS: actions, AUDIT_ENTITIES } = require('../audit');
const repository = require('./chat.repository');
const { answer } = require('./chat.domain');

const fallback = 'No AI answer is available. Retry this question using its user message ID.';
const conflict = () => new ApiError(409, 'CHAT_ALREADY_ANSWERED', 'Refresh this conversation before retrying.');

function log(tx, userId, entityId, action) {
  return AuditService.log({ userId, entityId, entity: AUDIT_ENTITIES.CHAT_SESSION, action }, { tx });
}

function create(userId) {
  return prisma.$transaction(async tx => {
    const session = await tx.chatSession.create({ data: { userId } });
    await log(tx, userId, session.id, actions.CHAT_SESSION_CREATED);
    return session;
  });
}

// Reserve the two adjacent rows together. The assistant slot doubles as a
// durable fallback if a provider times out or the process exits mid-request.
async function reserve(tx, userId, sessionId, input) {
  await repository.owned(userId, sessionId, tx);
  if (input.retryMessageId) {
    const pair = await repository.retryPair(tx, sessionId, input.retryMessageId);
    if (pair.assistantMessage?.sender !== 'ASSISTANT' || pair.assistantMessage.content !== fallback) throw conflict();
    return pair;
  }
  const userMessage = await tx.chatMessage.create({
    data: { sessionId, sender: 'USER', content: input.content },
  });
  const assistantMessage = await tx.chatMessage.create({
    data: { sessionId, sender: 'ASSISTANT', content: fallback },
  });
  await log(tx, userId, sessionId, actions.CHAT_MESSAGE_SENT);
  return { userMessage, assistantMessage };
}

async function send(userId, sessionId, input) {
  // Serialize allocation within a session, including requests on other API instances.
  const pair = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM chat_sessions WHERE id = ${sessionId} AND user_id = ${userId} FOR UPDATE`;
    return reserve(tx, userId, sessionId, input);
  });
  const { userMessage, assistantMessage } = pair;
  const response = await answer(userMessage.content);
  const content = response?.content ?? fallback;
  await prisma.$transaction(async tx => {
    const { count } = await tx.chatMessage.updateMany({
      where: { id: assistantMessage.id, sessionId, session: { userId }, sender: 'ASSISTANT', content: fallback },
      data: { content },
    });
    if (count !== 1) throw conflict();
    await log(tx, userId, sessionId, response ? actions.CHAT_RESPONSE_SAVED : actions.CHAT_RESPONSE_UNAVAILABLE);
  });
  return {
    userMessage, assistantMessage: { ...assistantMessage, content },
    source: response?.source ?? 'FALLBACK', retryMessageId: response ? null : userMessage.id,
  };
}

module.exports = { create, send, get: repository.owned, list: repository.list };
