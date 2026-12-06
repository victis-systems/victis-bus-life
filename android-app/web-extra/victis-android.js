/*
 * Victis Android glue for Bus Life. Loaded first in the Android build only;
 * the web app's own index.html is not changed in the repo.
 *
 * 1. The status bar and navigation bar are kept outside the page, so content
 *    never sits under them.
 * 2. Back button hook: the page's own back function (window.__busLifeBack)
 *    closes a pop-up, goes back a screen or returns to the Stops tab, and
 *    says whether it did. When it didn't, the app goes to the background.

 * Links to other websites (help videos, agency pages) open in the phone's
 * own browser: Capacitor does that by itself for any address outside the app.
 */
(function () {
  "use strict";

  // ---- 1. Keep the system bars outside the page -----------------------------
  try {
    var vp = document.querySelector('meta[name="viewport"]');
    if (vp) {
      vp.setAttribute("content", vp.getAttribute("content").replace(/,?\s*viewport-fit=cover/i, ""));
    }
  } catch (e) { /* ignore */ }

  // ---- 2. Back button hook ---------------------------------------------------
  window.__victisAndroidBack = function () {
    var pageBack = window.__busLifeBack;
    if (typeof pageBack === "function") {
      try { if (pageBack() === true) return true; } catch (e) { /* ignore */ }
    }
    var ev = new CustomEvent("victisandroidback", { cancelable: true });
    window.dispatchEvent(ev);
    return ev.defaultPrevented;
  };

})();
