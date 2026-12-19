import { getAdapterById } from '../../adapters/registry.ts';
import { extractCurrentChatTitle, extractMessagesFromDOM } from '../../export/dom-extractor.ts';
import { exportChats } from '../../export/exporter.ts';

/**
 * Export Button — injected into the active AI platform's chat toolbar.
 * Supports Markdown (.md), JSON (.json), Plain Text (.txt), ZIP (.zip),
 * and Code/Artifacts extraction across ChatGPT, Claude, Gemini, and Grok.
 * 100% local — no server involved.
 */
export class ExportButton {
  constructor(shadowRoot, platform) {
    this.shadow = shadowRoot;
    this.platform = platform;
    this._watchForToolbar();
  }

  _watchForToolbar() {
    const observer = new MutationObserver(() => this._tryMount());
    observer.observe(document.body, { childList: true, subtree: true });
    this._tryMount();
  }

  _tryMount() {
    if (document.getElementById('at-export-wrapper')) return;
    const toolbar = this._findToolbar();
    if (!toolbar) return;
    this._mount(toolbar);
  }

  _findToolbar() {
    return (
      document.querySelector('main .sticky.top-0 .flex.items-center.gap-2') ||
      document.querySelector('header.sticky') ||
      document.querySelector('[data-testid="conversation-turn-counter"]')?.parentElement
    );
  }

  _mount(toolbar) {
    const wrapper = document.createElement('div');
    wrapper.id = 'at-export-wrapper';
    wrapper.style.cssText = 'position:relative; display:inline-block;';

    const btn = document.createElement('button');
    btn.className = 'at-export-btn';
    btn.id = 'at-export-btn';
    btn.type = 'button';
    btn.innerHTML = `<span>⬇️</span> Export`;

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      this._toggleDropdown(wrapper);
    });

    wrapper.appendChild(btn);
    toolbar.appendChild(wrapper);
  }

  _toggleDropdown(wrapper) {
    const existing = wrapper.querySelector('.at-export-dropdown');
    if (existing) {
      existing.remove();
      return;
    }

    const dropdown = document.createElement('div');
    dropdown.className = 'at-export-dropdown';
    dropdown.innerHTML = `
      <div class="at-export-option" data-format="md">📝 Markdown (.md)</div>
      <div class="at-export-option" data-format="json">🧾 JSON (.json)</div>
      <div class="at-export-option" data-format="txt">📄 Plain Text (.txt)</div>
      <div class="at-export-option" data-format="zip">🗂 ZIP Bundle (.zip)</div>
      <div class="at-context-separator"></div>
      <div class="at-export-option" data-format="md" data-code-only="true">💻 Code &amp; Artifacts (.md)</div>
    `;

    dropdown.addEventListener('click', (e) => {
      const opt = e.target.closest('[data-format]');
      if (!opt) return;
      const format = opt.dataset.format;
      const codeOnly = opt.dataset.codeOnly === 'true';
      dropdown.remove();
      this._exportCurrentChat(format, codeOnly);
    });

    wrapper.appendChild(dropdown);
    document.addEventListener('click', () => dropdown.remove(), { once: true });
  }

  _exportCurrentChat(format, codeOnly = false) {
    const chatData = this._extractChatFromDOM();
    if (!chatData || chatData.messages.length === 0) {
      alert('Could not find chat content to export on this page yet.');
      return;
    }

    exportChats([chatData], {
      format,
      codeOnly,
      innerFormat: 'md',
      bundleName: chatData.title,
    });
  }

  _extractChatFromDOM() {
    const adapter = getAdapterById(this.platform);
    const title = extractCurrentChatTitle();
    const messages = extractMessagesFromDOM(this.platform);

    return {
      id: adapter.getCurrentChatId() || `${this.platform}_dom_${Date.now()}`,
      platform: this.platform,
      title,
      url: window.location.href,
      messages,
      exportedAt: new Date(),
    };
  }
}
