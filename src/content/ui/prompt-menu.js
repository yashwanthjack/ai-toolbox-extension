import { getPrompts, incrementPromptUsage } from '../../db/db.js';
import { interpolatePrompt, parsePromptVariables } from '../../prompts/variables.ts';
import shadowCSS from '../../styles/shadow.css?inline';

/**
 * Prompt Library — // Slash Trigger with `{{variable}}` Interpolation
 * Mounted in a document.body portal Shadow DOM so it works cleanly above
 * ChatGPT, Claude, Gemini, and Grok composers.
 */
export class PromptMenu {
  constructor(shadowRoot, platform) {
    this.shadow = shadowRoot;
    this.platform = platform;
    this.isOpen = false;
    this.selectedIndex = 0;
    this.prompts = [];
    this.filteredPrompts = [];
    this.triggerEl = null;
    this.slashStart = -1;
    this.slashLength = 2;
    this._watchInputs();
  }

  _getPortalShadow() {
    let host = document.getElementById('at-prompt-portal-root');
    if (!host) {
      host = document.createElement('div');
      host.id = 'at-prompt-portal-root';
      document.body.appendChild(host);
      const shadow = host.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = shadowCSS;
      shadow.appendChild(style);
    }
    return host.shadowRoot;
  }

  _watchInputs() {
    document.addEventListener('keyup', (e) => {
      if (['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(e.key) && this.isOpen) {
        return;
      }

      const activeEl = document.activeElement;
      if (!activeEl) return;

      const isInput =
        activeEl.id === 'prompt-textarea' ||
        activeEl.getAttribute('contenteditable') === 'true' ||
        activeEl.tagName === 'TEXTAREA';

      if (!isInput) return;

      const text =
        activeEl.contentEditable === 'true'
          ? activeEl.innerText || activeEl.textContent || ''
          : activeEl.value || '';

      const slashMatch = text.match(/\/\/([^\s/]*)$/);

      if (slashMatch) {
        this.triggerEl = activeEl;
        this.slashLength = slashMatch[0].length;
        this.slashStart = text.length - this.slashLength;
        if (!this.isOpen) {
          this._openMenu(activeEl, slashMatch[1]);
        }
      } else if (this.isOpen && !text.includes('//')) {
        this.close();
      }
    });
  }

  async _openMenu(inputEl, filter) {
    this.isOpen = true;
    this.prompts = await getPrompts();
    this._filterPrompts(filter);
    this.selectedIndex = 0;
    this._renderMenu(inputEl);
  }

  _filterPrompts(query) {
    const q = (query || '').toLowerCase();
    this.filteredPrompts = q
      ? this.prompts.filter(
          (p) =>
            p.title.toLowerCase().includes(q) ||
            p.body.toLowerCase().includes(q) ||
            (Array.isArray(p.tags) && p.tags.some((t) => t.toLowerCase().includes(q)))
        )
      : this.prompts;
  }

  _renderListItems() {
    return this.filteredPrompts
      .map((p, i) => {
        const vars = parsePromptVariables(p.body);
        const varBadge =
          vars.length > 0
            ? `<span class="at-result-tag">${vars.length} ${vars.length === 1 ? 'var' : 'vars'}</span>`
            : '';
        return `
          <div class="at-prompt-item ${i === this.selectedIndex ? 'at-selected' : ''}" data-index="${i}">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
              <div class="at-prompt-title">${this._esc(p.title)}</div>
              ${varBadge}
            </div>
            <div class="at-prompt-preview">${this._esc(p.body.slice(0, 64))}${p.body.length > 64 ? '…' : ''}</div>
          </div>
        `;
      })
      .join('');
  }

  _renderMenu(inputEl) {
    const portalShadow = this._getPortalShadow();
    portalShadow.getElementById('at-prompt-menu')?.remove();

    const rect = inputEl.getBoundingClientRect();
    const menu = document.createElement('div');
    menu.className = 'at-prompt-menu';
    menu.id = 'at-prompt-menu';
    menu.style.cssText = `
      position: fixed;
      left: ${Math.max(16, Math.min(rect.left, window.innerWidth - 340))}px;
      bottom: ${Math.max(16, window.innerHeight - rect.top + 12)}px;
      z-index: 2147483647;
    `;

    if (this.filteredPrompts.length === 0) {
      menu.innerHTML = `
        <div class="at-prompt-search">
          <span class="at-prompt-search-icon">✨</span>
          <input class="at-prompt-search-input" placeholder="// No prompts saved yet..." readonly />
        </div>
        <div class="at-search-empty" style="padding:16px;font-size:12px;">
          Add prompt snippets in the AI Toolbox popup (use {{variable}} or {{tone=concise}}).
        </div>
      `;
    } else {
      menu.innerHTML = `
        <div class="at-prompt-search">
          <span class="at-prompt-search-icon">✨</span>
          <input class="at-prompt-search-input" id="at-prompt-filter" placeholder="Filter prompts… (↑/↓ Enter Esc)" />
        </div>
        <div class="at-prompt-list" id="at-prompt-list">
          ${this._renderListItems()}
        </div>
      `;
    }

    portalShadow.appendChild(menu);

    const filterInput = menu.querySelector('#at-prompt-filter');
    filterInput?.focus();

    menu.addEventListener('mousedown', (e) => e.stopPropagation());

    filterInput?.addEventListener('input', (e) => {
      this._filterPrompts(e.target.value);
      this.selectedIndex = 0;
      const list = menu.querySelector('#at-prompt-list');
      if (list) list.innerHTML = this._renderListItems();
    });

    filterInput?.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (this.filteredPrompts.length === 0) return;
        this.selectedIndex = Math.min(this.selectedIndex + 1, this.filteredPrompts.length - 1);
        this._updateSelection(portalShadow);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (this.filteredPrompts.length === 0) return;
        this.selectedIndex = Math.max(this.selectedIndex - 1, 0);
        this._updateSelection(portalShadow);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = this.filteredPrompts[this.selectedIndex];
        if (chosen) void this._injectPrompt(chosen);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
        this.triggerEl?.focus();
      }
    });

    menu.addEventListener('click', (e) => {
      const item = e.target.closest('.at-prompt-item');
      if (!item) return;
      const idx = parseInt(item.dataset.index, 10);
      this.selectedIndex = idx;
      void this._injectPrompt(this.filteredPrompts[idx]);
    });

    const onOutside = (e) => {
      if (!e.composedPath().includes(menu) && e.target !== inputEl) {
        this.close();
        document.removeEventListener('mousedown', onOutside, true);
      }
    };
    setTimeout(() => {
      document.addEventListener('mousedown', onOutside, true);
    }, 50);
  }

  async _injectPrompt(prompt) {
    if (!prompt || !this.triggerEl) return;
    const targetEl = this.triggerEl;
    const slashStart = this.slashStart;
    const slashLength = this.slashLength;
    this.close();

    const vars = parsePromptVariables(prompt.body);
    let body = prompt.body;

    if (vars.length > 0) {
      const filled = await this._fillVariables(vars);
      if (!filled) {
        targetEl.focus();
        return;
      }
      body = interpolatePrompt(prompt.body, filled);
    }

    const isContentEditable = targetEl.contentEditable === 'true';
    if (isContentEditable) {
      const text = targetEl.innerText || targetEl.textContent || '';
      const before = slashStart >= 0 ? text.slice(0, slashStart) : text.replace(/\/\/[^\s/]*$/, '');
      const after = slashStart >= 0 ? text.slice(slashStart + slashLength) : '';
      targetEl.textContent = `${before}${body}${after}`;
    } else {
      const val = targetEl.value || '';
      const before = slashStart >= 0 ? val.slice(0, slashStart) : val.replace(/\/\/[^\s/]*$/, '');
      const after = slashStart >= 0 ? val.slice(slashStart + slashLength) : '';
      targetEl.value = `${before}${body}${after}`;
    }

    targetEl.dispatchEvent(new Event('input', { bubbles: true }));
    targetEl.focus();

    await incrementPromptUsage(prompt.id);
  }

  _fillVariables(vars) {
    return new Promise((resolve) => {
      const portalShadow = this._getPortalShadow();
      portalShadow.querySelector('.at-var-dialog')?.remove();

      const dialog = document.createElement('div');
      dialog.className = 'at-var-dialog';
      dialog.innerHTML = `
        <div class="at-var-dialog-box">
          <div class="at-var-dialog-title">Fill in prompt variables</div>
          ${vars
            .map(
              (v) => `
            <div class="at-var-dialog-label">{{${this._esc(v.name)}}}${v.defaultValue ? ` <span style="opacity:0.6">(default: ${this._esc(v.defaultValue)})</span>` : ''}</div>
            <input class="at-var-dialog-input" data-var="${this._esc(v.name)}" value="${this._esc(v.defaultValue)}" placeholder="Enter value for ${this._esc(v.name)}..." />
          `
            )
            .join('')}
          <div class="at-var-dialog-actions">
            <button type="button" class="at-btn at-btn-ghost" id="at-var-cancel">Cancel</button>
            <button type="button" class="at-btn at-btn-primary" id="at-var-confirm">Insert Prompt</button>
          </div>
        </div>
      `;

      portalShadow.appendChild(dialog);
      dialog.querySelector('.at-var-dialog-input')?.focus();

      const done = (commit) => {
        const result = {};
        if (commit) {
          dialog.querySelectorAll('[data-var]').forEach((el) => {
            result[el.dataset.var] = el.value;
          });
        }
        dialog.remove();
        resolve(commit ? result : null);
      };

      dialog.querySelector('#at-var-confirm')?.addEventListener('click', () => done(true));
      dialog.querySelector('#at-var-cancel')?.addEventListener('click', () => done(false));
      dialog.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          done(true);
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          done(false);
        }
      });
    });
  }

  _updateSelection(portalShadow) {
    portalShadow.querySelectorAll('.at-prompt-item').forEach((el, i) => {
      el.classList.toggle('at-selected', i === this.selectedIndex);
      if (i === this.selectedIndex) el.scrollIntoView({ block: 'nearest' });
    });
  }

  close() {
    this.isOpen = false;
    const portalShadow = document.getElementById('at-prompt-portal-root')?.shadowRoot;
    portalShadow?.getElementById('at-prompt-menu')?.remove();
  }

  _esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}
