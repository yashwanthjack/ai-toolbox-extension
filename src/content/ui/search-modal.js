import { ALL_PLATFORMS, PLATFORM_META } from '../../core/types.ts';
import { getIndexStatus, initSearchIndex, searchChats } from '../../db/search-index.js';
import { FREE_LIMITS, getSetting, getTags } from '../../db/db.js';
import shadowCSS from '../../styles/shadow.css?inline';

const FILTER_TABS = ['all', ...ALL_PLATFORMS];

/**
 * Unified Cross-AI Search Command Palette
 * Shortcuts: Ctrl/Cmd+Shift+F, Ctrl/Cmd+Shift+., or Alt+K
 * Uses an isolated Shadow DOM portal directly on document.body.
 */
export class SearchModal {
  constructor() {
    this.isOpen = false;
    this.selectedIndex = 0;
    this.activePlatform = 'all';
    this.activeTag = null;
    this.availableTags = [];
    this.lastQuery = '';
    this.results = {};
    this.flatResults = [];
    this.debounceTimer = null;
    this._setupKeyboardShortcut();
  }

  _setupKeyboardShortcut() {
    document.addEventListener('keydown', (e) => {
      const mod = e.metaKey || e.ctrlKey;
      const isTrigger =
        (mod && e.shiftKey && (e.key === '.' || e.key === '>' || e.key.toLowerCase() === 'f')) ||
        (e.altKey && e.key.toLowerCase() === 'k');

      if (isTrigger) {
        e.preventDefault();
        e.stopPropagation();
        this.toggle();
      }
      if (e.key === 'Escape' && this.isOpen) {
        this.close();
      }
    });

    chrome.runtime?.onMessage?.addListener((msg) => {
      if (msg.type === 'OPEN_SEARCH') this.open();
    });
  }

  toggle() {
    this.isOpen ? this.close() : this.open();
  }

  _getPortalShadow() {
    let portalHost = document.getElementById('at-search-portal-root');
    if (!portalHost) {
      portalHost = document.createElement('div');
      portalHost.id = 'at-search-portal-root';
      document.body.appendChild(portalHost);

      const shadow = portalHost.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = shadowCSS;
      shadow.appendChild(style);
    }
    return portalHost.shadowRoot;
  }

  async open() {
    if (this.isOpen) return;
    this.isOpen = true;
    this.activePlatform = 'all';
    this.activeTag = null;
    this.lastQuery = '';

    await initSearchIndex();
    this.availableTags = await getTags();

    const portalShadow = this._getPortalShadow();
    portalShadow.getElementById('at-search-overlay')?.remove();

    const overlay = document.createElement('div');
    overlay.className = 'at-search-overlay';
    overlay.id = 'at-search-overlay';

    overlay.addEventListener('keydown', (e) => e.stopPropagation());
    overlay.addEventListener('keyup', (e) => e.stopPropagation());

    overlay.innerHTML = this._renderModal();
    portalShadow.appendChild(overlay);

    const input = portalShadow.getElementById('at-search-input');
    input?.focus();

    this._bindModalEvents(overlay, portalShadow);
  }

  close() {
    this.isOpen = false;
    this.selectedIndex = 0;
    this.results = {};
    this.flatResults = [];

    const portalShadow = document.getElementById('at-search-portal-root')?.shadowRoot;
    portalShadow?.getElementById('at-search-overlay')?.remove();
  }

  _renderModal() {
    const status = getIndexStatus();
    const tabsHtml = FILTER_TABS.map((id) => {
      const label = id === 'all' ? 'All AIs' : PLATFORM_META[id].displayName;
      const dot =
        id === 'all'
          ? ''
          : `<span class="at-search-platform-dot at-platform-dot-${id}"></span>`;
      const activeClass = id === this.activePlatform ? 'at-filter-active' : '';
      return `<button type="button" class="at-filter-tab ${activeClass}" data-platform="${id}">${dot}${label}</button>`;
    }).join('');

    const tagBarHtml =
      this.availableTags.length > 0
        ? `<div class="at-search-tag-bar" id="at-search-tag-bar">
            ${this.availableTags
              .map(
                (t) =>
                  `<button type="button" class="at-tag-chip ${this.activeTag === t.name ? 'at-tag-active' : ''}" data-tag="${this._esc(t.name)}">#${this._esc(t.name)}</button>`
              )
              .join('')}
          </div>`
        : '';

    return `
      <div class="at-search-modal" role="dialog" aria-label="AI Toolbox Cross-AI Search">
        <div class="at-search-header">
          <input
            class="at-search-input"
            id="at-search-input"
            type="text"
            placeholder="Search across ChatGPT, Claude, Gemini & Grok..."
            autocomplete="off"
            spellcheck="false"
          />
          <button type="button" class="at-search-close" id="at-search-close-btn" aria-label="Close">✕</button>
        </div>
        <div class="at-filter-bar" id="at-filter-bar">${tabsHtml}</div>
        ${tagBarHtml}
        <div id="at-platform-pills" class="at-platform-pills" style="display:none;"></div>
        <div class="at-search-results" id="at-search-results">
          <div class="at-search-empty" id="at-search-placeholder">
            Type to search titles, tags, and messages locally.<br>
            <span class="at-search-hint">
              ${status.chatCount} chats &amp; ${status.messageCount} messages indexed
            </span>
          </div>
        </div>
        <div class="at-search-footer">
          <span class="at-kbd-group">
            <span><kbd class="at-kbd">↑↓</kbd> navigate</span>
            <span><kbd class="at-kbd">↵</kbd> open</span>
            <span><kbd class="at-kbd">tab</kbd> switch ai</span>
            <span><kbd class="at-kbd">esc</kbd> close</span>
          </span>
          <span class="at-local-indicator"><span class="at-local-dot"></span>local</span>
        </div>
      </div>
    `;
  }

  _bindModalEvents(overlay, portalShadow) {
    const input = portalShadow.getElementById('at-search-input');
    const resultsContainer = portalShadow.getElementById('at-search-results');
    const filterBar = portalShadow.getElementById('at-filter-bar');
    const tagBar = portalShadow.getElementById('at-search-tag-bar');
    const closeBtn = portalShadow.getElementById('at-search-close-btn');

    tagBar?.addEventListener('click', (e) => {
      const chip = e.target.closest('.at-tag-chip');
      if (!chip) return;
      const tag = chip.dataset.tag || null;
      this.activeTag = this.activeTag === tag ? null : tag;
      portalShadow.querySelectorAll('.at-tag-chip').forEach((el) => {
        el.classList.toggle('at-tag-active', el.dataset.tag === this.activeTag);
      });
      this._performSearch(this.lastQuery, portalShadow);
      input?.focus();
    });

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) this.close();
    });

    closeBtn?.addEventListener('click', () => this.close());

    filterBar?.addEventListener('click', (e) => {
      const tab = e.target.closest('.at-filter-tab');
      if (!tab) return;
      this.activePlatform = tab.dataset.platform || 'all';
      this._updateFilterTabs(portalShadow);
      if (this.lastQuery || this.activeTag) {
        this._performSearch(this.lastQuery, portalShadow);
      }
      input?.focus();
    });

    input?.addEventListener('input', (e) => {
      clearTimeout(this.debounceTimer);
      const query = e.target.value.trim();
      this.lastQuery = query;
      this.debounceTimer = setTimeout(() => {
        this._performSearch(query, portalShadow);
      }, 120);
    });

    input?.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const idx = FILTER_TABS.indexOf(this.activePlatform);
        this.activePlatform = FILTER_TABS[(idx + 1) % FILTER_TABS.length];
        this._updateFilterTabs(portalShadow);
        if (this.lastQuery) {
          this._performSearch(this.lastQuery, portalShadow);
        }
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (this.flatResults.length === 0) return;
        this.selectedIndex = Math.min(this.selectedIndex + 1, this.flatResults.length - 1);
        this._updateSelection(portalShadow);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (this.flatResults.length === 0) return;
        this.selectedIndex = Math.max(this.selectedIndex - 1, 0);
        this._updateSelection(portalShadow);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const selected = this.flatResults[this.selectedIndex];
        const targetUrl = selected?.deepLinkUrl || selected?.url;
        if (targetUrl) {
          window.open(targetUrl, '_blank', 'noopener');
          this.close();
        }
      }
    });

    resultsContainer?.addEventListener('click', (e) => {
      const resultEl = e.target.closest('.at-search-result');
      const targetUrl = resultEl?.dataset.url;
      if (targetUrl) {
        window.open(targetUrl, '_blank', 'noopener');
        this.close();
      }
    });
  }

  _updateFilterTabs(portalShadow) {
    portalShadow.querySelectorAll('.at-filter-tab').forEach((el) => {
      el.classList.toggle('at-filter-active', el.dataset.platform === this.activePlatform);
    });
  }

  async _performSearch(query, portalShadow) {
    const resultsContainer = portalShadow.getElementById('at-search-results');
    const pillsContainer = portalShadow.getElementById('at-platform-pills');
    if (!resultsContainer) return;

    if (!query && !this.activeTag) {
      const status = getIndexStatus();
      resultsContainer.innerHTML = `
        <div class="at-search-empty">
          Type to search titles, tags, and messages locally.<br>
          <span class="at-search-hint">
            ${status.chatCount} chats &amp; ${status.messageCount} messages indexed locally · Tab to switch AI · Enter to jump
          </span>
        </div>
      `;
      if (pillsContainer) {
        pillsContainer.innerHTML = '';
        pillsContainer.style.display = 'none';
      }
      this.flatResults = [];
      return;
    }

    const tier = await getSetting('tier', 'free');
    const maxResults = tier === 'pro' ? 50 : FREE_LIMITS.searchResults;

    const grouped = await searchChats(query, {
      platform: this.activePlatform,
      tag: this.activeTag || undefined,
      limit: maxResults,
    });

    this.results = grouped;
    this.flatResults = [];
    this.selectedIndex = 0;

    for (const platform of Object.keys(grouped)) {
      this.flatResults.push(...grouped[platform]);
    }

    if (pillsContainer) {
      const entries = Object.entries(grouped);
      if (entries.length > 0) {
        pillsContainer.style.display = 'flex';
        pillsContainer.innerHTML = entries
          .map(
            ([platform, chats]) => `
            <span class="at-pill">
              <span class="at-search-platform-dot at-platform-dot-${platform}"></span>
              ${this._platformName(platform)} ${chats.length}
            </span>
          `
          )
          .join('');
      } else {
        pillsContainer.innerHTML = '';
        pillsContainer.style.display = 'none';
      }
    }

    if (this.flatResults.length === 0) {
      const scope =
        this.activePlatform === 'all' ? 'any AI' : this._platformName(this.activePlatform);
      const label = query
        ? `No matches found in ${this._esc(scope)} for "<strong>${this._esc(query)}</strong>"`
        : `No chats tagged <strong>#${this._esc(this.activeTag)}</strong> in ${this._esc(scope)} yet. Click #${this._esc(this.activeTag)} in the sidebar while viewing a chat to tag it.`;
      resultsContainer.innerHTML = `<div class="at-search-empty">${label}</div>`;
      return;
    }

    let flatCursor = 0;
    resultsContainer.innerHTML = Object.entries(grouped)
      .map(
        ([platform, chats]) => `
      <div class="at-search-platform-group">
        <div class="at-search-platform-label">
          <span class="at-search-platform-dot at-platform-dot-${platform}"></span>
          ${this._platformName(platform)} <span class="at-match-count">${chats.length} ${chats.length === 1 ? 'match' : 'matches'}</span>
        </div>
        ${chats
          .map((chat) => {
            const isSelected = flatCursor === this.selectedIndex;
            flatCursor++;
            const targetUrl = chat.deepLinkUrl || chat.url || '';
            const badge = chat.crossOrigin
              ? `<span class="at-result-badge at-badge-cross">title only</span>`
              : chat.matchedMessageId
                ? `<span class="at-result-badge at-badge-deep">deep link</span>`
                : '';
            const tagChips =
              Array.isArray(chat.tags) && chat.tags.length > 0
                ? chat.tags
                    .slice(0, 3)
                    .map((t) => `<span class="at-result-tag">#${this._esc(t)}</span>`)
                    .join('')
                : '';

            return `
          <div class="at-search-result ${isSelected ? 'at-selected' : ''}"
               data-url="${this._esc(targetUrl)}" data-id="${this._esc(chat.id)}">
            <div class="at-result-top">
              <div class="at-result-title-wrap">
                <div class="at-result-title">${this._highlight(chat.title, query)}</div>
                ${badge}
              </div>
              <div class="at-result-date">${this._formatDate(chat.updatedAt)}</div>
            </div>
            ${
              chat.matchedSnippet
                ? `<div class="at-result-snippet">${this._highlight(chat.matchedSnippet, query)}</div>`
                : ''
            }
            ${tagChips ? `<div class="at-result-tags">${tagChips}</div>` : ''}
          </div>
        `;
          })
          .join('')}
      </div>
    `
      )
      .join('');

    this._updateSelection(portalShadow);
  }

  _highlight(text, query) {
    if (!text || !query) return this._esc(text);
    const terms = query
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (terms.length === 0) return this._esc(text);
    const regex = new RegExp(`(${terms.join('|')})`, 'gi');
    return this._esc(text).replace(regex, '<mark class="at-highlight">$1</mark>');
  }

  _updateSelection(portalShadow) {
    const results = portalShadow.querySelectorAll('.at-search-result');
    results.forEach((el, i) => {
      el.classList.toggle('at-selected', i === this.selectedIndex);
      if (i === this.selectedIndex) {
        el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    });
  }

  _platformName(platform) {
    return PLATFORM_META[platform]?.displayName || platform;
  }

  _formatDate(date) {
    if (!date) return '';
    const d = new Date(date);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric', year: 'numeric' });
  }

  _esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}
