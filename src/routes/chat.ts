import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth';
import { getChatContext, persistChatExchange } from '../services/laravel.bridge';
import { streamChat, ConversationMessage } from '../services/llm.provider';
import { setCurrentToken } from '../services/mcp.client';

export const chatRouter = Router();

chatRouter.post('/chat/stream', authMiddleware, async (req: Request, res: Response) => {
  const { chat_id, conversationId: conversationIdRaw, message, system_prompt } = req.body as {
    chat_id?: number;
    conversationId?: string | number;
    message: string;
    system_prompt?: string;
  };

  const token = res.locals.token as string;

  if (!message || typeof message !== 'string') {
    res.status(400).json({ error: '`message` is required.' });
    return;
  }

  const resolvedChatId = chat_id ?? (conversationIdRaw !== undefined ? Number(conversationIdRaw) : undefined);

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  let history: ConversationMessage[] = [];

  if (resolvedChatId && !isNaN(resolvedChatId)) {
    try {
      const contextMessages = await getChatContext(token, resolvedChatId);
      history = contextMessages.map(m => ({ role: m.role, content: m.content }));
    } catch (err) {
      console.warn('[Chat] Could not load context, proceeding without history:', err);
    }
  }

  history.push({ role: 'user', content: message });

  setCurrentToken(token);

  let result: { finalText: string; toolLogs: unknown[] };

  try {
    result = await streamChat(res, history, system_prompt);
  } catch (err) {
    console.error('[Chat] LLM error:', err);
    res.write(`event: error\ndata: ${JSON.stringify({ error: String(err) })}\n\n`);
    res.end();
    return;
  }

  let persistedConversationId: number | null = null;

  try {
    const stored = await persistChatExchange(token, {
      conversation_id: resolvedChatId || null,
      user_message: message,
      ai_response: result.finalText,
      tool_logs: result.toolLogs.length > 0 ? result.toolLogs : null,
    });
    persistedConversationId = stored.data.conversation.id;
  } catch (err) {
    console.error('[Chat] Failed to persist exchange to Laravel:', err);
  }

  if (persistedConversationId) {
    res.write(`data: ${JSON.stringify({ conversation_id: persistedConversationId })}\n\n`);
  }
  res.write(`data: [DONE]\n\n`);

  res.end();
});
