/**
 * Compatibility facade — re-exports from typed `src/search/indexer.ts`.
 */
export {
  initSearchIndex,
  rebuildIndex,
  indexChat,
  searchChats,
  removeFromIndex,
  getIndexStatus,
} from '../search/indexer.ts';
