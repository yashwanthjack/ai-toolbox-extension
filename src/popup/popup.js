/**
 * Extension Popup — popup.js
 * Manages the Prompts, Folders, and Settings tabs.
 * Reads shared state via db.js (IndexedDB + chrome.storage.local bridge).
 */

import {
  getPrompts, createPrompt, updatePrompt, deletePrompt,
  getFolders, createFolder, deleteFolder,
  getAllChats,
  getSetting, setSetting,
  checkLimit, FREE_LIMITS,
  db
} from '../db/db.js';
import {
  exportEncryptedMetadataBundle,
  importEncryptedMetadataBundle,
  getSyncStatusSummary,
} from '../sync/crypto-sync.ts';

// ── State ─────────────────────────────────────────────────────────────────────
let activeTab = 'prompts';
let editingPromptId = null;
let allPrompts = [];
let allFolders = [];

// ── Init ──────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  await loadStats();
  await loadTier();
  setupTabs();
  setupStaticListeners();
  await loadPrompts();
  setupPromptForm();
  setupSettings();

  if (typeof chrome !== 'undefined' && chrome?.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && (changes.stat_chats || changes.stat_folders || changes.stat_prompts)) {
        loadStats();
      }
    });
  }
});

// ── Stats (Reads across ChatGPT + Claude + Popup via chrome.storage.local) ────
async function loadStats() {
  let chatCount = 0;
  if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
    const res = await chrome.storage.local.get(['stat_chats', 'at_chats_meta']);
    chatCount = res.stat_chats || Object.keys(res.at_chats_meta || {}).length || 0;
  }
  if (!chatCount) {
    const chats = await getAllChats();
    chatCount = chats.length;
  }

  const [folders, prompts] = await Promise.all([
    getFolders('all'),
    getPrompts(),
  ]);

  document.getElementById('stat-chats').textContent = chatCount;
  document.getElementById('stat-folders').textContent = folders.length;
  document.getElementById('stat-prompts').textContent = prompts.length;
}

// ── Tier display ──────────────────────────────────────────────────────────────
async function loadTier() {
  const tier = await getSetting('tier', 'free');
  const tierEl = document.getElementById('popup-tier');
  if (!tierEl) return;
  tierEl.textContent = tier === 'pro' ? 'Pro ✨' : 'Free';
  tierEl.classList.toggle('pro', tier === 'pro');
}

// ── Tabs ──────────────────────────────────────────────────────────────────────
function setupTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const tab = btn.dataset.tab;
      activeTab = tab;

      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.add('hidden'));

      btn.classList.add('active');
      const panel = document.getElementById(`panel-${tab}`);
      panel?.classList.remove('hidden');

      if (tab === 'prompts') await loadPrompts();
      if (tab === 'folders') await loadFolders();
      if (tab === 'settings') await loadSettings();
    });
  });
}

// ── One-time listeners (prevents duplicate bindings on tab switch) ────────────
function setupStaticListeners() {
  const searchInput = document.getElementById('prompt-search');
  searchInput?.addEventListener('input', (e) => {
    const q = e.target.value.toLowerCase();
    const filtered = q
      ? allPrompts.filter(p => p.title.toLowerCase().includes(q) || p.body.toLowerCase().includes(q))
      : allPrompts;
    renderPrompts(filtered);
  });

  document.getElementById('add-folder-btn')?.addEventListener('click', async () => {
    const check = await checkLimit('folders');
    if (!check.allowed) {
      alert(`Free plan allows up to ${check.limit} folders. Upgrade to Pro for unlimited.`);
      return;
    }
    const name = prompt('Folder name:');
    if (name?.trim()) {
      await createFolder({ name: name.trim() });
      await loadFolders();
      await loadStats();
    }
  });
}

// ── Prompts ───────────────────────────────────────────────────────────────────
async function loadPrompts() {
  allPrompts = await getPrompts();
  renderPrompts(allPrompts);
}

function renderPrompts(prompts) {
  const list = document.getElementById('prompt-list');
  if (!list) return;

  if (prompts.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        No prompts yet.<br>
        Click <strong>+</strong> to create your first prompt.<br>
        <small style="display:block;margin-top:6px;color:#555565">
          Type <strong>//</strong> in ChatGPT or Claude to use them.
        </small>
      </div>
    `;
    return;
  }

  list.innerHTML = prompts.map(p => `
    <div class="prompt-item" data-id="${p.id}">
      <span class="prompt-item-icon">✨</span>
      <div class="prompt-item-info">
        <div class="prompt-item-title">${esc(p.title)}</div>
        <div class="prompt-item-preview">${esc(p.body.slice(0, 55))}${p.body.length > 55 ? '…' : ''}</div>
        <div class="prompt-item-usage">Used ${p.usageCount || 0} times</div>
      </div>
      <div class="prompt-item-actions">
        <button class="icon-btn edit-prompt" data-id="${p.id}" title="Edit">✏️</button>
        <button class="icon-btn danger delete-prompt" data-id="${p.id}" title="Delete">🗑️</button>
      </div>
    </div>
  `).join('');

  list.querySelectorAll('.edit-prompt').forEach(btn => {
    btn.addEventListener('click', () => openPromptForm(btn.dataset.id));
  });

  list.querySelectorAll('.delete-prompt').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!confirm('Delete this prompt?')) return;
      await deletePrompt(btn.dataset.id);
      await loadPrompts();
      await loadStats();
    });
  });
}

function setupPromptForm() {
  document.getElementById('add-prompt-btn')?.addEventListener('click', () => openPromptForm(null));
  document.getElementById('cancel-prompt-btn')?.addEventListener('click', closePromptForm);
  document.getElementById('save-prompt-btn')?.addEventListener('click', savePrompt);
}

function openPromptForm(id) {
  const form = document.getElementById('prompt-form');
  const titleInput = document.getElementById('prompt-title-input');
  const bodyInput = document.getElementById('prompt-body-input');
  const formTitle = document.getElementById('form-title');

  if (id) {
    const prompt = allPrompts.find(p => p.id === id);
    if (!prompt) return;
    editingPromptId = id;
    titleInput.value = prompt.title;
    bodyInput.value = prompt.body;
    formTitle.textContent = 'Edit Prompt';
  } else {
    editingPromptId = null;
    titleInput.value = '';
    bodyInput.value = '';
    formTitle.textContent = 'New Prompt';
  }

  form?.classList.remove('hidden');
  titleInput?.focus();
}

function closePromptForm() {
  document.getElementById('prompt-form')?.classList.add('hidden');
  editingPromptId = null;
}

async function savePrompt() {
  const title = document.getElementById('prompt-title-input')?.value.trim();
  const body = document.getElementById('prompt-body-input')?.value.trim();

  if (!title || !body) {
    alert('Please fill in both title and prompt body.');
    return;
  }

  if (editingPromptId) {
    await updatePrompt(editingPromptId, { title, body });
  } else {
    const check = await checkLimit('prompts');
    if (!check.allowed) {
      alert(`Free plan allows up to ${check.limit} prompts. Upgrade to Pro for unlimited.`);
      return;
    }
    await createPrompt({ title, body });
  }

  closePromptForm();
  await loadPrompts();
  await loadStats();
}

// ── Folders ───────────────────────────────────────────────────────────────────
async function loadFolders() {
  const [folders, chats] = await Promise.all([
    getFolders('all'),
    getAllChats(),
  ]);
  allFolders = folders;

  const list = document.getElementById('folder-list');
  if (!list) return;

  if (allFolders.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        No folders yet.<br>
        Click <strong>+</strong> to create one,<br>
        or drag chats into folders in the sidebar.
      </div>
    `;
  } else {
    const counts = {};
    for (const folder of allFolders) {
      counts[folder.id] = chats.filter(c => c.folderId === folder.id).length;
    }

    list.innerHTML = allFolders.map(f => `
      <div class="folder-item" data-id="${f.id}">
        <span class="folder-item-icon">📁</span>
        <div class="folder-item-info">
          <div class="folder-item-name">${esc(f.name)}</div>
          <div class="folder-item-count">${counts[f.id] || 0} chats</div>
        </div>
        <div class="folder-item-actions">
          <button class="icon-btn danger delete-folder" data-id="${f.id}" title="Delete">🗑️</button>
        </div>
      </div>
    `).join('');

    list.querySelectorAll('.delete-folder').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this folder? Chats will be unassigned.')) return;
        await deleteFolder(btn.dataset.id);
        await loadFolders();
        await loadStats();
      });
    });
  }
}

// ── Settings ──────────────────────────────────────────────────────────────────
async function loadSettings() {
  const tier = await getSetting('tier', 'free');
  const [folders, prompts] = await Promise.all([
    getFolders('all'),
    getPrompts(),
  ]);

  const folderCount = folders.length;
  const promptCount = prompts.length;

  document.getElementById('plan-name').textContent = tier === 'pro' ? 'Pro Plan ✨' : 'Free Plan';
  document.getElementById('limit-folders').textContent =
    tier === 'pro' ? `${folderCount} (unlimited)` : `${folderCount} / ${FREE_LIMITS.folders}`;
  document.getElementById('limit-prompts').textContent =
    tier === 'pro' ? `${promptCount} (unlimited)` : `${promptCount} / ${FREE_LIMITS.prompts}`;
  document.getElementById('limit-search').textContent =
    tier === 'pro' ? 'Unlimited' : `${FREE_LIMITS.searchResults} per query`;

  const syncSummary = await getSyncStatusSummary();
  const syncStatusEl = document.getElementById('sync-status');
  if (syncStatusEl && syncSummary.lastSyncedAt) {
    syncStatusEl.textContent = `Last encrypted meta snapshot: ${new Date(syncSummary.lastSyncedAt).toLocaleString()}`;
    syncStatusEl.className = 'license-status';
  }

  const upgradeHint = document.getElementById('upgrade-hint');
  if (upgradeHint) {
    upgradeHint.style.display = tier === 'pro' ? 'none' : '';
  }
}

function setupSettings() {
  document.getElementById('open-account-btn')?.addEventListener('click', () => {
    chrome.tabs.create({ url: 'https://westrel.tech/account' });
  });

  document.getElementById('check-account-btn')?.addEventListener('click', async () => {
    const email = document.getElementById('account-email-input')?.value.trim();
    const statusEl = document.getElementById('license-status');
    if (!email || !email.includes('@')) {
      statusEl.textContent = 'Enter your Westrel account email first.';
      statusEl.className = 'license-status error';
      return;
    }

    statusEl.textContent = 'Checking account...';
    statusEl.className = 'license-status';

    try {
      await setSetting('accountEmail', email);
      const token = await getSetting('authToken', null);
      if (!token) {
        statusEl.textContent = 'Sign in at westrel.tech/account to link Pro automatically.';
        statusEl.className = 'license-status';
        return;
      }

      const response = await fetch('https://westrel.tech/api/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) {
        statusEl.textContent = 'Session expired. Sign in again at westrel.tech/account.';
        statusEl.className = 'license-status error';
        return;
      }

      const data = await response.json();
      if (data.isPro) {
        await setSetting('tier', 'pro');
        statusEl.textContent = `✓ Pro active (${data.plan}).`;
        statusEl.className = 'license-status success';
      } else {
        await setSetting('tier', 'free');
        statusEl.textContent = 'Signed in on Free plan. Upgrade at westrel.tech/pricing.';
        statusEl.className = 'license-status';
      }
      await loadTier();
      await loadSettings();
    } catch {
      statusEl.textContent = 'Could not reach westrel.tech right now. Try again shortly.';
      statusEl.className = 'license-status error';
    }
  });

  document.getElementById('open-chatgpt-btn')?.addEventListener('click', () => {
    chrome.tabs.create({ url: 'https://chatgpt.com' });
  });

  document.getElementById('open-claude-btn')?.addEventListener('click', () => {
    chrome.tabs.create({ url: 'https://claude.ai' });
  });

  document.getElementById('open-gemini-btn')?.addEventListener('click', () => {
    chrome.tabs.create({ url: 'https://gemini.google.com' });
  });

  document.getElementById('open-grok-btn')?.addEventListener('click', () => {
    chrome.tabs.create({ url: 'https://grok.com' });
  });

  document.getElementById('export-sync-btn')?.addEventListener('click', async () => {
    const pass = document.getElementById('sync-passphrase-input')?.value || '';
    const statusEl = document.getElementById('sync-status');
    try {
      const bundle = await exportEncryptedMetadataBundle(pass);
      const blob = new Blob([bundle], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ai-toolbox-meta-encrypted-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      statusEl.textContent = '✓ Exported encrypted metadata bundle (zero chat bodies).';
      statusEl.className = 'license-status success';
    } catch (err) {
      statusEl.textContent = `✗ ${err.message || 'Export failed.'}`;
      statusEl.className = 'license-status error';
    }
  });

  const fileInput = document.getElementById('import-sync-file');
  document.getElementById('import-sync-btn')?.addEventListener('click', () => {
    fileInput?.click();
  });

  fileInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const pass = document.getElementById('sync-passphrase-input')?.value || '';
    const statusEl = document.getElementById('sync-status');
    try {
      const text = await file.text();
      const result = await importEncryptedMetadataBundle(text, pass);
      statusEl.textContent = `✓ Imported ${result.folders} folders, ${result.tags} tags, ${result.prompts} prompts.`;
      statusEl.className = 'license-status success';
      await loadStats();
      await loadPrompts();
      await loadFolders();
    } catch (err) {
      statusEl.textContent = `✗ ${err.message || 'Decrypt/import failed.'}`;
      statusEl.className = 'license-status error';
    } finally {
      e.target.value = '';
    }
  });

  document.getElementById('clear-data-btn')?.addEventListener('click', async () => {
    if (!confirm('This will delete ALL local data (chats, folders, prompts). Are you sure?')) return;
    await db.delete();
    await db.open();
    if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
      await chrome.storage.local.clear();
    }
    alert('All data cleared.');
    await loadStats();
    await loadPrompts();
    await loadFolders();
  });
}

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}