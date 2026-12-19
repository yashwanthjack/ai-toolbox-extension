import Dexie, { type EntityTable } from 'dexie';
import type {
  ChatRecord,
  FolderRecord,
  MessageRecord,
  PromptSnippet,
  SettingRecord,
  SyncMetaRecord,
  TagRecord,
} from '../core/types';

/**
 * AI Toolbox v1 — Local-First IndexedDB Schema (Dexie v2)
 *
 * Privacy invariant:
 *   Raw conversation content (`messages` table & `chats.messages`) stays strictly
 *   in local IndexedDB. Only lightweight metadata is mirrored to `storage.local`
 *   for cross-origin discovery (folders, tags, pinned flags, titles, URLs).
 */
export class AIToolboxDB extends Dexie {
  chats!: EntityTable<ChatRecord, 'id'>;
  messages!: EntityTable<MessageRecord, 'id'>;
  folders!: EntityTable<FolderRecord, 'id'>;
  tags!: EntityTable<TagRecord, 'id'>;
  prompts!: EntityTable<PromptSnippet, 'id'>;
  settings!: EntityTable<SettingRecord, 'key'>;
  syncMeta!: EntityTable<SyncMetaRecord, 'id'>;

  constructor() {
    super('AIToolbox');

    // Legacy v1 schema kept intact so existing users upgrade smoothly.
    this.version(1).stores({
      chats: '&id, platform, folderId, isPinned, createdAt, updatedAt',
      folders: '&id, platform, order',
      prompts: '&id, usageCount, createdAt',
      settings: '&key',
    });

    // v2 schema: normalized messages for deep-link search, nested folders, shared tags.
    this.version(2)
      .stores({
        chats: '&id, platform, folderId, *tags, isPinned, createdAt, updatedAt',
        messages: '&id, chatId, platform, role, index, createdAt',
        folders: '&id, parentId, platform, order, name',
        tags: '&id, &name, color',
        prompts: '&id, usageCount, *tags, createdAt',
        settings: '&key',
      })
      .upgrade(async (tx) => {
        await tx
          .table('folders')
          .toCollection()
          .modify((folder: Partial<FolderRecord>) => {
            if (folder.parentId === undefined) folder.parentId = null;
            if (!folder.platform) folder.platform = 'all';
          });

        await tx
          .table('chats')
          .toCollection()
          .modify((chat: Partial<ChatRecord>) => {
            if (!Array.isArray(chat.tags)) chat.tags = [];
            if (chat.folderId === undefined) chat.folderId = null;
          });
      });

    // v3 schema: add syncMeta table for opt-in encrypted metadata-only sync tracking.
    this.version(3).stores({
      chats: '&id, platform, folderId, *tags, isPinned, createdAt, updatedAt',
      messages: '&id, chatId, platform, role, index, createdAt',
      folders: '&id, parentId, platform, order, name',
      tags: '&id, &name, color',
      prompts: '&id, usageCount, *tags, createdAt',
      settings: '&key',
      syncMeta: '&id, entityType, entityId, dirty, lastSyncedAt, updatedAt',
    });
  }
}

export const db = new AIToolboxDB();
