const { prisma } = require('../../config/prisma');
const ApiError = require('../../utils/ApiError');

async function owned(userId, id, db = prisma) {
  const session = await db.chatSession.findFirst({ where: { id, userId } });
  if (!session) throw new ApiError(404, 'CHAT_SESSION_NOT_FOUND', 'Chat session not found');
  return session;
}

async function list(userId, sessionId, { page, limit }) {
  if (sessionId) await owned(userId, sessionId);
  const table = sessionId ? prisma.chatMessage : prisma.chatSession;
  const where = sessionId ? { sessionId, session: { userId } } : { userId };
  const direction = sessionId ? 'asc' : 'desc';
  const [items, total] = await prisma.$transaction([
    table.findMany({
      where, skip: (page - 1) * limit, take: limit,
      orderBy: [{ createdAt: direction }, { id: direction }],
    }),
    table.count({ where }),
  ], { isolationLevel: 'RepeatableRead' });
  return { items, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

async function retryPair(tx, sessionId, retryMessageId) {
  const userMessage = await tx.chatMessage.findFirst({
    where: { sessionId, id: retryMessageId, sender: 'USER' },
  });
  if (!userMessage) throw new ApiError(404, 'CHAT_MESSAGE_NOT_FOUND', 'Message not found');
  const assistantMessage = await tx.chatMessage.findFirst({
    where: { sessionId, id: { gt: userMessage.id } }, orderBy: { id: 'asc' },
  });
  return { userMessage, assistantMessage };
}

module.exports = { owned, list, retryPair };
