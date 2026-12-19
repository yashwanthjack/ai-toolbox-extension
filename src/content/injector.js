/**
 * ISOLATED World Content Script — Main Injector
 *
 * Resolves the active AI platform adapter (ChatGPT, Claude, Gemini, Grok),
 * mounts Shadow DOM UI components, and streams captured chats into IndexedDB
 * + the MiniSearch full-text index.
 */

import { resolveAdapterByHost } from '../adapters/registry.ts';
import { safeRun } from '../utils/safe.ts';
import { indexChat } from '../db/search-index.js';
import { upsertChat, syncMetadataBridge } from '../db/db.js';
import { SidebarUI } from './ui/sidebar.js';
import { SearchModal } from './ui/search-modal.js';
import { PromptMenu } from './ui/prompt-menu.js';
import { SideDrawer } from './ui/side-drawer.js';
import shadowCSS from '../styles/shadow.css?inline';

const adapter = resolveAdapterByHost(window.location.hostname);

if (!adapter) {
  console.log('[AI Toolbox] Unsupported host, aborting injection:', window.location.hostname);
} else {
  init(adapter);
}

async function init(activeAdapter) {
  const platform = activeAdapter.id;
  console.log(`[AI Toolbox] Initializing on ${activeAdapter.displayName} (${platform})`);

  // Avoid double-injection on SPA navigations
  if (document.getElementById('ai-toolbox-root')) {
    console.log('[AI Toolbox] Already injected, skipping.');
    return;
  }

  const useInlineLeftSidebar = true;
  const sidebar = await waitForSidebar(activeAdapter, 10000);
  if (sidebar) {
    console.log('[AI Toolbox] Sidebar found:', sidebar.tagName, (sidebar.className || '').toString().slice(0, 60));
  } else {
    console.warn('[AI Toolbox] No sidebar found — injecting as floating panel');
  }

  const { host, shadowRoot } = createShadowHost(Boolean(sidebar));

  if (sidebar) {
    // Clear each platform's own fixed/absolute top-left header controls (e.g. Grok search icon, Claude rail header).
    const topOffsetMap = {
      grok: '52px',
      claude: '48px',
      gemini: '8px',
      chatgpt: '8px',
    };
    const topOffset = topOffsetMap[platform] || '8px';
    host.style.marginTop = topOffset;

    const innerVertical =
      platform === 'gemini'
        ? sidebar.querySelector('div[class*="overflow"], ul, nav') || sidebar
        : sidebar;
    innerVertical.insertBefore(host, innerVertical.firstChild);
  } else {
    host.style.cssText = `
      position: fixed;
      bottom: 80px;
      left: 16px;
      width: 240px;
      z-index: 999999;
      box-shadow: 0 8px 32px rgba(0,0,0,0.5);
      border-radius: 12px;
      overflow: hidden;
    `;
    document.body.appendChild(host);
  }

  const style = document.createElement('style');
  style.textContent = shadowCSS;
  shadowRoot.appendChild(style);

  renderSidebarContainer(shadowRoot);

  // Initialize UI components behind isolated error boundaries
  const sidebarUI = new SidebarUI(shadowRoot, platform);
  const searchModal = safeRun('SearchModal', () => new SearchModal(shadowRoot));
  const promptMenu = safeRun('PromptMenu', () => new PromptMenu(shadowRoot, platform));
  const sideDrawer = safeRun('SideDrawer', () => new SideDrawer(platform));

  void searchModal;
  void promptMenu;
  void sideDrawer;

  await sidebarUI.render();
  // Immediately mirror existing IndexedDB chats (e.g. after reinstall) to popup/storage.local
  void syncMetadataBridge();
  console.log(`[AI Toolbox] UI rendered on ${activeAdapter.displayName}`);

  // Serialized queue for captured chat data from main-world.js & adapter DOM hooks
  let indexQueue = Promise.resolve();
  let sidebarRenderTimer = null;
  const scheduleSidebarRender = () => {
    if (sidebarRenderTimer) return;
    sidebarRenderTimer = setTimeout(() => {
      sidebarRenderTimer = null;
      void sidebarUI.render();
    }, 500);
  };

  const enqueueChat = (chat) => {
    if (!chat?.id) return;
    indexQueue = indexQueue.then(async () => {
      try {
        await upsertChat(chat);
        await indexChat(chat);
        scheduleSidebarRender();
      } catch (err) {
        console.warn('[AI Toolbox] Indexing error:', err);
      }
    });
  };

  window.addEventListener('at_chat_captured', (e) => {
    enqueueChat(e.detail);
  });

  // Signal MAIN world interceptor to flush any chats captured before document_idle
  window.dispatchEvent(new CustomEvent('at_injector_ready'));

  // Re-attach inline sidebar if SPA rerenders replace the DOM node.
  const sidebarObserver = new MutationObserver(async () => {
    if (!document.contains(host)) {
      const nextSidebar = await waitForSidebar(activeAdapter, 3000);
      if (nextSidebar) {
        const innerVertical =
          platform === 'gemini'
            ? nextSidebar.querySelector('div[class*="overflow"], ul, nav') || nextSidebar
            : nextSidebar;
        innerVertical.insertBefore(host, innerVertical.firstChild);
        await sidebarUI.render();
      }
    }
  });
  sidebarObserver.observe(document.body, { childList: true, subtree: true });

  // Delegate SPA navigation and draggable chat hooks to the active adapter
  activeAdapter.watchNavigation(() => {
    setTimeout(() => sidebarUI.render(), 400);
  });

  activeAdapter.enableDraggableChats((chat) => {
    enqueueChat(chat);
  });
}

function createShadowHost(inSidebar = true) {
  const host = document.createElement('div');
  host.id = 'ai-toolbox-root';
  if (inSidebar) {
    host.style.cssText = 'display:block; width:100%; position:relative; z-index:10;';
  }
  const shadowRoot = host.attachShadow({ mode: 'open' });
  return { host, shadowRoot };
}

function renderSidebarContainer(shadowRoot) {
  const container = document.createElement('div');
  container.id = 'at-sidebar';
  container.className = 'at-sidebar';
  shadowRoot.appendChild(container);
}

function waitForSidebar(activeAdapter, timeout = 5000) {
  return new Promise((resolve) => {
    const found = activeAdapter.findSidebar();
    if (found) return resolve(found);

    const observer = new MutationObserver(() => {
      const el = activeAdapter.findSidebar();
      if (el) {
        observer.disconnect();
        resolve(el);
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });
    setTimeout(() => {
      observer.disconnect();
      resolve(null);
    }, timeout);
  });
}
