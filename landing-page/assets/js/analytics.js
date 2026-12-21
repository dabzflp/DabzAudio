/* First-party DabzAudio analytics. Stores an anonymous visitor key only. */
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

  function product() {
    var path = location.pathname || "/";
    if (path.indexOf("key-bpm") !== -1) return "key_scan";
    if (path.indexOf("/lyric-book") !== -1 || window.LB_API_BASE !== undefined) return "lyric_book";
    return "site";
  }

  function endpoint() {
    var host = location.hostname;
    if (host === "localhost" || host === "127.0.0.1") {
      if (location.port === "4000") return "/api/analytics/event";
      return "http://127.0.0.1:4000/api/analytics/event";
    }
    if (host === "dabzaudio.com" || host === "www.dabzaudio.com" || host.indexOf("netlify.app") !== -1) {
      return "/lyric-book/api/analytics/event";
    }
    return "https://dabzaudio.com/lyric-book/api/analytics/event";
  }

  function send(eventName) {
    var payload = JSON.stringify({
      product: product(),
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
    var href = (node.getAttribute("href") || "").toLowerCase();
    var text = (node.textContent || "").toLowerCase();
    if (href.indexOf("signup") !== -1 || text.indexOf("create account") !== -1) return "create_account";
    if (href.indexOf("listen") !== -1 || node.matches("[data-listen], .listen-link, .album-listen a")) return "listen";
    if (href.indexOf("key-bpm") !== -1 || href.indexOf("playback") !== -1 || href.indexOf("vocal") !== -1) return "tool_open";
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
