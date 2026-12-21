/* First-party Community Hub analytics. Posts to the Lyric Book API. */
(function () {
  "use strict";

  var KEY = "dabz_analytics_vid";

  function visitorKey() {
    try {
      var existing = localStorage.getItem(KEY);
      if (existing && /^[a-zA-Z0-9_-]{8,80}$/.test(existing)) return existing;
    } catch (e) { /* ignore */ }
    var next = "v" + Math.random().toString(36).slice(2) + Date.now().toString(36);
    try { localStorage.setItem(KEY, next); } catch (e) { /* ignore */ }
    return next;
  }

  function endpoint() {
    var host = location.hostname;
    if (host === "localhost" || host === "127.0.0.1") return "http://127.0.0.1:4000/api/analytics/event";
    return "https://dabzaudio.com/lyric-book/api/analytics/event";
  }

  function send(eventName) {
    var payload = JSON.stringify({
      product: "hub",
      event: eventName,
      path: location.pathname || "/",
      visitor: visitorKey()
    });
    try {
      fetch(endpoint(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        credentials: "omit",
        keepalive: true
      }).catch(function () {});
    } catch (e) { /* ignore */ }
  }

  function clickName(target) {
    var node = target.closest("[data-analytics], a, button");
    if (!node) return "";
    if (node.getAttribute("data-analytics")) return node.getAttribute("data-analytics");
    if (node.matches(".album-listen a, [data-listen]")) return "listen";
    if (node.matches("a, button")) return "click";
    return "";
  }

  window.DabzAnalytics = { track: send };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () { send("page_view"); });
  } else {
    send("page_view");
  }

  document.addEventListener("click", function (event) {
    var name = clickName(event.target);
    if (name) send(name);
  }, true);
})();
