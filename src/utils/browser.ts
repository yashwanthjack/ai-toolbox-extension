/**
 * WebExtension API abstraction layer.
 * Targets Chromium MV3 (`chrome.*`) first while keeping a clean seam for Firefox (`browser.*`).
 */

interface BrowserStorageArea {
  get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  clear(): Promise<void>;
}

function getExtensionRoot(): typeof chrome | undefined {
  const g = globalThis as unknown as { browser?: typeof chrome; chrome?: typeof chrome };
  // Accessing `runtime.id` returns undefined after extension reload/invalidation.
  if (typeof g.chrome !== 'undefined' && g.chrome?.runtime?.id) return g.chrome;
  if (typeof g.browser !== 'undefined' && g.browser?.runtime?.id) return g.browser;
  return undefined;
}

export function isExtensionContextValid(): boolean {
  return Boolean(getExtensionRoot()?.runtime?.id);
}

export function getBrowserApi(): typeof chrome | undefined {
  return getExtensionRoot();
}

export function hasStorageLocal(): boolean {
  const api = getExtensionRoot();
  return Boolean(api?.storage?.local);
}

/**
 * Promise-based wrapper over `storage.local` that works identically in
 * Chromium MV3 and Firefox WebExtensions.
 */
export const storageLocal: BrowserStorageArea = {
  async get(keys) {
    const api = getExtensionRoot();
    if (!api?.storage?.local) return {};
    return new Promise((resolve) => {
      try {
        api.storage.local.get(keys ?? null, (result) => {
          resolve((result || {}) as Record<string, unknown>);
        });
      } catch {
        resolve({});
      }
    });
  },
  async set(items) {
    const api = getExtensionRoot();
    if (!api?.storage?.local) return;
    return new Promise((resolve) => {
      try {
        api.storage.local.set(items, () => resolve());
      } catch {
        resolve();
      }
    });
  },
  async remove(keys) {
    const api = getExtensionRoot();
    if (!api?.storage?.local) return;
    return new Promise((resolve) => {
      try {
        api.storage.local.remove(keys, () => resolve());
      } catch {
        resolve();
      }
    });
  },
  async clear() {
    const api = getExtensionRoot();
    if (!api?.storage?.local) return;
    return new Promise((resolve) => {
      try {
        api.storage.local.clear(() => resolve());
      } catch {
        resolve();
      }
    });
  },
};

export function onRuntimeMessage(
  handler: (
    message: Record<string, unknown>,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void
  ) => boolean | void
): void {
  const api = getExtensionRoot();
  api?.runtime?.onMessage?.addListener(handler);
}

export async function sendRuntimeMessage<T = unknown>(message: Record<string, unknown>): Promise<T | undefined> {
  const api = getExtensionRoot();
  if (!api?.runtime?.sendMessage) return undefined;
  try {
    return (await api.runtime.sendMessage(message)) as T;
  } catch {
    return undefined;
  }
}

export function isFirefox(): boolean {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  return /firefox/i.test(ua);
}
