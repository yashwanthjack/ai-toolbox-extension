import type { FolderRecord, PromptSnippet, TagRecord } from '../core/types';
import {
  getAllChats,
  getFolders,
  getPrompts,
  getSetting,
  getTags,
  setSetting,
} from '../storage/repository';
import { db } from '../storage/schema';

/**
 * Opt-in client-side encrypted metadata-only sync helper.
 *
 * Privacy guarantee:
 *   Only organizational metadata (`folders`, `tags`, `prompts`, `pinnedChatIds`)
 *   is ever included in an encrypted sync bundle. Raw chat bodies (`messages`)
 *   NEVER leave IndexedDB.
 */

export interface SyncMetadataPayload {
  schemaVersion: 1;
  exportedAt: string;
  folders: FolderRecord[];
  tags: TagRecord[];
  prompts: PromptSnippet[];
  pinnedChats: Array<{ id: string; platform: string; title: string; url: string; folderId: string | null; tags: string[] }>;
}

export interface EncryptedSyncEnvelope {
  format: 'ai-toolbox-encrypted-meta-v1';
  cipher: 'AES-GCM-256';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
  createdAt: string;
}

const PBKDF2_ITERATIONS = 100_000;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  const saltCopy = new Uint8Array(salt.byteLength);
  saltCopy.set(salt);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltCopy.buffer, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/** Collect metadata-only payload (explicitly strips raw conversation bodies). */
export async function buildMetadataPayload(): Promise<SyncMetadataPayload> {
  const [folders, tags, prompts, chats] = await Promise.all([
    getFolders('all'),
    getTags(),
    getPrompts(),
    getAllChats('all'),
  ]);

  const pinnedChats = chats
    .filter((c) => c.isPinned || c.folderId || (c.tags && c.tags.length > 0))
    .map((c) => ({
      id: c.id,
      platform: c.platform,
      title: c.title,
      url: c.url,
      folderId: c.folderId ?? null,
      tags: Array.isArray(c.tags) ? c.tags : [],
    }));

  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    folders,
    tags,
    prompts,
    pinnedChats,
  };
}

/** Encrypt metadata payload with WebCrypto AES-GCM-256 + PBKDF2-SHA256. */
export async function encryptMetadataPayload(
  payload: SyncMetadataPayload,
  passphrase: string
): Promise<EncryptedSyncEnvelope> {
  if (!passphrase || passphrase.length < 6) {
    throw new Error('Passphrase must be at least 6 characters.');
  }

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));

  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);

  return {
    format: 'ai-toolbox-encrypted-meta-v1',
    cipher: 'AES-GCM-256',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    createdAt: new Date().toISOString(),
  };
}

/** Decrypt an encrypted metadata envelope back into structured metadata. */
export async function decryptMetadataEnvelope(
  envelope: EncryptedSyncEnvelope,
  passphrase: string
): Promise<SyncMetadataPayload> {
  if (envelope?.format !== 'ai-toolbox-encrypted-meta-v1') {
    throw new Error('Unrecognized sync bundle format.');
  }
  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  const key = await deriveAesKey(passphrase, salt);

  const ivCopy = new Uint8Array(iv.byteLength);
  ivCopy.set(iv);
  const ctCopy = new Uint8Array(ciphertext.byteLength);
  ctCopy.set(ciphertext);

  const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ivCopy.buffer }, key, ctCopy.buffer);
  return JSON.parse(new TextDecoder().decode(decrypted)) as SyncMetadataPayload;
}

export async function exportEncryptedMetadataBundle(passphrase: string): Promise<string> {
  const payload = await buildMetadataPayload();
  const envelope = await encryptMetadataPayload(payload, passphrase);
  await setSetting('lastMetaSyncAt', envelope.createdAt);

  // Record sync snapshot metadata in `syncMeta` table.
  const now = Date.now();
  await db.syncMeta.put({
    id: 'bundle:metadata',
    entityType: 'chatMeta',
    entityId: 'metadata',
    updatedAt: now,
    lastSyncedAt: now,
    dirty: false,
  });

  return JSON.stringify(envelope, null, 2);
}

export async function importEncryptedMetadataBundle(
  bundleJson: string,
  passphrase: string
): Promise<{ folders: number; tags: number; prompts: number }> {
  const envelope = JSON.parse(bundleJson) as EncryptedSyncEnvelope;
  const payload = await decryptMetadataEnvelope(envelope, passphrase);

  if (Array.isArray(payload.folders)) {
    await db.folders.bulkPut(payload.folders);
    if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
      await chrome.storage.local.set({ at_folders: payload.folders, stat_folders: payload.folders.length });
    }
  }
  if (Array.isArray(payload.tags)) {
    await db.tags.bulkPut(payload.tags);
    if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
      await chrome.storage.local.set({ at_tags: payload.tags });
    }
  }
  if (Array.isArray(payload.prompts)) {
    await db.prompts.bulkPut(payload.prompts);
    if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
      await chrome.storage.local.set({ at_prompts: payload.prompts, stat_prompts: payload.prompts.length });
    }
  }

  await setSetting('lastMetaSyncAt', new Date().toISOString());

  return {
    folders: payload.folders?.length || 0,
    tags: payload.tags?.length || 0,
    prompts: payload.prompts?.length || 0,
  };
}

export async function getSyncStatusSummary(): Promise<{
  enabled: boolean;
  lastSyncedAt: string | null;
  trackedEntries: number;
}> {
  const enabled = Boolean(await getSetting('metaSyncEnabled', false));
  const lastSyncedAt = await getSetting<string | null>('lastMetaSyncAt', null);
  const trackedEntries = await db.syncMeta.count();
  return { enabled, lastSyncedAt, trackedEntries };
}
