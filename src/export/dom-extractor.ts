import type { IncomingMessage, PlatformId } from '../core/types';

/**
 * Extract visible conversation messages from the active AI platform's DOM.
 * Used as an immediate local capture source for:
 *  - Toolbar Export (Markdown / JSON / TXT / ZIP / Code)
 *  - Sidebar "Add current chat" (so folder exports always have full messages)
 *  - Folder Export fallback when the current chat has empty cached messages
 */
export function extractMessagesFromDOM(platform: PlatformId): IncomingMessage[] {
  const messages: IncomingMessage[] = [];

  if (platform === 'chatgpt') {
    const turns = document.querySelectorAll('[data-testid^="conversation-turn-"]');
    if (turns.length > 0) {
      turns.forEach((turn, idx) => {
        const roleEl = turn.querySelector('[data-message-author-role]');
        const role = roleEl?.getAttribute('data-message-author-role') || 'assistant';
        const contentEl = turn.querySelector('.markdown, [data-message-content]');
        const content = (contentEl?.textContent || turn.textContent || '').trim();
        if (content) {
          messages.push({
            id: turn.getAttribute('data-testid') || String(idx),
            role,
            content,
            anchorId: turn.getAttribute('data-testid') || String(idx),
          });
        }
      });
    } else {
      // Fallback for newer ChatGPT DOM without data-testid="conversation-turn-*"
      document.querySelectorAll('[data-message-author-role]').forEach((el, idx) => {
        const role = el.getAttribute('data-message-author-role') || 'assistant';
        const content = (el.querySelector('.markdown')?.textContent || el.textContent || '').trim();
        if (content) {
          messages.push({
            id: el.getAttribute('data-message-id') || String(idx),
            role,
            content,
            anchorId: el.getAttribute('data-message-id') || String(idx),
          });
        }
      });
    }
  } else if (platform === 'claude') {
    document.querySelectorAll('[data-testid="human-turn"], [data-testid="ai-turn"]').forEach((turn, idx) => {
      const role = turn.getAttribute('data-testid') === 'human-turn' ? 'user' : 'assistant';
      const content = (turn.textContent || '').trim();
      if (content) messages.push({ id: String(idx), role, content, anchorId: String(idx) });
    });
  } else if (platform === 'gemini') {
    document.querySelectorAll('user-query, model-response').forEach((node, idx) => {
      const role = node.tagName.toLowerCase() === 'user-query' ? 'user' : 'assistant';
      const content = (node.textContent || '').trim();
      if (content) messages.push({ id: String(idx), role, content, anchorId: String(idx) });
    });
  } else if (platform === 'grok') {
    document.querySelectorAll('[data-testid*="message"], article').forEach((node, idx) => {
      const content = (node.textContent || '').trim();
      if (content && content.length > 2) {
        messages.push({ id: String(idx), role: 'assistant', content, anchorId: String(idx) });
      }
    });
  }

  if (messages.length === 0) {
    document.querySelectorAll('main article, main .markdown, main p, main pre').forEach((block, idx) => {
      const content = (block.textContent || '').trim();
      if (content && content.length > 10) {
        messages.push({ id: String(idx), role: 'assistant', content, anchorId: String(idx) });
      }
    });
  }

  return messages;
}

export function extractCurrentChatTitle(): string {
  const heading = document.querySelector('main h1, [data-testid="conversation-turn"] h1');
  const fromHeading = heading?.textContent?.trim();
  if (fromHeading) return fromHeading;

  const fromTitle = document.title
    .replace(/\s*[-|]\s*(ChatGPT|Claude|Gemini|Grok).*/i, '')
    .trim();
  return fromTitle || 'Chat Export';
}
