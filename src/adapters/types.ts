import type { IncomingChat, PlatformId } from '../core/types';

/**
 * Contract every AI platform adapter implements.
 * Isolates fragile DOM selectors & URL patterns from core extension logic.
 */
export interface PlatformAdapter {
  readonly id: PlatformId;
  readonly displayName: string;
  readonly brandColor: string;
  readonly origin: string;
  readonly hostPatterns: readonly string[];

  /** Return true when the given hostname belongs to this platform. */
  matchesHost(hostname: string): boolean;

  /** Ordered fallback CSS selectors for the platform's sidebar container. */
  getSidebarSelectors(): readonly string[];

  /** Find the live sidebar element, or null if not yet mounted. */
  findSidebar(): Element | null;

  /** Ordered fallback selectors for the chat message composer input. */
  getComposerSelectors(): readonly string[];

  /** Find the active chat composer element (textarea or contenteditable). */
  findComposerInput(): HTMLElement | null;

  /** Extract the canonical composite chat ID (`${platform}_${rawId}`) from the current URL. */
  getCurrentChatId(pathname?: string): string | null;

  /** Extract raw platform-native chat ID from a link href. */
  extractChatIdFromHref(href: string): string | null;

  /** Selector matching clickable conversation links in the sidebar. */
  getChatLinkSelector(): string;

  /** Canonical URL for a chat ID (raw ID without prefix). */
  getChatUrl(rawId: string): string;

  /**
   * Deep link to a specific message inside a chat.
   * Uses native anchor where supported, falling back to a hash fragment
   * (`#at-msg=<id>`) our content script can scroll/highlight on load.
   */
  getMessageDeepLink(chatUrl: string, messageAnchorId?: string): string;

  /** Make native sidebar chat links draggable into AI Toolbox folders. */
  enableDraggableChats(onCapture: (chat: IncomingChat) => void): () => void;

  /** Watch SPA route transitions and invoke callback with the new pathname. */
  watchNavigation(callback: (pathname: string) => void): () => void;
}
