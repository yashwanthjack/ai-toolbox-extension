import { ALL_PLATFORMS, PLATFORM_META } from '../../core/types.ts';
import { getAdapterById } from '../../adapters/registry.ts';
import { extractCurrentChatTitle, extractMessagesFromDOM } from '../../export/dom-extractor.ts';
import { exportChats } from '../../export/exporter.ts';
import { getHandoffTargetUrl, packConversationContext } from '../../handoff/packer.ts';
import shadowCSS from '../../styles/shadow.css?inline';

/**
 * Floating Export & "Carry Chat Forward" Pill
 * Mounted in a document.body Portal Shadow DOM so it works reliably on
 * ChatGPT, Claude, Gemini, and Grok regardless of top-bar DOM changes.
 */
export class ExportButton {
  constructor(shadowRoot, platform) {
    this.shadow = shadowRoot;
    this.platform = platform;
    this._mountPortal();
  }

  _getPortalShadow() {
    let host = document.getElementById('at-export-portal-root');
    if (!host) {
      host = document.createElement('div');
      host.id = 'at-export-portal-root';
      document.body.appendChild(host);
      const shadow = host.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = shadowCSS;
      shadow.appendChild(style);
    }
    return host.shadowRoot;
  }

  _mountPortal() {
    const portalShadow = this._getPortalShadow();
    if (portalShadow.getElementById('at-export-wrapper')) return;

    const wrapper = document.createElement('div');
    wrapper.id = 'at-export-wrapper';
    wrapper.style.cssText = 'position:fixed; right:20px; bottom:20px; z-index:2147483640;';

    const btn = document.createElement('button');
    btn.className = 'at-export-btn';
    btn.id = 'at-export-btn';
    btn.type = 'button';
    btn.style.cssText = 'box-shadow:0 8px 24px rgba(0,0,0,0.45);font-family:ui-monospace,SFMono-Regular,monospace;font-size:11px;letter-spacing:0.06em;text-transform:uppercase;padding:7px 12px;border-radius:8px;background:#242421;border:1px solid #3f3f3a;color:#f3f1ec;';
    btn.innerHTML = `<span style="width:6px;height:6px;border-radius:50%;background:#6b8464;display:inline-block;"></span> Export · Carry`;

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      this._toggleDropdown(wrapper);
    });

    wrapper.appendChild(btn);
    portalShadow.appendChild(wrapper);
  }

  _toggleDropdown(wrapper) {
    const existing = wrapper.querySelector('.at-export-dropdown');
    if (existing) {
      existing.remove();
      return;
    }

    const dropdown = document.createElement('div');
    dropdown.className = 'at-export-dropdown';
    // Open upward above the bottom-right floating button.
    dropdown.style.cssText = 'top:auto; bottom:calc(100% + 8px); right:0; width:215px;';

    const handoffOptions = ALL_PLATFORMS.filter((id) => id !== this.platform)
      .map(
        (id) =>
          `<div class="at-export-option" data-handoff="${id}">🚀 Carry to ${PLATFORM_META[id].displayName}</div>`
      )
      .join('');

    dropdown.innerHTML = `
      <div class="at-export-option" data-format="md">📝 Markdown (.md)</div>
      <div class="at-export-option" data-format="json">🧾 JSON (.json)</div>
      <div class="at-export-option" data-format="txt">📄 Plain Text (.txt)</div>
      <div class="at-export-option" data-format="zip">🗂 ZIP Bundle (.zip)</div>
      <div class="at-context-separator"></div>
      <div class="at-export-option" data-format="md" data-code-only="true">💻 Code &amp; Artifacts (.md)</div>
      <div class="at-context-separator"></div>
      ${handoffOptions}
    `;

    const closeDropdown = () => {
      dropdown.remove();
      document.removeEventListener('mousedown', onOutside, true);
    };

    const onOutside = (e) => {
      if (!e.composedPath().includes(wrapper)) {
        closeDropdown();
      }
    };

    dropdown.addEventListener('click', async (e) => {
      e.stopPropagation();
      const handoffTarget = e.target.closest('[data-handoff]')?.dataset.handoff;
      if (handoffTarget) {
        closeDropdown();
        await this._carryChatForward(handoffTarget);
        return;
      }

      const opt = e.target.closest('[data-format]');
      if (!opt) return;
      const format = opt.dataset.format;
      const codeOnly = opt.dataset.codeOnly === 'true';
      closeDropdown();
      this._exportCurrentChat(format, codeOnly);
    });

    wrapper.appendChild(dropdown);
    setTimeout(() => {
      document.addEventListener('mousedown', onOutside, true);
    }, 0);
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

  async _carryChatForward(targetPlatform) {
    const chatData = this._extractChatFromDOM();
    if (!chatData || chatData.messages.length === 0) {
      alert('No messages found on this page to hand off yet.');
      return;
    }

    const packed = packConversationContext(chatData, {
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
