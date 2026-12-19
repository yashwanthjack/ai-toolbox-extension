/**
 * Core domain types for AI Toolbox v1.
 * Shared across storage, search, platform adapters, background worker, and UI.
 * Zero runtime overhead — erased by Vite during build.
 */

export type PlatformId = 'chatgpt' | 'claude' | 'gemini' | 'grok';

export const ALL_PLATFORMS: readonly PlatformId[] = [
  'chatgpt',
  'claude',
  'gemini',
  'grok',
] as const;

export interface PlatformInfo {
  id: PlatformId;
  displayName: string;
  brandColor: string;
  origin: string;
  hostPatterns: readonly string[];
}

export const PLATFORM_META: Record<PlatformId, PlatformInfo> = {
  chatgpt: {
    id: 'chatgpt',
    displayName: 'ChatGPT',
    brandColor: '#10a37f',
    origin: 'https://chatgpt.com',
    hostPatterns: ['https://chatgpt.com/*'],
  },
  claude: {
    id: 'claude',
    displayName: 'Claude',
    brandColor: '#d97706',
    origin: 'https://claude.ai',
    hostPatterns: ['https://claude.ai/*'],
  },
  gemini: {
    id: 'gemini',
    displayName: 'Gemini',
    brandColor: '#3b82f6',
    origin: 'https://gemini.google.com',
    hostPatterns: ['https://gemini.google.com/*'],
  },
  grok: {
    id: 'grok',
    displayName: 'Grok',
    brandColor: '#94a3b8',
    origin: 'https://grok.com',
    hostPatterns: ['https://grok.com/*'],
  },
};

export type MessageRole = 'user' | 'assistant' | 'system' | 'tool';

/** Raw conversation message — stored locally in IndexedDB only, never synced. */
export interface MessageRecord {
  /** Composite key: `${chatId}::${index}` or platform message ID */
  id: string;
  chatId: string;
  platform: PlatformId;
  role: MessageRole;
  content: string;
  index: number;
  createdAt: number;
  /** Optional native message anchor/id for deep-link jumping */
  anchorId?: string;
  /** Optional artifact/code metadata for Milestone 4 filtering */
  hasCode?: boolean;
  hasArtifact?: boolean;
}

/** Incoming message shape from platform capture scripts or DOM scrapers. */
export interface IncomingMessage {
  id?: string;
  role?: MessageRole | string;
  content?: string;
  timestamp?: string | number | Date;
  anchorId?: string;
}

/** Lightweight chat record stored in IndexedDB (`chats` table). */
export interface ChatRecord {
  /** Composite key: `${platform}_${rawId}` */
  id: string;
  platform: PlatformId;
  title: string;
  url: string;
  /** Inline messages kept for fast v1 compatibility; canonical rows live in `messages` */
  messages: IncomingMessage[];
  folderId: string | null;
  tags: string[];
  isPinned: boolean;
  createdAt: Date | string | number;
  updatedAt: Date | string | number;
}

/** Incoming chat payload from network interceptor or DOM scraper. */
export interface IncomingChat {
  id: string;
  platform: PlatformId;
  title?: string;
  url?: string;
  messages?: IncomingMessage[] | null;
  folderId?: string | null;
  tags?: string[];
  isPinned?: boolean;
  createdAt?: Date | string | number;
  updatedAt?: Date | string | number;
}

/** Sync-eligible lightweight metadata shared across origins via storage.local. */
export interface ChatMeta {
  id: string;
  platform: PlatformId;
  title: string;
  url: string;
  folderId: string | null;
  tags: string[];
  isPinned: boolean;
  updatedAt: string | number | Date;
  messageCount?: number;
}

/** Shared nested folder node across all 4 platforms. */
export interface FolderRecord {
  id: string;
  name: string;
  /** null = root level; string = nested subfolder parent ID */
  parentId: string | null;
  /** 'all' for shared cross-platform folders (default in v1) */
  platform: PlatformId | 'all';
  color?: string;
  order: number;
  createdAt: string;
}

/** Shared cross-platform tag. */
export interface TagRecord {
  id: string;
  name: string;
  color: string;
  createdAt: string;
}

/** Prompt snippet supporting `//` trigger and `{{variable}}` placeholders. */
export interface PromptSnippet {
  id: string;
  title: string;
  body: string;
  tags: string[];
  usageCount: number;
  createdAt: string;
}

export interface SettingRecord {
  key: string;
  value: unknown;
}

/** Tracks optional metadata-only sync state (never stores raw message content). */
export interface SyncMetaRecord {
  /** Composite key: `${entityType}:${entityId}` */
  id: string;
  entityType: 'folder' | 'tag' | 'prompt' | 'pin' | 'chatMeta';
  entityId: string;
  updatedAt: number;
  lastSyncedAt: number | null;
  dirty: boolean;
  deleted?: boolean;
}

/** Search result returned by the unified cross-AI search engine. */
export interface SearchResultItem {
  id: string;
  platform: PlatformId;
  title: string;
  url: string;
  /** Deep link to the best-matching message when available */
  deepLinkUrl: string;
  matchedMessageId?: string;
  matchedSnippet: string;
  tags: string[];
  folderId: string | null;
  updatedAt: Date | string | number | null;
  score: number;
  /** True when matched via cross-origin metadata rather than local full-text index */
  crossOrigin: boolean;
  /** True when full message body matched locally */
  contentMatched: boolean;
}

export type GroupedSearchResults = Partial<Record<PlatformId, SearchResultItem[]>>;

export interface SearchQueryOptions {
  platform?: PlatformId | 'all';
  tag?: string;
  folderId?: string;
  limit?: number;
}

export interface SearchIndexStatus {
  ready: boolean;
  chatCount: number;
  messageCount: number;
}

export type Tier = 'free' | 'pro';
