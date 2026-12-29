/**
 * CarryOn Auth Bridge — runs only on westrel.tech (and localhost dev).
 * 1. Proactively reads the active `westrel_supabase_session` on page load
 *    so already-logged-in users auto-sync into the extension with zero clicks.
 * 2. Listens for live `window.postMessage` handoff events from `westrel.tech/account`.
 *
 * Never touches any AI conversation content.
 */

function syncSessionFromStorage() {
  if (typeof chrome === 'undefined' || !chrome?.storage?.local) return;
  try {
    const raw = window.localStorage.getItem('westrel_supabase_session');
    if (!raw) return;
    const session = JSON.parse(raw);
    if (session?.access_token && session?.user?.email) {
      chrome.storage.local.set({
        setting_authToken: session.access_token,
        setting_accountEmail: session.user.email,
        setting_accountName: session.user.full_name || '',
      });
    }
  } catch {
    // Ignore storage read errors
  }
}

syncSessionFromStorage();

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  if (event.origin !== window.location.origin) return;

  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (typeof chrome === 'undefined' || !chrome?.storage?.local) return;

  if (data.type === 'WESTREL_AUTH' && data.accessToken) {
    chrome.storage.local.set({
      setting_authToken: data.accessToken,
      setting_accountEmail: data.email || '',
      ...(data.fullName ? { setting_accountName: data.fullName } : {}),
    });
  } else if (data.type === 'WESTREL_SIGN_OUT') {
    chrome.storage.local.remove(['setting_authToken', 'setting_accountEmail', 'setting_accountName']);
    chrome.storage.local.set({ setting_tier: 'free' });
  }
});

window.addEventListener('storage', (e) => {
  if (e.key === 'westrel_supabase_session') {
    if (e.newValue) {
      syncSessionFromStorage();
    } else if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
      chrome.storage.local.remove(['setting_authToken', 'setting_accountEmail', 'setting_accountName']);
      chrome.storage.local.set({ setting_tier: 'free' });
    }
  }
});
