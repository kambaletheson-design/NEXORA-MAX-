import type { AiConversationMessage } from '../src/types/domain.js';

export const AI_CONVERSATION_TITLE_MAX = 80;
export const AI_CONVERSATION_PREVIEW_MAX = 160;
export const AI_CONVERSATION_MESSAGE_MAX = 12000;

export function buildConversationTitle(prompt: string): string {
  const normalized = String(prompt || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return 'New AI Chat';
  if (normalized.length <= AI_CONVERSATION_TITLE_MAX) return normalized;
  return `${normalized.slice(0, AI_CONVERSATION_TITLE_MAX - 1).trimEnd()}…`;
}

export function buildMessagePreview(text: string): string {
  const normalized = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return '';
  if (normalized.length <= AI_CONVERSATION_PREVIEW_MAX) return normalized;
  return `${normalized.slice(0, AI_CONVERSATION_PREVIEW_MAX - 1).trimEnd()}…`;
}

export function sanitizeConversationText(text: string): string {
  const cleaned = String(text || '').trim();
  if (!cleaned) return '';
  if (cleaned.length <= AI_CONVERSATION_MESSAGE_MAX) return cleaned;
  return cleaned.slice(0, AI_CONVERSATION_MESSAGE_MAX);
}

export function sortConversationMessages(
  messages: AiConversationMessage[],
): AiConversationMessage[] {
  return [...messages].sort((a, b) =>
    (a.createdAtIso || '').localeCompare(b.createdAtIso || ''),
  );
}
