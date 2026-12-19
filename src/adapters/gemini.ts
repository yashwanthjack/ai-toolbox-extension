import { PLATFORM_META } from '../core/types';
import type { PlatformAdapter } from './types';

const meta = PLATFORM_META.gemini;

const SIDEBAR_SELECTORS = [
  'side-navigation-content',
  '.overflow-container',
  'nav[aria-label*="conversation" i]',
  'nav[aria-label*="chat" i]',
  'bard-sidenav',
  'aside',
] as const;

const COMPOSER_SELECTORS = [
  'rich-textarea div[contenteditable="true"]',
  'div.ql-editor[contenteditable="true"]',
  'div[contenteditable="true"]',
  'textarea',
] as const;

export const geminiAdapter: PlatformAdapter = {
  id: meta.id,
  displayName: meta.displayName,
  brandColor: meta.brandColor,
  origin: meta.origin,
  hostPatterns: meta.hostPatterns,

  matchesHost(hostname) {
    return hostname === 'gemini.google.com';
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
    const match = pathname.match(/\/app\/([a-z0-9_-]+)/i);
    return match ? `gemini_${match[1]}` : null;
  },

  extractChatIdFromHref(href) {
    const match = href.match(/\/app\/([a-z0-9_-]+)/i);
    return match ? match[1] : null;
  },

  getChatLinkSelector() {
    return 'a[href*="/app/"]';
  },

  getChatUrl(rawId) {
    return `${meta.origin}/app/${rawId}`;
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
            id: `gemini_${rawId}`,
            platform: 'gemini',
            title: link.textContent?.trim() || 'Untitled',
            url: this.getChatUrl(rawId),
            messages: null,
            updatedAt: new Date(),
          });
        }

        link.addEventListener('dragstart', (e) => {
          const id = this.extractChatIdFromHref(link.getAttribute('href') || link.href);
          if (id && e.dataTransfer) {
            e.dataTransfer.setData('text/at-chat-id', `gemini_${id}`);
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
