import { PLATFORM_META, type ChatRecord, type IncomingMessage, type PlatformId } from '../core/types.ts';
import { createZipBlob, type ZipEntry } from './zip.ts';

export type ExportFormat = 'md' | 'json' | 'txt' | 'zip';

export interface ExportableChat {
  id: string;
  platform: PlatformId;
  title: string;
  url?: string;
  tags?: string[];
  folderId?: string | null;
  messages: IncomingMessage[];
  exportedAt?: Date;
}

export interface CodeArtifactBlock {
  kind: 'code' | 'artifact';
  language: string;
  content: string;
  role: string;
  messageIndex: number;
}

export interface ExportOptions {
  format: ExportFormat;
  codeOnly?: boolean;
  /** Used when exporting a ZIP containing multiple chats */
  innerFormat?: 'md' | 'json' | 'txt';
  bundleName?: string;
}

const FENCED_CODE_RE = /```([a-zA-Z0-9_+#.-]*)\r?\n([\s\S]*?)```/g;
const ARTIFACT_RE = /<antArtifact\b([^>]*)>([\s\S]*?)<\/antArtifact>/gi;

export function sanitizeFilename(name: string): string {
  return (
    String(name || '')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .slice(0, 90) || 'chat_export'
  );
}

/** Extract fenced code blocks and artifact blocks from a chat's messages. */
export function extractCodeAndArtifacts(messages: IncomingMessage[]): CodeArtifactBlock[] {
  const blocks: CodeArtifactBlock[] = [];

  messages.forEach((msg, messageIndex) => {
    const text = String(msg?.content || '');
    const role = String(msg?.role || 'unknown');
    if (!text) return;

    let match: RegExpExecArray | null;
    FENCED_CODE_RE.lastIndex = 0;
    while ((match = FENCED_CODE_RE.exec(text)) !== null) {
      blocks.push({
        kind: 'code',
        language: (match[1] || 'text').trim(),
        content: match[2].trimEnd(),
        role,
        messageIndex,
      });
    }

    ARTIFACT_RE.lastIndex = 0;
    while ((match = ARTIFACT_RE.exec(text)) !== null) {
      const attrs = match[1] || '';
      const titleMatch = attrs.match(/\btitle="([^"]*)"/i);
      blocks.push({
        kind: 'artifact',
        language: (titleMatch?.[1] || 'artifact').trim(),
        content: match[2].trim(),
        role,
        messageIndex,
      });
    }
  });

  return blocks;
}

function platformLabel(platform: PlatformId): string {
  return PLATFORM_META[platform]?.displayName || platform;
}

export function formatChatAsMarkdown(chat: ExportableChat, { codeOnly = false } = {}): string {
  const exportedAt = chat.exportedAt || new Date();
  const dateStr = exportedAt.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const lines: string[] = [
    `# ${chat.title || 'Untitled'}`,
    '',
    `- **Platform:** ${platformLabel(chat.platform)}`,
    `- **Exported:** ${dateStr}`,
  ];
  if (chat.url) lines.push(`- **URL:** ${chat.url}`);
  if (chat.tags?.length) lines.push(`- **Tags:** ${chat.tags.map((t) => `#${t}`).join(' ')}`);
  lines.push('', '---', '');

  if (codeOnly) {
    const blocks = extractCodeAndArtifacts(chat.messages);
    if (blocks.length === 0) {
      lines.push('_No fenced code blocks or artifacts found in this chat._', '');
      return lines.join('\n');
    }
    blocks.forEach((b, i) => {
      const label = b.kind === 'artifact' ? `Artifact: ${b.language}` : `Code Block ${i + 1} (${b.language})`;
      lines.push(`## ${label}`, '', `\`\`\`${b.kind === 'code' ? b.language : ''}`, b.content, '```', '');
    });
    return lines.join('\n');
  }

  if (chat.messages.length === 0) {
    lines.push(
      '_Messages are not yet cached locally for this chat. Open the conversation once and click Export (or re-export the folder while viewing it) to include full message content._',
      ''
    );
    return lines.join('\n');
  }

  for (const msg of chat.messages) {
    const role =
      msg.role === 'user' ? '## You' : msg.role === 'assistant' ? '## AI' : `## ${msg.role || 'Message'}`;
    lines.push(role, '', String(msg.content || '').trim(), '', '---', '');
  }

  return lines.join('\n');
}

export function formatChatAsPlainText(chat: ExportableChat, { codeOnly = false } = {}): string {
  const exportedAt = chat.exportedAt || new Date();
  const title = chat.title || 'Untitled';
  const divider = '─'.repeat(60);
  const lines: string[] = [
    title,
    '='.repeat(Math.min(title.length, 60)),
    `Platform: ${platformLabel(chat.platform)}`,
    `Exported: ${exportedAt.toISOString()}`,
  ];
  if (chat.url) lines.push(`URL: ${chat.url}`);
  if (chat.tags?.length) lines.push(`Tags: ${chat.tags.join(', ')}`);
  lines.push('', divider, '');

  if (codeOnly) {
    const blocks = extractCodeAndArtifacts(chat.messages);
    if (blocks.length === 0) {
      lines.push('No fenced code blocks or artifacts found in this chat.');
      return lines.join('\n');
    }
    blocks.forEach((b, i) => {
      lines.push(`[${b.kind.toUpperCase()} ${i + 1}: ${b.language}]`, b.content, '', divider, '');
    });
    return lines.join('\n');
  }

  if (chat.messages.length === 0) {
    lines.push(
      'Messages are not yet cached locally for this chat. Open the conversation once and click Export (or re-export the folder while viewing it) to include full message content.'
    );
    return lines.join('\n');
  }

  for (const msg of chat.messages) {
    const label = String(msg.role || 'message').toUpperCase();
    lines.push(`[${label}]`, String(msg.content || '').trim(), '', divider, '');
  }

  return lines.join('\n');
}

export function formatChatAsJson(chat: ExportableChat, { codeOnly = false } = {}): string {
  const exportedAt = (chat.exportedAt || new Date()).toISOString();
  const payload = codeOnly
    ? {
        id: chat.id,
        platform: chat.platform,
        title: chat.title,
        url: chat.url || '',
        tags: chat.tags || [],
        exportedAt,
        mode: 'code_and_artifacts',
        blocks: extractCodeAndArtifacts(chat.messages),
      }
    : {
        id: chat.id,
        platform: chat.platform,
        title: chat.title,
        url: chat.url || '',
        tags: chat.tags || [],
        folderId: chat.folderId ?? null,
        exportedAt,
        messageCount: chat.messages.length,
        messages: chat.messages,
      };
  return JSON.stringify(payload, null, 2);
}

export function chatRecordToExportable(record: ChatRecord): ExportableChat {
  return {
    id: record.id,
    platform: record.platform,
    title: record.title,
    url: record.url,
    tags: record.tags || [],
    folderId: record.folderId ?? null,
    messages: Array.isArray(record.messages) ? record.messages : [],
    exportedAt: new Date(),
  };
}

export function buildZipEntries(
  chats: ExportableChat[],
  { innerFormat = 'md', codeOnly = false }: { innerFormat?: 'md' | 'json' | 'txt'; codeOnly?: boolean } = {}
): ZipEntry[] {
  const usedNames = new Set<string>();
  const entries: ZipEntry[] = [];

  for (const chat of chats) {
    const base = sanitizeFilename(chat.title);
    let filename = `${chat.platform}/${base}.${innerFormat}`;
    let counter = 2;
    while (usedNames.has(filename)) {
      filename = `${chat.platform}/${base}_${counter}.${innerFormat}`;
      counter++;
    }
    usedNames.add(filename);

    const content =
      innerFormat === 'json'
        ? formatChatAsJson(chat, { codeOnly })
        : innerFormat === 'txt'
          ? formatChatAsPlainText(chat, { codeOnly })
          : formatChatAsMarkdown(chat, { codeOnly });

    entries.push({ filename, content });
  }

  entries.push({
    filename: 'manifest.json',
    content: JSON.stringify(
      {
        generator: 'AI Toolbox Extension v1',
        exportedAt: new Date().toISOString(),
        totalChats: chats.length,
        innerFormat,
        codeOnly,
        files: entries.map((e) => e.filename),
      },
      null,
      2
    ),
  });

  return entries;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportChats(chats: ExportableChat[], options: ExportOptions): void {
  if (chats.length === 0) return;
  const codeOnly = Boolean(options.codeOnly);

  if (options.format === 'zip' || chats.length > 1) {
    const entries = buildZipEntries(chats, {
      innerFormat: options.innerFormat || 'md',
      codeOnly,
    });
    const zipBlob = createZipBlob(entries);
    const name = sanitizeFilename(options.bundleName || chats[0].title || 'ai_toolbox_export');
    downloadBlob(zipBlob, `${name}${codeOnly ? '_code' : ''}.zip`);
    return;
  }

  const chat = chats[0];
  const base = `${sanitizeFilename(chat.title)}${codeOnly ? '_code' : ''}`;

  if (options.format === 'json') {
    downloadBlob(
      new Blob([formatChatAsJson(chat, { codeOnly })], { type: 'application/json;charset=utf-8' }),
      `${base}.json`
    );
  } else if (options.format === 'txt') {
    downloadBlob(
      new Blob([formatChatAsPlainText(chat, { codeOnly })], { type: 'text/plain;charset=utf-8' }),
      `${base}.txt`
    );
  } else {
    downloadBlob(
      new Blob([formatChatAsMarkdown(chat, { codeOnly })], { type: 'text/markdown;charset=utf-8' }),
      `${base}.md`
    );
  }
}
