import { PLATFORM_META } from '../core/types';
import type { PlatformAdapter } from './types';

const meta = PLATFORM_META.claude;

const SIDEBAR_SELECTORS = [
  '[data-testid="sidebar"]',
  'nav[aria-label="Conversation list"]',
  'nav[aria-label*="conversation" i]',
  'aside',
  'div[class*="sidebar"]',
] as const;

const COMPOSER_SELECTORS = [
  'div.ProseMirror[contenteditable="true"]',
  'fieldset div[contenteditable="true"]',
  'div[contenteditable="true"]',
  'textarea',
] as const;

export const claudeAdapter: PlatformAdapter = {
  id: meta.id,
  displayName: meta.displayName,
  brandColor: meta.brandColor,
  origin: meta.origin,
  hostPatterns: meta.hostPatterns,

  matchesHost(hostname) {
    return hostname === 'claude.ai' || hostname.endsWith('.claude.ai');
  },

  getSidebarSelectors() {
    return SIDEBAR_SELECTORS;
  },

  findSidebar() {
    for (const sel of SIDEBAR_SELECTORS) {
      const el = document.querySelector(sel);
      if (el) return el;
    }
    return null;
  },

  getComposerSelectors() {
    return COMPOSER_SELECTORS;
  },

  findComposerInput() {
    for (const sel of COMPOSER_SELECTORS) {
      const el = document.querySelector(sel) as HTMLElement | null;
      if (el) return el;
    }
    return null;
  },

  getCurrentChatId(pathname = window.location.pathname) {
    const match = pathname.match(/\/chat\/([a-z0-9-]+)/i);
    return match ? `claude_${match[1]}` : null;
  },

  extractChatIdFromHref(href) {
    const match = href.match(/\/chat\/([a-z0-9-]+)/i);
    return match ? match[1] : null;
  },

  getChatLinkSelector() {
    return 'a[href^="/chat/"]';
  },

  getChatUrl(rawId) {
    return `${meta.origin}/chat/${rawId}`;
  },

  getMessageDeepLink(chatUrl, messageAnchorId) {
    if (!messageAnchorId) return chatUrl;
    return `${chatUrl.split('#')[0]}#at-msg=${encodeURIComponent(messageAnchorId)}`;
  },

  enableDraggableChats(onCapture) {
    const makeLinks = () => {
      document.querySelectorAll<HTMLAnchorElement>(this.getChatLinkSelector()).forEach((link) => {
        const flagged = link as HTMLAnchorElement & { _atDraggable?: boolean };
        if (flagged._atDraggable) return;
        flagged._atDraggable = true;
        link.draggable = true;

        const rawId = this.extractChatIdFromHref(link.getAttribute('href') || link.href);
        if (rawId) {
          onCapture({
            id: `claude_${rawId}`,
            platform: 'claude',
            title: link.textContent?.trim() || 'Untitled',
            url: this.getChatUrl(rawId),
            messages: null,
            updatedAt: new Date(),
          });
        }

        link.addEventListener('dragstart', (e) => {
          const id = this.extractChatIdFromHref(link.getAttribute('href') || link.href);
          if (id && e.dataTransfer) {
            e.dataTransfer.setData('text/at-chat-id', `claude_${id}`);
            e.dataTransfer.effectAllowed = 'move';
          }
        });
      });
    };

    const obs = new MutationObserver(makeLinks);
    obs.observe(document.body, { childList: true, subtree: true });
    makeLinks();
    return () => obs.disconnect();
  },

  watchNavigation(callback) {
    let lastPath = window.location.pathname;
    const notify = () => {
      if (window.location.pathname !== lastPath) {
        lastPath = window.location.pathname;
        callback(lastPath);
      }
    };
    const obs = new MutationObserver(notify);
    obs.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('popstate', notify);
    return () => {
      obs.disconnect();
      window.removeEventListener('popstate', notify);
    };
  },
};
