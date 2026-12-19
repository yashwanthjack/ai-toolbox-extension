import type { IncomingChat } from '../core/types';
import { PLATFORM_META } from '../core/types';
import type { PlatformAdapter } from './types';

const meta = PLATFORM_META.chatgpt;

const SIDEBAR_SELECTORS = [
  'nav[aria-label="Chat history"]',
  '[data-testid="sidebar-history"]',
  'nav[aria-label*="chat" i]',
  '[scrollable="true"]',
  'nav.flex-col',
  'aside',
] as const;

const COMPOSER_SELECTORS = [
  '#prompt-textarea',
  'textarea[data-id]',
  'div[contenteditable="true"][id="prompt-textarea"]',
  'textarea',
] as const;

export const chatgptAdapter: PlatformAdapter = {
  id: meta.id,
  displayName: meta.displayName,
  brandColor: meta.brandColor,
  origin: meta.origin,
  hostPatterns: meta.hostPatterns,

  matchesHost(hostname) {
    return hostname === 'chatgpt.com' || hostname.endsWith('.chatgpt.com');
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
    const match = pathname.match(/\/c\/([a-z0-9-]+)/i);
    return match ? `chatgpt_${match[1]}` : null;
  },

  extractChatIdFromHref(href) {
    const match = href.match(/\/c\/([a-z0-9-]+)/i);
    return match ? match[1] : null;
  },

  getChatLinkSelector() {
    return 'nav a[href^="/c/"], aside a[href^="/c/"], a[href*="/c/"]';
  },

  getChatUrl(rawId) {
    return `${meta.origin}/c/${rawId}`;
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
            id: `chatgpt_${rawId}`,
            platform: 'chatgpt',
            title: link.textContent?.trim() || 'Untitled',
            url: this.getChatUrl(rawId),
            messages: null,
            updatedAt: new Date(),
          });
        }

        link.addEventListener('dragstart', (e) => {
          const id = this.extractChatIdFromHref(link.getAttribute('href') || link.href);
          if (id && e.dataTransfer) {
            e.dataTransfer.setData('text/at-chat-id', `chatgpt_${id}`);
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
