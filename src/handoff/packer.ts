import { PLATFORM_META, type IncomingMessage, type PlatformId } from '../core/types.ts';

export interface HandoffPackOptions {
  /** Maximum number of recent messages to include (default 12) */
  maxTurns?: number;
  /** Approximate token budget (default 2500) */
  maxTokens?: number;
  /** Target platform receiving the handoff */
  targetPlatform?: PlatformId;
  /** Optional custom instruction appended at the end */
  nextStepNote?: string;
}

export interface PackedHandoff {
  text: string;
  includedTurns: number;
  totalTurns: number;
  estimatedTokens: number;
  truncated: boolean;
}

/** Fast local token estimate (~4 characters per token for English/code). */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

/**
 * Pack recent conversation context into a structured Markdown handoff prompt
 * ("Carry Chat Forward") so users can seamlessly continue a thread on another AI.
 */
export function packConversationContext(
  chat: {
    title: string;
    platform: PlatformId;
    url?: string;
    messages: IncomingMessage[];
  },
  options: HandoffPackOptions = {}
): PackedHandoff {
  const maxTurns = Math.max(1, options.maxTurns ?? 12);
  const maxTokens = Math.max(200, options.maxTokens ?? 2500);
  const sourceName = PLATFORM_META[chat.platform]?.displayName || chat.platform;
  const targetName = options.targetPlatform
    ? PLATFORM_META[options.targetPlatform]?.displayName || options.targetPlatform
    : 'another AI';

  const validMessages = (chat.messages || []).filter(
    (m) => typeof m?.content === 'string' && m.content.trim().length > 0
  );
  const totalTurns = validMessages.length;

  const recentSlice = validMessages.slice(-maxTurns);
  const headerLines = [
    `# Context Handoff: ${chat.title || 'Untitled Conversation'}`,
    '',
    `I am continuing a conversation started in **${sourceName}** here in **${targetName}**.`,
    chat.url ? `Original thread: ${chat.url}` : '',
    '',
    '## Recent Transcript',
    '',
  ].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''));

  const footerLines = [
    '## Next Step',
    options.nextStepNote?.trim() ||
      'Please absorb the context above and acknowledge briefly so we can continue from where we left off.',
    '',
  ];

  const header = headerLines.join('\n');
  const footer = footerLines.join('\n');
  const budgetForBody = Math.max(100, maxTokens - estimateTokens(header) - estimateTokens(footer));

  // Walk from newest → oldest so we always preserve the most recent turns inside budget.
  const selectedBlocks: string[] = [];
  let usedTokens = 0;

  for (let i = recentSlice.length - 1; i >= 0; i--) {
    const msg = recentSlice[i];
    const roleLabel =
      msg.role === 'user' ? 'User' : msg.role === 'assistant' ? sourceName : String(msg.role || 'Note');
    const block = `### ${roleLabel}\n${msg.content!.trim()}\n\n`;
    const blockTokens = estimateTokens(block);

    if (selectedBlocks.length > 0 && usedTokens + blockTokens > budgetForBody) {
      break;
    }

    if (blockTokens > budgetForBody && selectedBlocks.length === 0) {
      const charCap = budgetForBody * 4;
      selectedBlocks.unshift(`### ${roleLabel}\n${msg.content!.trim().slice(0, charCap)}…\n\n`);
      usedTokens = budgetForBody;
      break;
    }

    selectedBlocks.unshift(block);
    usedTokens += blockTokens;
  }

  const truncated = selectedBlocks.length < totalTurns;
  const truncationNotice = truncated
    ? `_Showing the most recent ${selectedBlocks.length} of ${totalTurns} messages to fit within ~${maxTokens} tokens._\n\n`
    : '';

  const text = `${header}${truncationNotice}${selectedBlocks.join('')}---\n\n${footer}`;

  return {
    text,
    includedTurns: selectedBlocks.length,
    totalTurns,
    estimatedTokens: estimateTokens(text),
    truncated,
  };
}

export function getHandoffTargetUrl(platform: PlatformId): string {
  return PLATFORM_META[platform]?.origin || 'https://chatgpt.com';
}
