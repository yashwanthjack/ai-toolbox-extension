/**
 * Compatibility facade — re-exports from typed `src/storage/`.
 * Existing UI modules continue importing `../db/db.js` without breaking.
 */
export {
  db,
  upsertChat,
  getAllChats,
  getMessagesForChat,
  getChatsInFolder,
  moveChatToFolder,
  togglePin,
  setChatTags,
  getFolders,
  createFolder,
  renameFolder,
  deleteFolder,
  getTags,
  createTag,
  getPrompts,
  createPrompt,
  updatePrompt,
  deletePrompt,
  incrementPromptUsage,
  getSetting,
  setSetting,
  FREE_LIMITS,
  checkLimit,
  syncMetadataBridge,
  scheduleMetadataSync,
  getCrossOriginChatMeta,
} from '../storage/repository.ts';
