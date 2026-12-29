import { ALL_PLATFORMS, PLATFORM_META } from '../../core/types.ts';
import { getAdapterById } from '../../adapters/registry.ts';
import {
  getAllChats,
  getChatsInFolder,
  getFolders,
  getPrompts,
  getSetting,
  getTags,
  moveChatToFolder,
  setChatTags,
  upsertChat,
  FREE_LIMITS,
} from '../../db/db.js';
import { getIndexStatus, initSearchIndex, searchChats } from '../../db/search-index.js';
import { extractCurrentChatTitle, extractMessagesFromDOM } from '../../export/dom-extractor.ts';
import { chatRecordToExportable, exportChats } from '../../export/exporter.ts';
import { getHandoffTargetUrl, packConversationContext } from '../../handoff/packer.ts';
import shadowCSS from '../../styles/shadow.css?inline';

const DOCK_Y_KEY = 'at_dock_top_pct';

/**
 * Simplify-inspired Right-Edge Dock Handle + Slide-Out Drawer
 * Styled in the Sandcastle warm obsidian theme.
 * Works identically on ChatGPT, Claude, Gemini, and Grok.
 */
export class SideDrawer {
  constructor(platform) {
    this.platform = platform;
    this.isOpen = false;
    this.activeTab = 'actions'; // 'actions' | 'search' | 'organize'
    this.activePlatform = 'all';
    this.activeTag = null;
    this.lastQuery = '';
    this.debounceTimer = null;
    this.portalShadow = this._getPortalShadow();
    this._mount();
  }

  _getPortalShadow() {
    let host = document.getElementById('at-drawer-portal-root');
    if (!host) {
      host = document.createElement('div');
      host.id = 'at-drawer-portal-root';
      document.body.appendChild(host);
      const shadow = host.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = shadowCSS;
      shadow.appendChild(style);
    }
    return host.shadowRoot;
  }

  _getSavedTopPct() {
    try {
      const raw = Number(localStorage.getItem(DOCK_Y_KEY));
      if (Number.isFinite(raw) && raw >= 12 && raw <= 82) return raw;
    } catch {
      // Ignore storage access errors
    }
    return 36;
  }

  _mount() {
    if (this.portalShadow.getElementById('at-dock-handle')) return;

    const topPct = this._getSavedTopPct();

    const handle = document.createElement('div');
    handle.id = 'at-dock-handle';
    handle.className = 'at-dock-handle';
    handle.style.top = `${topPct}vh`;
    handle.innerHTML = `
      <button type="button" class="at-dock-dismiss" id="at-dock-dismiss" title="Hide handle for this tab">×</button>
      <button type="button" class="at-dock-main" id="at-dock-open" title="Open CarryOn Drawer">
        <span class="at-dock-dots" aria-hidden="true">
          <span class="at-dock-dot-terra"></span>
          <span class="at-dock-dot-sage"></span>
        </span>
      </button>
      <div class="at-dock-grip" id="at-dock-grip" title="Drag vertically to reposition">
        <span></span><span></span>
        <span></span><span></span>
        <span></span><span></span>
      </div>
    `;

    const drawer = document.createElement('aside');
    drawer.id = 'at-side-drawer';
    drawer.className = 'at-side-drawer';
    drawer.setAttribute('aria-label', 'CarryOn Side Drawer');

    this.portalShadow.appendChild(handle);
    this.portalShadow.appendChild(drawer);

    this._bindHandleEvents(handle, drawer);
  }

  _bindHandleEvents(handle, drawer) {
    handle.querySelector('#at-dock-dismiss')?.addEventListener('click', (e) => {
      e.stopPropagation();
      handle.style.display = 'none';
    });

    handle.querySelector('#at-dock-open')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.open();
    });

    // Vertical drag via the 6-dot grip handle
    const grip = handle.querySelector('#at-dock-grip');
    grip?.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();

      const onMove = (ev) => {
        const pct = Math.min(82, Math.max(12, (ev.clientY / window.innerHeight) * 100));
        handle.style.top = `${pct.toFixed(1)}vh`;
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        const pct = parseFloat(handle.style.top) || 36;
        try {
          localStorage.setItem(DOCK_Y_KEY, String(pct));
        } catch {
          // Ignore
        }
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });

    // Escape closes the drawer
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen) {
        this.close();
      }
    });

    // Stop page shortcuts from hijacking typing inside drawer
    drawer.addEventListener('keydown', (e) => e.stopPropagation());
    drawer.addEventListener('keyup', (e) => e.stopPropagation());
  }

  async open(tab) {
    if (tab) this.activeTab = tab;
    this.isOpen = true;
    const handle = this.portalShadow.getElementById('at-dock-handle');
    const drawer = this.portalShadow.getElementById('at-side-drawer');
    if (handle) handle.classList.add('at-dock-hidden');
    if (drawer) drawer.classList.add('at-drawer-open');
    await this._renderDrawer();
  }

  close() {
    this.isOpen = false;
    const handle = this.portalShadow.getElementById('at-dock-handle');
    const drawer = this.portalShadow.getElementById('at-side-drawer');
    if (handle) handle.classList.remove('at-dock-hidden');
    if (drawer) drawer.classList.remove('at-drawer-open');
  }

  async _renderDrawer() {
    const drawer = this.portalShadow.getElementById('at-side-drawer');
    if (!drawer) return;

    await initSearchIndex();
    const status = getIndexStatus();
    const [folders, tags, allChats, prompts, tier, accountEmail, accountName, authToken] = await Promise.all([
      getFolders('all'),
      getTags(),
      getAllChats('all'),
      getPrompts(),
      getSetting('tier', 'free'),
      getSetting('accountEmail', ''),
      getSetting('accountName', ''),
      getSetting('authToken', null),
    ]);

    const isPro = tier === 'pro';
    const isSignedIn = Boolean(authToken && accountEmail);
    const initial = String(accountName || accountEmail || 'U').trim().charAt(0).toUpperCase();
    const chatTotal = status.chatCount || allChats.length;

    const accountPillHtml = isSignedIn
      ? `<a href="https://westrel.tech/account" target="_blank" rel="noreferrer noopener" class="at-drawer-acct ${isPro ? 'at-drawer-acct-pro' : ''}" title="Signed in as ${this._esc(accountEmail)}">
           <span class="at-drawer-avatar">${this._esc(initial)}</span>
           <span class="at-drawer-acct-dot"></span>
           <span>${isPro ? 'PRO ✦' : 'FREE'}</span>
         </a>`
      : `<a href="https://westrel.tech/account" target="_blank" rel="noreferrer noopener" class="at-drawer-acct" title="Sign in to sync your Westrel account">Sign in</a>`;

    const bodyHtml =
      this.activeTab === 'search'
        ? this._renderSearchTab(tags)
        : this.activeTab === 'organize'
          ? this._renderOrganizeTab(folders, tags, allChats)
          : this._renderActionsTab(prompts, { isPro, isSignedIn, chatTotal });

    drawer.innerHTML = `
      <div class="at-drawer-header">
        <div class="at-drawer-brand">
          <span class="at-dock-dots" aria-hidden="true">
            <span class="at-dock-dot-terra"></span>
            <span class="at-dock-dot-sage"></span>
          </span>
          <span class="at-drawer-brand-text">CarryOn</span>
        </div>
        <div class="at-drawer-head-right">
          ${accountPillHtml}
          <button type="button" class="at-drawer-close" id="at-drawer-close" title="Collapse drawer">›</button>
        </div>
      </div>

      <div class="at-drawer-tabs">
        <button type="button" class="at-drawer-tab ${this.activeTab === 'actions' ? 'at-tab-active' : ''}" data-tab="actions">Carry &amp; Export</button>
        <button type="button" class="at-drawer-tab ${this.activeTab === 'search' ? 'at-tab-active' : ''}" data-tab="search">Search</button>
        <button type="button" class="at-drawer-tab ${this.activeTab === 'organize' ? 'at-tab-active' : ''}" data-tab="organize">Organize</button>
      </div>

      <div class="at-drawer-body" id="at-drawer-body">
        ${bodyHtml}
      </div>

      <div class="at-drawer-footer">
        <span class="at-local-indicator"><span class="at-local-dot"></span>local</span>
        <span class="at-drawer-stat">${status.chatCount || allChats.length} chats · ${PLATFORM_META[this.platform]?.displayName || this.platform}</span>
      </div>
    `;

    this._bindDrawerEvents(drawer);

    if (this.activeTab === 'search') {
      const input = drawer.querySelector('#at-drawer-search-input');
      if (input) {
        input.value = this.lastQuery;
        input.focus();
      }
      if (this.lastQuery || this.activeTag) {
        void this._performDrawerSearch(drawer);
      }
    }
  }

  _renderActionsTab(prompts, { isPro = false, isSignedIn = false, chatTotal = 0 } = {}) {
    const targets = ALL_PLATFORMS.filter((id) => id !== this.platform);
    const title = extractCurrentChatTitle();
    const adapter = getAdapterById(this.platform);
    const currentId = adapter.getCurrentChatId();

    const promoHtml = !isPro
      ? `
      <div class="at-drawer-promo">
        <div class="at-drawer-promo-head">
          <span class="at-drawer-promo-badge">CARRYON PRO</span>
          <span class="at-drawer-promo-price">From $8.99/mo</span>
        </div>
        <div class="at-drawer-promo-copy">
          ${chatTotal > 0 ? `Search all <strong>${chatTotal.toLocaleString()}</strong> indexed chats, unlock unlimited AI switches &amp; ZIP/PDF backups.` : 'Unlock unlimited AI switches, full cross-AI search, folders, prompts &amp; ZIP backups.'}
        </div>
        <a href="https://westrel.tech/pricing" target="_blank" rel="noreferrer noopener" class="at-drawer-promo-btn">
          Upgrade to Pro →
        </a>
        ${!isSignedIn ? `<a href="https://westrel.tech/account" target="_blank" rel="noreferrer noopener" class="at-drawer-promo-sub">Already paid? Verify Westrel account →</a>` : ''}
      </div>`
      : '';

    return `
      <div class="at-drawer-card">
        <div class="at-drawer-card-label">Active Thread</div>
        <div class="at-drawer-card-title">${this._esc(title)}</div>
        <div class="at-drawer-card-sub">${currentId ? 'Ready to export or hand off to another AI.' : 'Open any conversation to capture full context.'}</div>
      </div>

      <div class="at-drawer-section">
        <div class="at-drawer-section-title">Carry Chat Forward</div>
        ${targets
          .map(
            (id) => `
          <button type="button" class="at-drawer-cta" data-handoff="${id}">
            <span class="at-search-platform-dot at-platform-dot-${id}"></span>
            <span>Carry to ${PLATFORM_META[id].displayName}</span>
            <span class="at-drawer-arrow">→</span>
          </button>`
          )
          .join('')}
      </div>

      <div class="at-drawer-section">
        <div class="at-drawer-section-title">Export This Chat</div>
        <div class="at-drawer-grid">
          <button type="button" class="at-drawer-action" data-export="md">Markdown <span>.md</span></button>
          <button type="button" class="at-drawer-action" data-export="json">JSON <span>.json</span></button>
          <button type="button" class="at-drawer-action" data-export="txt">Plain Text <span>.txt</span></button>
          <button type="button" class="at-drawer-action" data-export="zip">ZIP Bundle <span>.zip</span></button>
        </div>
        <button type="button" class="at-drawer-action at-drawer-action-wide" data-export="md" data-code-only="true">
          Code &amp; Artifacts Only <span>.md</span>
        </button>
      </div>

      <div class="at-drawer-section">
        <div class="at-drawer-section-title">Prompt Snippets (${prompts.length})</div>
        <div class="at-drawer-card-sub">Type <kbd class="at-kbd">//</kbd> inside any chat box to insert saved prompts with <kbd class="at-kbd">{{variables}}</kbd>.</div>
        <a href="https://westrel.tech/guide" target="_blank" rel="noreferrer noopener" class="at-drawer-action at-drawer-action-wide" style="margin-top:8px;text-decoration:none;">
          How to use · Shortcuts &amp; Use Cases <span>↗</span>
        </a>
      </div>
      ${promoHtml}
    `;
  }

  _renderSearchTab(tags) {
    const tabs = ['all', ...ALL_PLATFORMS]
      .map((id) => {
        const label = id === 'all' ? 'All' : PLATFORM_META[id].displayName;
        return `<button type="button" class="at-filter-tab ${this.activePlatform === id ? 'at-filter-active' : ''}" data-platform="${id}">${label}</button>`;
      })
      .join('');

    const tagHtml =
      tags.length > 0
        ? `<div class="at-drawer-tag-row">
            ${tags
              .map(
                (t) =>
                  `<button type="button" class="at-tag-chip ${this.activeTag === t.name ? 'at-tag-active' : ''}" data-search-tag="${this._esc(t.name)}">#${this._esc(t.name)}</button>`
              )
              .join('')}
          </div>`
        : '';

    return `
      <input type="text" id="at-drawer-search-input" class="at-drawer-input" placeholder="Search all AIs..." autocomplete="off" spellcheck="false" />
      <div class="at-drawer-filter-row">${tabs}</div>
      ${tagHtml}
      <div id="at-drawer-search-results" class="at-drawer-results">
        <div class="at-drawer-empty">Type a keyword or click a #tag to search across all 4 platforms.</div>
      </div>
    `;
  }

  _renderOrganizeTab(folders, tags, allChats) {
    const adapter = getAdapterById(this.platform);
    const currentChatId = adapter.getCurrentChatId();
    const currentChat = currentChatId ? allChats.find((c) => c.id === currentChatId) : null;
    const currentTags = new Set(Array.isArray(currentChat?.tags) ? currentChat.tags : []);

    const counts = new Map();
    for (const c of allChats) {
      if (c.folderId) counts.set(c.folderId, (counts.get(c.folderId) || 0) + 1);
    }

    const folderRows =
      folders.length === 0
        ? `<div class="at-drawer-empty">No folders yet. Create one in the left sidebar or popup.</div>`
        : folders
            .map(
              (f) => `
            <div class="at-drawer-folder-row">
              <div class="at-drawer-folder-info">
                <span class="at-drawer-folder-name">${this._esc(f.name)}</span>
                <span class="at-drawer-folder-count">${counts.get(f.id) || 0}</span>
              </div>
              <div class="at-drawer-folder-btns">
                <button type="button" class="at-drawer-mini-btn" data-add-to-folder="${this._esc(f.id)}" title="Add current chat">+ Add</button>
                <button type="button" class="at-drawer-mini-btn" data-zip-folder="${this._esc(f.id)}" data-zip-name="${this._esc(f.name)}" title="Export folder as ZIP">ZIP</button>
              </div>
            </div>`
            )
            .join('');

    const tagRows =
      tags.length === 0
        ? `<div class="at-drawer-empty">No tags yet.</div>`
        : `<div class="at-drawer-tag-row">
            ${tags
              .map(
                (t) =>
                  `<button type="button" class="at-tag-chip ${currentTags.has(t.name) ? 'at-tag-active' : ''}" data-toggle-tag="${this._esc(t.name)}">${currentTags.has(t.name) ? '✓ ' : ''}#${this._esc(t.name)}</button>`
              )
              .join('')}
          </div>`;

    return `
      <div class="at-drawer-section">
        <div class="at-drawer-section-title">Shared Folders (${folders.length})</div>
        ${folderRows}
      </div>
      <div class="at-drawer-section">
        <div class="at-drawer-section-title">Tag Current Chat</div>
        ${tagRows}
      </div>
    `;
  }

  _bindDrawerEvents(drawer) {
    drawer.querySelector('#at-drawer-close')?.addEventListener('click', () => this.close());

    drawer.querySelectorAll('.at-drawer-tab').forEach((tab) => {
      tab.addEventListener('click', async () => {
        this.activeTab = tab.dataset.tab;
        await this._renderDrawer();
      });
    });

    // Handoff CTAs
    drawer.querySelectorAll('[data-handoff]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const target = btn.dataset.handoff;
        await this._carryForward(target);
      });
    });

    // Export actions
    drawer.querySelectorAll('[data-export]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const format = btn.dataset.export;
        const codeOnly = btn.dataset.codeOnly === 'true';
        this._exportCurrent(format, codeOnly);
      });
    });

    // Organize actions
    drawer.querySelectorAll('[data-add-to-folder]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const folderId = btn.dataset.addToFolder;
        await this._addCurrentToFolder(folderId);
        await this._renderDrawer();
      });
    });

    drawer.querySelectorAll('[data-zip-folder]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await this._exportFolderZip(btn.dataset.zipFolder, btn.dataset.zipName);
      });
    });

    drawer.querySelectorAll('[data-toggle-tag]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await this._toggleTagOnCurrent(btn.dataset.toggleTag);
        await this._renderDrawer();
      });
    });

    // Search tab bindings
    const searchInput = drawer.querySelector('#at-drawer-search-input');
    searchInput?.addEventListener('input', (e) => {
      clearTimeout(this.debounceTimer);
      this.lastQuery = e.target.value.trim();
      this.debounceTimer = setTimeout(() => void this._performDrawerSearch(drawer), 120);
    });

    drawer.querySelectorAll('[data-platform]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activePlatform = btn.dataset.platform;
        drawer.querySelectorAll('[data-platform]').forEach((el) => {
          el.classList.toggle('at-filter-active', el.dataset.platform === this.activePlatform);
        });
        void this._performDrawerSearch(drawer);
      });
    });

    drawer.querySelectorAll('[data-search-tag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tag = btn.dataset.searchTag;
        this.activeTag = this.activeTag === tag ? null : tag;
        drawer.querySelectorAll('[data-search-tag]').forEach((el) => {
          el.classList.toggle('at-tag-active', el.dataset.searchTag === this.activeTag);
        });
        void this._performDrawerSearch(drawer);
      });
    });
  }

  async _performDrawerSearch(drawer) {
    const container = drawer.querySelector('#at-drawer-search-results');
    if (!container) return;

    if (!this.lastQuery && !this.activeTag) {
      container.innerHTML = `<div class="at-drawer-empty">Type a keyword or click a #tag to search across all 4 platforms.</div>`;
      return;
    }

    const tier = await getSetting('tier', 'free');
    const limit = tier === 'pro' ? 50 : FREE_LIMITS.searchResults;
    const grouped = await searchChats(this.lastQuery, {
      platform: this.activePlatform,
      tag: this.activeTag || undefined,
      limit,
    });

    const entries = Object.entries(grouped);
    if (entries.length === 0) {
      container.innerHTML = `<div class="at-drawer-empty">No matches found.</div>`;
      return;
    }

    container.innerHTML = entries
      .map(
        ([platform, chats]) => `
        <div class="at-search-platform-group">
          <div class="at-search-platform-label">
            <span class="at-search-platform-dot at-platform-dot-${platform}"></span>
            ${PLATFORM_META[platform]?.displayName || platform} · ${chats.length}
          </div>
          ${chats
            .map(
              (c) => `
            <a class="at-search-result" href="${this._esc(c.deepLinkUrl || c.url)}" target="_blank" rel="noopener">
              <div class="at-result-title">${this._esc(c.title)}</div>
              ${c.matchedSnippet ? `<div class="at-result-snippet">${this._esc(c.matchedSnippet)}</div>` : ''}
            </a>`
            )
            .join('')}
        </div>`
      )
      .join('');
  }

  _extractCurrentChat() {
    const adapter = getAdapterById(this.platform);
    return {
      id: adapter.getCurrentChatId() || `${this.platform}_dom_${Date.now()}`,
      platform: this.platform,
      title: extractCurrentChatTitle(),
      url: window.location.href,
      messages: extractMessagesFromDOM(this.platform),
      exportedAt: new Date(),
    };
  }

  _exportCurrent(format, codeOnly) {
    const chat = this._extractCurrentChat();
    if (!chat.messages.length) {
      alert('No chat content found on this page yet.');
      return;
    }
    exportChats([chat], { format, codeOnly, innerFormat: 'md', bundleName: chat.title });
  }

  async _carryForward(targetPlatform) {
    const chat = this._extractCurrentChat();
    if (!chat.messages.length) {
      alert('No messages found on this page to hand off yet.');
      return;
    }

    const packed = packConversationContext(chat, {
      targetPlatform,
      maxTurns: 12,
      maxTokens: 2500,
    });

    try {
      await navigator.clipboard.writeText(packed.text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = packed.text;
      ta.style.cssText = 'position:fixed;opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }

    window.open(getHandoffTargetUrl(targetPlatform), '_blank', 'noopener');
  }

  async _addCurrentToFolder(folderId) {
    const adapter = getAdapterById(this.platform);
    const chatId = adapter.getCurrentChatId();
    if (!chatId) {
      alert('Open a conversation first.');
      return;
    }
    const messages = extractMessagesFromDOM(this.platform);
    await upsertChat({
      id: chatId,
      platform: this.platform,
      title: extractCurrentChatTitle(),
      url: window.location.href,
      messages: messages.length > 0 ? messages : null,
      folderId,
      updatedAt: new Date(),
    });
    await moveChatToFolder(chatId, folderId);
  }

  async _exportFolderZip(folderId, folderName) {
    const chats = await getChatsInFolder(folderId);
    if (!chats.length) {
      alert('No chats inside this folder yet.');
      return;
    }
    exportChats(
      chats.map((c) => chatRecordToExportable(c)),
      { format: 'zip', innerFormat: 'md', bundleName: folderName || 'folder_export' }
    );
  }

  async _toggleTagOnCurrent(tagName) {
    const adapter = getAdapterById(this.platform);
    const chatId = adapter.getCurrentChatId();
    if (!chatId) {
      alert('Open a conversation first.');
      return;
    }
    const allChats = await getAllChats(this.platform);
    const existing = allChats.find((c) => c.id === chatId);
    const current = new Set(Array.isArray(existing?.tags) ? existing.tags : []);
    if (current.has(tagName)) current.delete(tagName);
    else current.add(tagName);
    const next = Array.from(current);
    const domMessages = existing?.messages?.length ? null : extractMessagesFromDOM(this.platform);

    await upsertChat({
      id: chatId,
      platform: this.platform,
      title: existing?.title || extractCurrentChatTitle(),
      url: existing?.url || window.location.href,
      messages: domMessages && domMessages.length > 0 ? domMessages : null,
      tags: next,
      updatedAt: new Date(),
    });
    await setChatTags(chatId, next);
  }

  _esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}
