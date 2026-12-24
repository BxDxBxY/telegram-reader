initTheme();
initApp();

// Offline copy of the app (Telegram on Android and desktop; iOS has no support).
if ("serviceWorker" in navigator) {
  window.addEventListener("load", async () => {
    try {
      const firstVisit = !navigator.serviceWorker.controller;
      await navigator.serviceWorker.register("/sw.js");
      const { active } = await navigator.serviceWorker.ready;
      if (!firstVisit || !active) return;
      const urls = performance.getEntriesByType("resource").map((r) => r.name);
      active.postMessage({ type: "save", urls: [`${location.origin}/`, ...urls] });
    } catch (e) {
      console.warn("offline mode unavailable:", e);
    }
  });
}
