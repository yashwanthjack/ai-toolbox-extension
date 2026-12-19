import { getAdapterById, inferPlatformFromChatId, resolveAdapterByHost } from '../adapters/registry';
import type {
  ChatMeta,
  ChatRecord,
  FolderRecord,
  IncomingChat,
  IncomingMessage,
  MessageRecord,
  MessageRole,
  PlatformId,
  PromptSnippet,
  TagRecord,
  Tier,
} from '../core/types';
import { hasStorageLocal, storageLocal } from '../utils/browser';
import { db } from './schema';

const META_STORAGE_KEY = 'at_chats_meta';
const FOLDERS_STORAGE_KEY = 'at_folders';
const TAGS_STORAGE_KEY = 'at_tags';
const PROMPTS_STORAGE_KEY = 'at_prompts';

const CODE_BLOCK_RE = /```[\s\S]*?```/;
const ARTIFACT_HINT_RE = /<antartifact|data-artifact|canvas/i;

function normalizeRole(role?: string): MessageRole {
  if (role === 'user' || role === 'assistant' || role === 'system' || role === 'tool') {
    return role;
  }
  if (role === 'human') return 'user';
  return 'assistant';
}

function toTimestampMs(value?: string | number | Date): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return Date.now();
}

function safeIsoDate(value: unknown): string {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? new Date(0).toISOString() : value.toISOString();
  }
  if (typeof value === 'number' || typeof value === 'string') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date(0).toISOString();
}

function toNormalizedMessages(chatId: string, platform: PlatformId, rawMessages: IncomingMessage[]): MessageRecord[] {
  return rawMessages
    .filter((m) => typeof m?.content === 'string' && m.content.trim().length > 0)
    .map((m, index) => {
      const content = m.content || '';
      const anchorId = m.anchorId || m.id || String(index);
      return {
        id: `${chatId}::${index}`,
        chatId,
        platform,
        role: normalizeRole(m.role),
        content,
        index,
        createdAt: toTimestampMs(m.timestamp),
        anchorId,
        hasCode: CODE_BLOCK_RE.test(content),
        hasArtifact: ARTIFACT_HINT_RE.test(content),
      };
    });
}

let syncTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Schedule a debounced metadata-only sync so bulk chat captures (e.g. 3000+ chats)
 * don't thrash `storage.local` with thousands of full-table writes.
 */
export function scheduleMetadataSync(delayMs = 250): void {
  if (!hasStorageLocal()) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    void syncMetadataBridge();
  }, delayMs);
}

/**
 * Mirror ONLY lightweight metadata (never raw message bodies) into `storage.local`
 * so all 4 platform origins and the extension popup stay in sync.
 */
export async function syncMetadataBridge(): Promise<void> {
  if (!hasStorageLocal()) return;
  try {
    const currentAdapter =
      typeof window !== 'undefined' ? resolveAdapterByHost(window.location.hostname) : null;
    if (!currentAdapter) return;

    const chats = await db.chats.toArray();
    if (chats.length === 0) return;

    // Write lightweight stat count first so the popup updates immediately even for large histories.
    await storageLocal.set({ stat_chats: chats.length });

    const stored = await storageLocal.get([META_STORAGE_KEY]);
    const metaMap = (stored[META_STORAGE_KEY] as Record<string, ChatMeta>) || {};

    for (const c of chats) {
      metaMap[c.id] = {
        id: c.id,
        platform: c.platform,
        title: c.title,
        url: c.url,
        folderId: c.folderId ?? null,
        tags: Array.isArray(c.tags) ? c.tags : [],
        isPinned: Boolean(c.isPinned),
        updatedAt: safeIsoDate(c.updatedAt),
        messageCount: Array.isArray(c.messages) ? c.messages.length : 0,
      };
    }

    await storageLocal.set({
      [META_STORAGE_KEY]: metaMap,
      stat_chats: Object.keys(metaMap).length,
    });
  } catch (e) {
    console.warn('[AI Toolbox] Metadata sync error:', e);
  }
}

export async function getCrossOriginChatMeta(): Promise<ChatMeta[]> {
  if (!hasStorageLocal()) return [];
  try {
    const stored = await storageLocal.get([META_STORAGE_KEY]);
    const metaMap = (stored[META_STORAGE_KEY] as Record<string, ChatMeta>) || {};
    return Object.values(metaMap);
  } catch {
    return [];
  }
}

// ─── Chats & Messages ────────────────────────────────────────────────────────

export async function upsertChat(chat: IncomingChat): Promise<void> {
  if (!chat?.id) return;

  const platform: PlatformId = chat.platform || inferPlatformFromChatId(chat.id);
  const existing = await db.chats.get(chat.id);
  const incomingMessages = Array.isArray(chat.messages) ? chat.messages : [];

  if (existing) {
    const updates: Partial<ChatRecord> = {
      title: chat.title && chat.title !== 'Untitled' ? chat.title : existing.title,
      url: chat.url || existing.url,
      updatedAt: chat.updatedAt || new Date(),
    };
    if (Array.isArray(chat.tags) && chat.tags.length > 0) {
      updates.tags = Array.from(new Set([...(existing.tags || []), ...chat.tags]));
    }
    if (incomingMessages.length > 0) {
      updates.messages = incomingMessages;
    }
    await db.chats.update(chat.id, updates);
  } else {
    const record: ChatRecord = {
      id: chat.id,
      platform,
      title: chat.title || 'Untitled',
      url: chat.url || (typeof window !== 'undefined' ? window.location.href : ''),
      messages: incomingMessages,
      folderId: chat.folderId ?? null,
      tags: Array.isArray(chat.tags) ? chat.tags : [],
      isPinned: Boolean(chat.isPinned),
      createdAt: chat.createdAt || new Date(),
      updatedAt: chat.updatedAt || new Date(),
    };
    await db.chats.put(record);
  }

  if (incomingMessages.length > 0) {
    const normalized = toNormalizedMessages(chat.id, platform, incomingMessages);
    await db.transaction('rw', db.messages, async () => {
      await db.messages.where('chatId').equals(chat.id).delete();
      if (normalized.length > 0) {
        await db.messages.bulkPut(normalized);
      }
    });
  }

  scheduleMetadataSync();
}

export async function getAllChats(platform?: PlatformId | 'all'): Promise<ChatRecord[]> {
  const localChats =
    platform && platform !== 'all'
      ? await db.chats.where('platform').equals(platform).toArray()
      : await db.chats.toArray();

  if (localChats.length === 0 && hasStorageLocal()) {
    const allMeta = await getCrossOriginChatMeta();
    const filtered =
      platform && platform !== 'all' ? allMeta.filter((c) => c.platform === platform) : allMeta;
    return filtered.map((m) => ({
      id: m.id,
      platform: m.platform,
      title: m.title,
      url: m.url,
      messages: [],
      folderId: m.folderId ?? null,
      tags: Array.isArray(m.tags) ? m.tags : [],
      isPinned: Boolean(m.isPinned),
      createdAt: m.updatedAt,
      updatedAt: m.updatedAt,
    }));
  }

  return localChats;
}

export async function getMessagesForChat(chatId: string): Promise<MessageRecord[]> {
  const rows = await db.messages.where('chatId').equals(chatId).sortBy('index');
  if (rows.length > 0) return rows;

  const chat = await db.chats.get(chatId);
  if (chat?.messages?.length) {
    return toNormalizedMessages(chat.id, chat.platform, chat.messages);
  }
  return [];
}

export async function getChatsInFolder(folderId: string): Promise<ChatRecord[]> {
  return db.chats.where('folderId').equals(folderId).toArray();
}

export async function moveChatToFolder(chatId: string, folderId: string | null): Promise<void> {
  const existing = await db.chats.get(chatId);
  if (existing) {
    await db.chats.update(chatId, { folderId, updatedAt: new Date() });
  } else {
    const platform = inferPlatformFromChatId(chatId);
    const rawId = chatId.replace(/^(chatgpt|claude|gemini|grok)_/, '');
    await db.chats.add({
      id: chatId,
      platform,
      title: 'Saved Chat',
      url: getAdapterById(platform).getChatUrl(rawId),
      messages: [],
      folderId,
      tags: [],
      isPinned: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }
  await syncMetadataBridge();
}

export async function togglePin(chatId: string): Promise<boolean> {
  const chat = await db.chats.get(chatId);
  if (!chat) return false;
  const nextPinned = !chat.isPinned;
  await db.chats.update(chatId, { isPinned: nextPinned, updatedAt: new Date() });
  await syncMetadataBridge();
  return nextPinned;
}

export async function setChatTags(chatId: string, tags: string[]): Promise<void> {
  const uniqueTags = Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean)));
  const chat = await db.chats.get(chatId);
  if (chat) {
    await db.chats.update(chatId, { tags: uniqueTags, updatedAt: new Date() });
    await syncMetadataBridge();
  }
}

// ─── Shared Nested Folders ───────────────────────────────────────────────────

export async function getFolders(platform?: PlatformId | 'all'): Promise<FolderRecord[]> {
  let all: FolderRecord[] = [];
  if (hasStorageLocal()) {
    const res = await storageLocal.get([FOLDERS_STORAGE_KEY]);
    if (Array.isArray(res[FOLDERS_STORAGE_KEY])) {
      all = res[FOLDERS_STORAGE_KEY] as FolderRecord[];
    }
  }
  if (all.length === 0) {
    all = await db.folders.orderBy('order').toArray();
  }
  all = all
    .map((f) => ({ ...f, parentId: f.parentId ?? null, platform: f.platform || 'all' }))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  if (platform && platform !== 'all') {
    return all.filter((f) => f.platform === platform || f.platform === 'all');
  }
  return all;
}

export async function createFolder({
  name,
  platform = 'all',
  parentId = null,
  color,
}: {
  name: string;
  platform?: PlatformId | 'all';
  parentId?: string | null;
  color?: string;
}): Promise<string> {
  const all = await getFolders('all');
  const id = `folder_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const newFolder: FolderRecord = {
    id,
    name,
    parentId,
    platform,
    color,
    order: all.length,
    createdAt: new Date().toISOString(),
  };
  all.push(newFolder);

  if (hasStorageLocal()) {
    await storageLocal.set({ [FOLDERS_STORAGE_KEY]: all, stat_folders: all.length });
  }
  await db.folders.put(newFolder);
  return id;
}

export async function renameFolder(id: string, name: string): Promise<void> {
  const all = await getFolders('all');
  const updated = all.map((f) => (f.id === id ? { ...f, name } : f));
  if (hasStorageLocal()) {
    await storageLocal.set({ [FOLDERS_STORAGE_KEY]: updated });
  }
  await db.folders.update(id, { name });
}

export async function deleteFolder(id: string): Promise<void> {
  const all = await getFolders('all');
  // Re-parent direct children to root so nested trees never orphan chats.
  const updated = all
    .filter((f) => f.id !== id)
    .map((f) => (f.parentId === id ? { ...f, parentId: null } : f));
  if (hasStorageLocal()) {
    await storageLocal.set({ [FOLDERS_STORAGE_KEY]: updated, stat_folders: updated.length });
  }
  await db.folders.delete(id);
  await db.folders.where('parentId').equals(id).modify({ parentId: null });
  await db.chats.where('folderId').equals(id).modify({ folderId: null });
}

// ─── Shared Tags ─────────────────────────────────────────────────────────────

export async function getTags(): Promise<TagRecord[]> {
  let list: TagRecord[] = [];
  if (hasStorageLocal()) {
    const res = await storageLocal.get([TAGS_STORAGE_KEY]);
    if (Array.isArray(res[TAGS_STORAGE_KEY])) {
      list = res[TAGS_STORAGE_KEY] as TagRecord[];
    }
  }
  if (list.length === 0) {
    list = await db.tags.toArray();
  }
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

export async function createTag(name: string, color = '#df6b4b'): Promise<TagRecord> {
  const normalized = name.trim();
  const list = await getTags();
  const existing = list.find((t) => t.name.toLowerCase() === normalized.toLowerCase());
  if (existing) return existing;

  const tag: TagRecord = {
    id: `tag_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: normalized,
    color,
    createdAt: new Date().toISOString(),
  };
  list.push(tag);
  if (hasStorageLocal()) {
    await storageLocal.set({ [TAGS_STORAGE_KEY]: list });
  }
  await db.tags.put(tag);
  return tag;
}

// ─── Prompt Snippets ─────────────────────────────────────────────────────────

export async function getPrompts(): Promise<PromptSnippet[]> {
  let list: PromptSnippet[] = [];
  if (hasStorageLocal()) {
    const res = await storageLocal.get([PROMPTS_STORAGE_KEY]);
    if (Array.isArray(res[PROMPTS_STORAGE_KEY])) {
      list = res[PROMPTS_STORAGE_KEY] as PromptSnippet[];
    }
  }
  if (list.length === 0) {
    list = await db.prompts.orderBy('usageCount').reverse().toArray();
  }
  return list.sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0));
}

export async function createPrompt({
  title,
  body,
  tags = [],
}: {
  title: string;
  body: string;
  tags?: string[];
}): Promise<string> {
  const all = await getPrompts();
  const id = `prompt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const newPrompt: PromptSnippet = {
    id,
    title,
    body,
    tags,
    usageCount: 0,
    createdAt: new Date().toISOString(),
  };
  all.push(newPrompt);

  if (hasStorageLocal()) {
    await storageLocal.set({ [PROMPTS_STORAGE_KEY]: all, stat_prompts: all.length });
  }
  await db.prompts.put(newPrompt);
  return id;
}

export async function updatePrompt(id: string, changes: Partial<PromptSnippet>): Promise<void> {
  const all = await getPrompts();
  const updated = all.map((p) => (p.id === id ? { ...p, ...changes } : p));
  if (hasStorageLocal()) {
    await storageLocal.set({ [PROMPTS_STORAGE_KEY]: updated });
  }
  await db.prompts.update(id, changes);
}

export async function deletePrompt(id: string): Promise<void> {
  const all = await getPrompts();
  const updated = all.filter((p) => p.id !== id);
  if (hasStorageLocal()) {
    await storageLocal.set({ [PROMPTS_STORAGE_KEY]: updated, stat_prompts: updated.length });
  }
  await db.prompts.delete(id);
}

export async function incrementPromptUsage(id: string): Promise<void> {
  const all = await getPrompts();
  const updated = all.map((p) =>
    p.id === id ? { ...p, usageCount: (p.usageCount || 0) + 1 } : p
  );
  if (hasStorageLocal()) {
    await storageLocal.set({ [PROMPTS_STORAGE_KEY]: updated });
  }
  const p = await db.prompts.get(id);
  if (p) await db.prompts.update(id, { usageCount: (p.usageCount || 0) + 1 });
}

// ─── Settings & Tier Limits ──────────────────────────────────────────────────

export async function getSetting<T = unknown>(key: string, defaultValue: T = null as T): Promise<T> {
  if (hasStorageLocal()) {
    const res = await storageLocal.get([`setting_${key}`]);
    if (res[`setting_${key}`] !== undefined) return res[`setting_${key}`] as T;
  }
  const row = await db.settings.get(key);
  return row ? (row.value as T) : defaultValue;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  if (hasStorageLocal()) {
    await storageLocal.set({ [`setting_${key}`]: value });
  }
  await db.settings.put({ key, value });
}

export const FREE_LIMITS = {
  folders: 10,
  prompts: 20,
  searchResults: 10,
} as const;

export async function checkLimit(resource: 'folders' | 'prompts'): Promise<{
  allowed: boolean;
  count?: number;
  limit?: number;
}> {
  const tier = await getSetting<Tier>('tier', 'free');
  if (tier === 'pro') return { allowed: true };

  const count =
    resource === 'folders' ? (await getFolders('all')).length : (await getPrompts()).length;
  const limit = FREE_LIMITS[resource];
  return { allowed: count < limit, count, limit };
}

export { db };
