import { getAdapterById } from '../../adapters/registry.ts';
import {
  getFolders,
  createFolder,
  renameFolder,
  deleteFolder,
  moveChatToFolder,
  upsertChat,
  getAllChats,
  getChatsInFolder,
  getTags,
  createTag,
  setChatTags,
  checkLimit,
} from '../../db/db.js';
import { extractCurrentChatTitle, extractMessagesFromDOM } from '../../export/dom-extractor.ts';
import { chatRecordToExportable, exportChats } from '../../export/exporter.ts';
import shadowCSS from '../../styles/shadow.css?inline';

/**
 * Shared Sidebar — Nested Folder/Subfolder Tree + Tags + Pinned Chats
 * Shared across ChatGPT, Claude, Gemini, and Grok (no separate sidebar silos).
 */
export class SidebarUI {
  constructor(shadowRoot, platform) {
    this.shadow = shadowRoot;
    this.platform = platform;
    this.selectedFolderId = null;
    this.selectedTag = null;
    this.expandedFolders = new Set();
    this._isEditing = false;
    this._foldersCache = [];
    this._delegatedBound = false;
    this._pendingRender = false;
  }

  async render(force = false) {
    const container = this.shadow.getElementById('at-sidebar');
    if (!container) return;

    // Never wipe DOM while the user is typing in an inline folder/tag input.
    if (this._isEditing && !force) {
      this._pendingRender = true;
      return;
    }

    const [folders, allChats, tags] = await Promise.all([
      getFolders('all'),
      getAllChats('all'),
      getTags(),
    ]);

    if (this._isEditing && !force) {
      this._pendingRender = true;
      return;
    }

    this._foldersCache = folders;

    const pinnedChats = allChats.filter((c) => c.isPinned);
    const chatsByFolder = new Map();
    for (const chat of allChats) {
      if (!chat.folderId) continue;
      if (!chatsByFolder.has(chat.folderId)) chatsByFolder.set(chat.folderId, []);
      chatsByFolder.get(chat.folderId).push(chat);
    }

    container.innerHTML = `
      ${this._renderPinnedSection(pinnedChats)}
      ${this._renderFolderSection(folders, chatsByFolder)}
      ${this._renderTagsSection(tags, allChats)}
    `;

    this._bindDelegatedEvents(container);
    this._bindDropTargets();
  }

  _renderPinnedSection(chats) {
    if (!chats.length) return '';
    return `
      <div class="at-pinned-section">
        <div class="at-sidebar-header">
          <span class="at-sidebar-title">📌 Pinned</span>
        </div>
        ${chats
          .slice(0, 8)
          .map(
            (c) => `
          <a href="${this._esc(c.url)}" class="at-pinned-chat" data-chat-id="${this._esc(c.id)}">
            <span class="at-search-platform-dot at-platform-dot-${this._esc(c.platform)}"></span>
            <span class="at-pinned-chat-title">${this._esc(c.title)}</span>
          </a>
        `
          )
          .join('')}
      </div>
    `;
  }

  _renderFolderSection(folders, chatsByFolder) {
    const byParent = new Map();
    const folderIds = new Set(folders.map((f) => f.id));

    for (const f of folders) {
      const key = f.parentId && folderIds.has(f.parentId) ? f.parentId : '__root__';
      if (!byParent.has(key)) byParent.set(key, []);
      byParent.get(key).push(f);
    }

    const renderBranch = (parentKey, depth = 0) => {
      const items = byParent.get(parentKey) || [];
      return items
        .map((folder) => {
          const children = byParent.get(folder.id) || [];
          const hasChildren = children.length > 0;
          const folderChats = chatsByFolder.get(folder.id) || [];
          const isSelected = this.selectedFolderId === folder.id;
          const isExpanded = this.expandedFolders.has(folder.id) || (!this.expandedFolders.size && depth === 0);
          const count = folderChats.length;
          const indentPx = Math.min(depth, 4) * 14;

          const folderChatsHtml =
            isSelected && folderChats.length > 0
              ? folderChats
                  .map(
                    (c) => `
                  <li class="at-folder-chat-item" style="padding-left:${26 + indentPx}px;">
                    <a href="${this._esc(c.url)}" class="at-pinned-chat" data-chat-id="${this._esc(c.id)}">
                      <span class="at-search-platform-dot at-platform-dot-${this._esc(c.platform)}"></span>
                      <span class="at-pinned-chat-title">${this._esc(c.title)}</span>
                    </a>
                  </li>`
                  )
                  .join('')
              : '';

          return `
            <li class="at-folder-item ${isSelected ? 'at-active' : ''}"
                data-folder-id="${this._esc(folder.id)}"
                style="padding-left:${10 + indentPx}px;"
                draggable="false">
              ${
                hasChildren
                  ? `<button type="button" class="at-folder-toggle" data-folder-id="${this._esc(folder.id)}" title="Toggle subfolders">${isExpanded ? '▾' : '▸'}</button>`
                  : `<span class="at-folder-toggle-spacer"></span>`
              }
              <span class="at-folder-icon">${hasChildren && isExpanded ? '📂' : '📁'}</span>
              <span class="at-folder-name">${this._esc(folder.name)}</span>
              ${count > 0 ? `<span class="at-folder-count">${count}</span>` : ''}
              <div class="at-folder-actions">
                <button type="button" class="at-icon-btn at-add-subfolder" data-folder-id="${this._esc(folder.id)}" title="New subfolder">
                  ${this._svgPlus()}
                </button>
                <button type="button" class="at-icon-btn at-rename-folder" data-folder-id="${this._esc(folder.id)}" title="Rename">
                  ${this._svgPencil()}
                </button>
                <button type="button" class="at-icon-btn at-delete-folder" data-folder-id="${this._esc(folder.id)}" title="Delete">
                  ${this._svgTrash()}
                </button>
              </div>
            </li>
            ${folderChatsHtml}
            ${hasChildren && isExpanded ? renderBranch(folder.id, depth + 1) : ''}
          `;
        })
        .join('');
    };

    return `
      <div class="at-sidebar-header">
        <span class="at-sidebar-title">📁 Folders</span>
        <button type="button" class="at-icon-btn" id="at-new-folder-btn" title="New shared folder">
          ${this._svgPlus()}
        </button>
      </div>
      <ul class="at-folder-list" id="at-folder-list">
        ${
          folders.length === 0
            ? `<li class="at-empty-state">
                 <div class="at-empty-icon">📂</div>
                 <div class="at-empty-text">No folders yet.<br>Click + to create one.</div>
               </li>`
            : renderBranch('__root__', 0)
        }
      </ul>
    `;
  }

  _renderTagsSection(tags, allChats = []) {
    const adapter = getAdapterById(this.platform);
    const currentChatId = adapter.getCurrentChatId();
    const currentChat = currentChatId ? allChats.find((c) => c.id === currentChatId) : null;
    const currentTags = new Set(Array.isArray(currentChat?.tags) ? currentChat.tags : []);

    return `
      <div class="at-tags-section">
        <div class="at-sidebar-header">
          <span class="at-sidebar-title">🏷 Tags</span>
          <button type="button" class="at-icon-btn" id="at-new-tag-btn" title="New tag">
            ${this._svgPlus()}
          </button>
        </div>
        <div class="at-tag-list" id="at-tag-list">
          ${
            tags.length === 0
              ? `<span class="at-tag-empty">Click + to add a shared tag</span>`
              : tags
                  .map((t) => {
                    const isOnCurrent = currentTags.has(t.name);
                    const isFiltered = this.selectedTag === t.name;
                    return `
                  <button type="button"
                          class="at-tag-chip ${isFiltered ? 'at-tag-active' : ''}"
                          data-tag="${this._esc(t.name)}"
                          title="Click to tag/untag current chat (right-click to filter)">
                    ${isOnCurrent ? '✓ ' : ''}#${this._esc(t.name)}
                  </button>`;
                  })
                  .join('')
          }
        </div>
      </div>
    `;
  }

  _bindDelegatedEvents(container) {
    if (this._delegatedBound) return;
    this._delegatedBound = true;

    container.addEventListener('click', async (e) => {
      if (e.target.closest('#at-new-folder-btn')) {
        e.stopPropagation();
        await this._handleNewFolder(null);
        return;
      }

      if (e.target.closest('#at-new-tag-btn')) {
        e.stopPropagation();
        await this._handleNewTag();
        return;
      }

      const chip = e.target.closest('.at-tag-chip');
      if (chip) {
        e.stopPropagation();
        const tag = chip.dataset.tag || null;
        if (tag) {
          await this._handleToggleTagOnCurrentChat(tag);
        }
        return;
      }

      const toggleBtn = e.target.closest('.at-folder-toggle');
      const subBtn = e.target.closest('.at-add-subfolder');
      const renameBtn = e.target.closest('.at-rename-folder');
      const deleteBtn = e.target.closest('.at-delete-folder');
      const folderItem = e.target.closest('.at-folder-item');

      if (toggleBtn) {
        e.stopPropagation();
        const id = toggleBtn.dataset.folderId;
        if (this.expandedFolders.has(id)) this.expandedFolders.delete(id);
        else this.expandedFolders.add(id);
        await this.render();
      } else if (subBtn) {
        e.stopPropagation();
        await this._handleNewFolder(subBtn.dataset.folderId);
      } else if (renameBtn) {
        e.stopPropagation();
        await this._handleRename(renameBtn.dataset.folderId);
      } else if (deleteBtn) {
        e.stopPropagation();
        await this._handleDelete(deleteBtn.dataset.folderId);
      } else if (folderItem) {
        this._handleFolderSelect(folderItem.dataset.folderId);
      }
    });

    container.addEventListener('contextmenu', (e) => {
      const folderItem = e.target.closest('.at-folder-item');
      if (folderItem) {
        e.preventDefault();
        const folder = this._foldersCache.find((f) => f.id === folderItem.dataset.folderId);
        this._showContextMenu(e.clientX, e.clientY, folderItem.dataset.folderId, folder?.name);
      }
    });
  }

  _extractDroppedChatInfo(dataTransfer) {
    if (!dataTransfer) return null;

    const directId = dataTransfer.getData('text/at-chat-id');
    if (directId) return { chatId: directId, url: '' };

    const rawUrl = (
      dataTransfer.getData('text/uri-list') ||
      dataTransfer.getData('text/plain') ||
      ''
    )
      .split(/\r?\n/)
      .find((line) => line && !line.startsWith('#'))
      ?.trim();

    if (!rawUrl) return null;

    try {
      const parsed = new URL(rawUrl, window.location.origin);
      const adapter = getAdapterById(this.platform);
      const rawId = adapter.extractChatIdFromHref(parsed.pathname);
      if (rawId) {
        return {
          chatId: `${this.platform}_${rawId}`,
          url: adapter.getChatUrl(rawId),
        };
      }
    } catch {
      // Ignore non-URL text drops
    }
    return null;
  }

  _bindDropTargets() {
    const folderList = this.shadow.getElementById('at-folder-list');
    if (!folderList) return;

    folderList.querySelectorAll('.at-folder-item').forEach((item) => {
      item.addEventListener('dragenter', (e) => {
        e.preventDefault();
        e.stopPropagation();
        item.classList.add('at-drag-over');
      });
      item.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        item.classList.add('at-drag-over');
      });
      item.addEventListener('dragleave', (e) => {
        if (!item.contains(e.relatedTarget)) {
          item.classList.remove('at-drag-over');
        }
      });
      item.addEventListener('drop', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        item.classList.remove('at-drag-over');
        const folderId = item.dataset.folderId;
        const dropped = this._extractDroppedChatInfo(e.dataTransfer);
        if (dropped?.chatId && folderId) {
          await moveChatToFolder(dropped.chatId, folderId);
          this.selectedFolderId = folderId;
          await this.render(true);
        }
      });
    });
  }

  async _handleNewFolder(parentId = null) {
    const check = await checkLimit('folders');
    if (!check.allowed) {
      this._showLimitModal('folders', check.limit);
      return;
    }
    const label = parentId ? 'New subfolder name...' : 'New folder name...';
    const name = await this._inlineInput(label);
    if (name?.trim()) {
      await createFolder({ name: name.trim(), platform: 'all', parentId });
      if (parentId) this.expandedFolders.add(parentId);
      await this.render();
    }
  }

  async _handleNewTag() {
    const name = await this._inlineInput('New tag name...', '', null, this.shadow.getElementById('at-tag-list'));
    if (name?.trim()) {
      await createTag(name.trim().replace(/^#/, ''));
      await this.render(true);
    }
  }

  async _handleToggleTagOnCurrentChat(tagName) {
    const adapter = getAdapterById(this.platform);
    const chatId = adapter.getCurrentChatId();
    if (!chatId) {
      alert('Open a conversation first, then click a tag to attach it.');
      return;
    }

    const allChats = await getAllChats(this.platform);
    const existing = allChats.find((c) => c.id === chatId);
    const currentTags = new Set(Array.isArray(existing?.tags) ? existing.tags : []);
    if (currentTags.has(tagName)) currentTags.delete(tagName);
    else currentTags.add(tagName);

    const nextTags = Array.from(currentTags);
    const domMessages = existing?.messages?.length ? null : extractMessagesFromDOM(this.platform);

    await upsertChat({
      id: chatId,
      platform: this.platform,
      title: existing?.title || extractCurrentChatTitle(),
      url: existing?.url || window.location.href,
      messages: domMessages && domMessages.length > 0 ? domMessages : null,
      tags: nextTags,
      updatedAt: new Date(),
    });
    await setChatTags(chatId, nextTags);
    await this.render(true);
  }

  async _handleRename(folderId) {
    const el = this.shadow.querySelector(`[data-folder-id="${folderId}"] .at-folder-name`);
    const currentName = el?.textContent || '';
    const name = await this._inlineInput('Rename folder...', currentName, el);
    if (name?.trim() && name !== currentName) {
      await renameFolder(folderId, name.trim());
      await this.render();
    }
  }

  async _handleDelete(folderId) {
    if (!confirm('Delete this folder? Chats inside will be unassigned and subfolders moved to root.')) {
      return;
    }
    await deleteFolder(folderId);
    if (this.selectedFolderId === folderId) this.selectedFolderId = null;
    await this.render();
  }

  async _handleExportFolder(folderId, folderName, { codeOnly = false, innerFormat = 'md' } = {}) {
    const chats = await getChatsInFolder(folderId);
    if (!chats.length) {
      alert('No chats inside this folder to export yet.');
      return;
    }

    const adapter = getAdapterById(this.platform);
    const currentChatId = adapter.getCurrentChatId();

    const exportables = [];
    for (const c of chats) {
      let messages = Array.isArray(c.messages) ? c.messages : [];
      // If this chat has no cached messages yet and is currently open, capture it live from DOM.
      if (messages.length === 0 && currentChatId && c.id === currentChatId) {
        const domMessages = extractMessagesFromDOM(this.platform);
        if (domMessages.length > 0) {
          messages = domMessages;
          await upsertChat({
            id: c.id,
            platform: c.platform,
            title: c.title || extractCurrentChatTitle(),
            url: c.url || window.location.href,
            messages: domMessages,
            updatedAt: new Date(),
          });
        }
      }
      exportables.push({
        ...chatRecordToExportable(c),
        messages,
      });
    }

    exportChats(exportables, {
      format: 'zip',
      innerFormat,
      codeOnly,
      bundleName: folderName || 'folder_export',
    });
  }

  _handleFolderSelect(folderId) {
    this.selectedFolderId = folderId === this.selectedFolderId ? null : folderId;
    void this.render();
    window.dispatchEvent(
      new CustomEvent('at_folder_selected', { detail: { folderId: this.selectedFolderId } })
    );
  }

  async _handleAddCurrentChat(folderId) {
    const adapter = getAdapterById(this.platform);
    const chatId = adapter.getCurrentChatId();
    if (!chatId) {
      alert('Open a conversation first, then right-click the folder and choose "Add current chat".');
      return;
    }

    const title = extractCurrentChatTitle();
    const domMessages = extractMessagesFromDOM(this.platform);

    await upsertChat({
      id: chatId,
      platform: this.platform,
      title,
      url: window.location.href,
      messages: domMessages.length > 0 ? domMessages : null,
      folderId,
      updatedAt: new Date(),
    });
    await moveChatToFolder(chatId, folderId);
    this.selectedFolderId = folderId;
    await this.render(true);
  }

  _getMenuPortalShadow() {
    let host = document.getElementById('at-menu-portal-root');
    if (!host) {
      host = document.createElement('div');
      host.id = 'at-menu-portal-root';
      document.body.appendChild(host);
      const shadow = host.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = shadowCSS;
      shadow.appendChild(style);
    }
    return host.shadowRoot;
  }

  _showContextMenu(x, y, folderId, folderName) {
    const portalShadow = this._getMenuPortalShadow();
    portalShadow.querySelector('.at-context-menu')?.remove();

    const menu = document.createElement('div');
    menu.className = 'at-context-menu';

    // Keep menu inside viewport
    const maxLeft = Math.max(8, window.innerWidth - 210);
    const maxTop = Math.max(8, window.innerHeight - 260);
    const left = Math.min(x, maxLeft);
    const top = Math.min(y, maxTop);
    menu.style.cssText = `position:fixed; left:${left}px; top:${top}px; z-index:2147483647;`;

    menu.innerHTML = `
      <div class="at-context-item" data-action="add-current">📌 Add current chat</div>
      <div class="at-context-item" data-action="subfolder">➕ New Subfolder</div>
      <div class="at-context-item" data-action="rename">✏️ Rename</div>
      <div class="at-context-separator"></div>
      <div class="at-context-item" data-action="export-zip-md">🗂 Export ZIP (Markdown)</div>
      <div class="at-context-item" data-action="export-zip-json">🧾 Export ZIP (JSON)</div>
      <div class="at-context-item" data-action="export-zip-code">💻 Export Code/Artifacts ZIP</div>
      <div class="at-context-separator"></div>
      <div class="at-context-item at-danger" data-action="delete">🗑️ Delete</div>
    `;

    const closeMenu = () => {
      menu.remove();
      document.removeEventListener('mousedown', onOutsideClick, true);
    };

    const onOutsideClick = (e) => {
      if (!e.composedPath().includes(menu)) {
        closeMenu();
      }
    };

    menu.addEventListener('click', async (e) => {
      e.stopPropagation();
      const action = e.target.closest('[data-action]')?.dataset.action;
      if (!action) return;
      closeMenu();
      if (action === 'add-current') await this._handleAddCurrentChat(folderId);
      if (action === 'subfolder') await this._handleNewFolder(folderId);
      if (action === 'rename') await this._handleRename(folderId);
      if (action === 'export-zip-md') {
        await this._handleExportFolder(folderId, folderName, { innerFormat: 'md' });
      }
      if (action === 'export-zip-json') {
        await this._handleExportFolder(folderId, folderName, { innerFormat: 'json' });
      }
      if (action === 'export-zip-code') {
        await this._handleExportFolder(folderId, folderName, { innerFormat: 'md', codeOnly: true });
      }
      if (action === 'delete') await this._handleDelete(folderId);
    });

    portalShadow.appendChild(menu);
    setTimeout(() => {
      document.addEventListener('mousedown', onOutsideClick, true);
    }, 0);
  }

  _inlineInput(placeholder, defaultValue = '', targetEl = null, hostListEl = null) {
    return new Promise((resolve) => {
      this._isEditing = true;
      const input = document.createElement('input');
      input.className = 'at-inline-input';
      input.placeholder = placeholder;
      input.value = defaultValue;

      if (targetEl) {
        targetEl.replaceWith(input);
      } else {
        const container = hostListEl || this.shadow.getElementById('at-folder-list');
        container?.prepend(input);
      }

      input.focus();
      input.select();

      let finished = false;
      const done = (commit) => {
        if (finished) return;
        finished = true;
        const val = input.value;
        if (targetEl) input.replaceWith(targetEl);
        else input.remove();
        this._isEditing = false;
        if (this._pendingRender) {
          this._pendingRender = false;
          setTimeout(() => void this.render(), 0);
        }
        resolve(commit ? val : null);
      };

      input.addEventListener('keydown', (e) => {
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
      input.addEventListener('blur', () => done(false));
    });
  }

  _showLimitModal(resource, limit) {
    window.dispatchEvent(
      new CustomEvent('at_show_upgrade', {
        detail: { reason: `You've reached the free limit of ${limit} ${resource}.` },
      })
    );
  }

  _esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  _svgPlus() {
    return `<svg viewBox="0 0 20 20" fill="currentColor"><path d="M10 3a1 1 0 011 1v5h5a1 1 0 110 2h-5v5a1 1 0 11-2 0v-5H4a1 1 0 110-2h5V4a1 1 0 011-1z"/></svg>`;
  }
  _svgPencil() {
    return `<svg viewBox="0 0 20 20" fill="currentColor"><path d="M13.586 3.586a2 2 0 112.828 2.828l-.793.793-2.828-2.828.793-.793zm-2.207 2.207L3 14.172V17h2.828l8.38-8.379-2.83-2.828z"/></svg>`;
  }
  _svgTrash() {
    return `<svg viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v6a1 1 0 102 0V8a1 1 0 00-1-1z" clip-rule="evenodd"/></svg>`;
  }
}
