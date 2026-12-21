(function() {
	//#region src/content/westrel-bridge.js
	/**
	* CarryOn Auth Bridge — runs only on westrel.tech (and localhost dev).
	* Receives session handoff events from `westrel.tech/account` via window.postMessage
	* and stores only the account email + session token in chrome.storage.local.
	*
	* Never touches any AI conversation content.
	*/
	window.addEventListener("message", (event) => {
		if (event.source !== window) return;
		if (event.origin !== window.location.origin) return;
		const data = event.data;
		if (!data || typeof data !== "object") return;
		if (typeof chrome === "undefined" || !chrome?.storage?.local) return;
		if (data.type === "WESTREL_AUTH" && data.accessToken) chrome.storage.local.set({
			setting_authToken: data.accessToken,
			setting_accountEmail: data.email || ""
		});
		else if (data.type === "WESTREL_SIGN_OUT") {
			chrome.storage.local.remove(["setting_authToken", "setting_accountEmail"]);
			chrome.storage.local.set({ setting_tier: "free" });
		}
	});
	//#endregion
})();
