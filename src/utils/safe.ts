/**
 * Lightweight error-boundary utilities so a selector change or transient error
 * in one UI widget never takes down the rest of the extension.
 */

export function safeRun<T>(label: string, fn: () => T, fallback?: T): T | undefined {
  try {
    return fn();
  } catch (err) {
    console.warn(`[AI Toolbox] Guarded error in ${label}:`, err);
    return fallback;
  }
}

export async function safeAsync<T>(
  label: string,
  fn: () => Promise<T>,
  fallback?: T
): Promise<T | undefined> {
  try {
    return await fn();
  } catch (err) {
    console.warn(`[AI Toolbox] Guarded async error in ${label}:`, err);
    return fallback;
  }
}

/** Query multiple fallback selectors safely; never throws on invalid selectors. */
export function safeQueryFirst(
  selectors: readonly string[],
  root: ParentNode = document
): Element | null {
  for (const selector of selectors) {
    try {
      const el = root.querySelector(selector);
      if (el) return el;
    } catch {
      // Skip invalid selector and try next fallback
    }
  }
  return null;
}
