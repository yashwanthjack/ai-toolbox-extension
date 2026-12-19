import MiniSearch from 'minisearch';
import { buildDeepLink } from '../adapters/registry';
import type {
  GroupedSearchResults,
  IncomingChat,
  MessageRecord,
  PlatformId,
  SearchIndexStatus,
  SearchQueryOptions,
  SearchResultItem,
} from '../core/types';
import { getCrossOriginChatMeta } from '../storage/repository';
import { db } from '../storage/schema';

interface IndexedChatDoc {
  id: string;
  platform: PlatformId;
  title: string;
  url: string;
  tagsText: string;
  tags: string[];
  folderId: string | null;
  updatedAt: Date | string | number | null;
  content: string;
}

interface IndexedMessageDoc {
  id: string;
  chatId: string;
  platform: PlatformId;
  anchorId: string;
  role: string;
  content: string;
}

const MAX_CHAT_CONTENT_BYTES = 50_000;
const SNIPPET_RADIUS = 64;

let chatIndex: MiniSearch<IndexedChatDoc> | null = null;
let messageIndex: MiniSearch<IndexedMessageDoc> | null = null;
let indexReady = false;

function createChatIndex(): MiniSearch<IndexedChatDoc> {
  return new MiniSearch<IndexedChatDoc>({
    fields: ['title', 'tagsText', 'content'],
    storeFields: ['id', 'platform', 'title', 'url', 'tags', 'folderId', 'updatedAt', 'content'],
    idField: 'id',
    searchOptions: {
      boost: { title: 2.5, tagsText: 1.8, content: 1 },
      fuzzy: 0.2,
      prefix: true,
    },
  });
}

function createMessageIndex(): MiniSearch<IndexedMessageDoc> {
  return new MiniSearch<IndexedMessageDoc>({
    fields: ['content'],
    storeFields: ['id', 'chatId', 'platform', 'anchorId', 'role', 'content'],
    idField: 'id',
    searchOptions: {
      fuzzy: 0.2,
      prefix: true,
    },
  });
}

function extractSnippet(text: string, query: string): string {
  if (!text) return '';
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';

  const terms = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const lower = clean.toLowerCase();

  let hitIdx = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term);
    if (idx !== -1) {
      hitIdx = idx;
      break;
    }
  }

  if (hitIdx === -1) {
    return clean.length > SNIPPET_RADIUS * 2 ? `${clean.slice(0, SNIPPET_RADIUS * 2)}…` : clean;
  }

  const start = Math.max(0, hitIdx - SNIPPET_RADIUS);
  const end = Math.min(clean.length, hitIdx + SNIPPET_RADIUS + 40);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < clean.length ? '…' : '';
  return `${prefix}${clean.slice(start, end)}${suffix}`;
}

export async function initSearchIndex(): Promise<void> {
  if (chatIndex && messageIndex && indexReady) return;

  chatIndex = createChatIndex();
  messageIndex = createMessageIndex();
  indexReady = false;

  const [chats, messages] = await Promise.all([db.chats.toArray(), db.messages.toArray()]);

  const chatDocs: IndexedChatDoc[] = chats.map((chat) => ({
    id: chat.id,
    platform: chat.platform,
    title: chat.title || '',
    url: chat.url || '',
    tags: Array.isArray(chat.tags) ? chat.tags : [],
    tagsText: Array.isArray(chat.tags) ? chat.tags.join(' ') : '',
    folderId: chat.folderId ?? null,
    updatedAt: chat.updatedAt ?? null,
    content: (chat.messages || [])
      .map((m) => m.content || '')
      .join(' ')
      .slice(0, MAX_CHAT_CONTENT_BYTES),
  }));

  if (chatDocs.length > 0) {
    chatIndex.addAll(chatDocs);
  }

  const msgDocs: IndexedMessageDoc[] = messages.map((m) => ({
    id: m.id,
    chatId: m.chatId,
    platform: m.platform,
    anchorId: m.anchorId || String(m.index),
    role: m.role,
    content: m.content.slice(0, 8000),
  }));

  if (msgDocs.length > 0) {
    messageIndex.addAll(msgDocs);
  }

  indexReady = true;
}

export async function rebuildIndex(): Promise<void> {
  indexReady = false;
  chatIndex = null;
  messageIndex = null;
  await initSearchIndex();
}

export async function indexChat(chat: IncomingChat): Promise<void> {
  if (!indexReady || !chatIndex || !messageIndex) await initSearchIndex();
  if (!chatIndex || !messageIndex || !chat?.id) return;

  const existing = await db.chats.get(chat.id);
  const hasIncomingMsgs = Array.isArray(chat.messages) && chat.messages.length > 0;
  const sourceMessages = hasIncomingMsgs ? chat.messages! : existing?.messages || [];

  const content = sourceMessages
    .map((m) => m.content || '')
    .join(' ')
    .slice(0, MAX_CHAT_CONTENT_BYTES);

  const tags = Array.isArray(chat.tags) ? chat.tags : existing?.tags || [];

  const doc: IndexedChatDoc = {
    id: chat.id,
    platform: chat.platform || existing?.platform || 'chatgpt',
    title: chat.title || existing?.title || '',
    url: chat.url || existing?.url || '',
    tags,
    tagsText: tags.join(' '),
    folderId: chat.folderId ?? existing?.folderId ?? null,
    updatedAt: chat.updatedAt || existing?.updatedAt || new Date(),
    content,
  };

  if (chatIndex.has(doc.id)) {
    chatIndex.replace(doc);
  } else {
    chatIndex.add(doc);
  }

  if (hasIncomingMsgs) {
    const storedMsgs: MessageRecord[] = await db.messages.where('chatId').equals(chat.id).toArray();
    for (const m of storedMsgs) {
      const mDoc: IndexedMessageDoc = {
        id: m.id,
        chatId: m.chatId,
        platform: m.platform,
        anchorId: m.anchorId || String(m.index),
        role: m.role,
        content: m.content.slice(0, 8000),
      };
      if (messageIndex.has(mDoc.id)) {
        messageIndex.replace(mDoc);
      } else {
        messageIndex.add(mDoc);
      }
    }
  }
}

/**
 * Unified cross-AI search across local full-text MiniSearch (chats + messages)
 * merged with cross-origin metadata (`storage.local`) for all 4 platforms.
 */
export async function searchChats(
  query: string,
  options: SearchQueryOptions = {}
): Promise<GroupedSearchResults> {
  if (!indexReady || !chatIndex || !messageIndex) await initSearchIndex();
  if (!chatIndex || !messageIndex) return {};

  const trimmed = (query || '').trim();
  const platformFilter = options.platform && options.platform !== 'all' ? options.platform : undefined;
  const tagFilter = options.tag ? options.tag.toLowerCase() : undefined;
  const folderFilter = options.folderId;
  const limit = options.limit ?? 20;

  // Browse mode: allow filtering by tag or folder even when the query box is empty.
  if (!trimmed) {
    if (!tagFilter && !folderFilter) return {};

    const allChats = await db.chats.toArray();
    const seen = new Set<string>();
    const browsed: SearchResultItem[] = [];

    for (const c of allChats) {
      if (platformFilter && c.platform !== platformFilter) continue;
      if (folderFilter && c.folderId !== folderFilter) continue;
      const tags = Array.isArray(c.tags) ? c.tags : [];
      if (tagFilter && !tags.some((t) => t.toLowerCase() === tagFilter)) continue;

      seen.add(c.id);
      browsed.push({
        id: c.id,
        platform: c.platform,
        title: c.title || 'Untitled',
        url: c.url || '',
        deepLinkUrl: c.url || '',
        matchedSnippet: c.messages?.[0]?.content
          ? extractSnippet(String(c.messages[0].content), '')
          : '',
        tags,
        folderId: c.folderId ?? null,
        updatedAt: c.updatedAt ?? null,
        score: 1,
        crossOrigin: false,
        contentMatched: false,
      });
    }

    const allMeta = await getCrossOriginChatMeta();
    for (const meta of allMeta) {
      if (seen.has(meta.id)) continue;
      if (platformFilter && meta.platform !== platformFilter) continue;
      if (folderFilter && meta.folderId !== folderFilter) continue;
      const metaTags = Array.isArray(meta.tags) ? meta.tags : [];
      if (tagFilter && !metaTags.some((t) => t.toLowerCase() === tagFilter)) continue;

      seen.add(meta.id);
      browsed.push({
        id: meta.id,
        platform: meta.platform,
        title: meta.title || 'Untitled',
        url: meta.url || '',
        deepLinkUrl: meta.url || '',
        matchedSnippet: 'Cross-origin tagged chat',
        tags: metaTags,
        folderId: meta.folderId ?? null,
        updatedAt: meta.updatedAt ?? null,
        score: 0.9,
        crossOrigin: true,
        contentMatched: false,
      });
    }

    const grouped: GroupedSearchResults = {};
    let count = 0;
    for (const item of browsed) {
      if (count >= limit) break;
      if (!grouped[item.platform]) grouped[item.platform] = [];
      grouped[item.platform]!.push(item);
      count++;
    }
    return grouped;
  }

  // 1. Find best-matching message per chat for deep links + targeted snippets
  const msgHits = messageIndex.search(trimmed, {
    filter: platformFilter ? (r) => r.platform === platformFilter : undefined,
  });

  const bestMsgByChat = new Map<string, { anchorId: string; content: string; score: number }>();
  for (const hit of msgHits) {
    const chatId = String(hit.chatId);
    const existing = bestMsgByChat.get(chatId);
    if (!existing || hit.score > existing.score) {
      bestMsgByChat.set(chatId, {
        anchorId: String(hit.anchorId || ''),
        content: String(hit.content || ''),
        score: hit.score,
      });
    }
  }

  // 2. Query chat index (title + tags + combined body)
  const localHits = chatIndex.search(trimmed, {
    filter: platformFilter ? (r) => r.platform === platformFilter : undefined,
  });

  const seenIds = new Set<string>();
  const merged: SearchResultItem[] = [];

  for (const r of localHits) {
    if (seenIds.has(r.id)) continue;
    const tags = Array.isArray(r.tags) ? (r.tags as string[]) : [];
    const folderId = (r.folderId as string | null) ?? null;

    if (tagFilter && !tags.some((t) => t.toLowerCase() === tagFilter)) continue;
    if (folderFilter && folderId !== folderFilter) continue;

    seenIds.add(r.id);
    const bestMsg = bestMsgByChat.get(r.id);
    const url = String(r.url || '');
    const platform = r.platform as PlatformId;
    const snippetSource = bestMsg?.content || String(r.content || '');

    merged.push({
      id: r.id,
      platform,
      title: String(r.title || 'Untitled'),
      url,
      deepLinkUrl: bestMsg ? buildDeepLink(platform, url, bestMsg.anchorId) : url,
      matchedMessageId: bestMsg?.anchorId || undefined,
      matchedSnippet: extractSnippet(snippetSource, trimmed),
      tags,
      folderId,
      updatedAt: (r.updatedAt as Date | string | number | null) ?? null,
      score: r.score,
      crossOrigin: false,
      contentMatched: Boolean(bestMsg || snippetSource),
    });
  }

  // 3. Cross-origin metadata search (titles & tags across all 4 platforms)
  const allMeta = await getCrossOriginChatMeta();
  const terms = trimmed.toLowerCase().split(/\s+/).filter(Boolean);

  for (const meta of allMeta) {
    if (seenIds.has(meta.id)) continue;
    if (platformFilter && meta.platform !== platformFilter) continue;
    if (folderFilter && meta.folderId !== folderFilter) continue;
    const metaTags = Array.isArray(meta.tags) ? meta.tags : [];
    if (tagFilter && !metaTags.some((t) => t.toLowerCase() === tagFilter)) continue;

    const haystack = `${meta.title || ''} ${metaTags.join(' ')}`.toLowerCase();
    if (!terms.every((t) => haystack.includes(t))) continue;

    seenIds.add(meta.id);
    merged.push({
      id: meta.id,
      platform: meta.platform,
      title: meta.title || 'Untitled',
      url: meta.url || '',
      deepLinkUrl: meta.url || '',
      matchedSnippet: 'Cross-origin title match — open chat to index full content locally',
      tags: metaTags,
      folderId: meta.folderId ?? null,
      updatedAt: meta.updatedAt ?? null,
      score: 0.45,
      crossOrigin: true,
      contentMatched: false,
    });
  }

  // 4. Sort by relevance score descending, then apply limit & group by platform
  merged.sort((a, b) => b.score - a.score);

  const grouped: GroupedSearchResults = {};
  let count = 0;
  for (const item of merged) {
    if (count >= limit) break;
    if (!grouped[item.platform]) grouped[item.platform] = [];
    grouped[item.platform]!.push(item);
    count++;
  }

  return grouped;
}

export function removeFromIndex(chatId: string): void {
  if (chatIndex?.has(chatId)) {
    chatIndex.discard(chatId);
  }
}

export function getIndexStatus(): SearchIndexStatus {
  return {
    ready: indexReady,
    chatCount: chatIndex ? chatIndex.documentCount : 0,
    messageCount: messageIndex ? messageIndex.documentCount : 0,
  };
}
