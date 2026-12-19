import type { PlatformId } from '../core/types';
import { chatgptAdapter } from './chatgpt';
import { claudeAdapter } from './claude';
import { geminiAdapter } from './gemini';
import { grokAdapter } from './grok';
import type { PlatformAdapter } from './types';

export const ADAPTERS: readonly PlatformAdapter[] = [
  chatgptAdapter,
  claudeAdapter,
  geminiAdapter,
  grokAdapter,
] as const;

const ADAPTER_MAP: Record<PlatformId, PlatformAdapter> = {
  chatgpt: chatgptAdapter,
  claude: claudeAdapter,
  gemini: geminiAdapter,
  grok: grokAdapter,
};

export function getAdapterById(id: PlatformId): PlatformAdapter {
  return ADAPTER_MAP[id];
}

export function resolveAdapterByHost(hostname: string): PlatformAdapter | null {
  for (const adapter of ADAPTERS) {
    if (adapter.matchesHost(hostname)) return adapter;
  }
  return null;
}

export function inferPlatformFromChatId(chatId: string): PlatformId {
  if (chatId.startsWith('claude_')) return 'claude';
  if (chatId.startsWith('gemini_')) return 'gemini';
  if (chatId.startsWith('grok_')) return 'grok';
  return 'chatgpt';
}

export function buildDeepLink(platform: PlatformId, chatUrl: string, messageAnchorId?: string): string {
  return getAdapterById(platform).getMessageDeepLink(chatUrl, messageAnchorId);
}
