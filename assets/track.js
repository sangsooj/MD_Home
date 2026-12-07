/* 매쓰두잉 — 인입 통계. 쿠키를 쓰지 않고, 개인을 알아볼 값은 보내지 않는다. */
(function () {
  "use strict";
  if (navigator.doNotTrack === "1" || window.doNotTrack === "1") return;
  if (location.hostname === "localhost" || location.hostname === "127.0.0.1") return;

  var ENDPOINT = "/api/track";

  function id() {
    try { return crypto.randomUUID().replace(/-/g, "").slice(0, 24); }
    catch (e) { return String(Date.now()) + Math.random().toString(36).slice(2, 10); }
  }

  function store(area, key, make) {
    try {
      var found = area.getItem(key);
      if (found) return found;
      var made = make();
      area.setItem(key, made);
      return made;
    } catch (e) { return make(); }
  }

  /* 방문 묶음은 탭이 닫히면 끝난다. 날짜 하나만 오래 남겨 신규·재방문을 가른다. */
  var sessionId = store(sessionStorage, "md_sid", id);
  var firstSeen = "";
  try { firstSeen = localStorage.getItem("md_first") || ""; } catch (e) {}
  var returning = Boolean(firstSeen);
  if (!returning) { try { localStorage.setItem("md_first", new Date().toISOString().slice(0, 10)); } catch (e) {} }

  var path = location.pathname.replace(/\/index\.html$/, "/").replace(/\.html$/, "") || "/";
  var entryPath = store(sessionStorage, "md_entry", function () { return path; });

  /* 같은 사이트에서 왔으면 메뉴 이동, 바깥에서 왔으면 유입 경로 */
  var ref = document.referrer || "";
  var inside = false;
  try { inside = Boolean(ref) && new URL(ref).hostname === location.hostname; } catch (e) {}
  var fromPath = "";
  if (inside) { try { fromPath = new URL(ref).pathname.replace(/\.html$/, "") || "/"; } catch (e) {} }

  var params = new URLSearchParams(location.search);
  var viewId = id();
  var started = Date.now();
  var maxScroll = 0;
  var sent = false;

  function post(payload, beacon) {
    var text = JSON.stringify(payload);
    try {
      if (beacon && navigator.sendBeacon) {
        navigator.sendBeacon(ENDPOINT, new Blob([text], { type: "application/json" }));
        return;
      }
      fetch(ENDPOINT, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: text, keepalive: true,
      }).catch(function () {});
    } catch (e) {}
  }

  post({
    kind: "view",
    viewId: viewId,
    sessionId: sessionId,
    path: path,
    title: (document.title || "").slice(0, 160),
    entryPath: entryPath,
    fromPath: inside ? fromPath : "",
    referrer: inside ? "" : ref,
    utmSource: params.get("utm_source") || "",
    utmMedium: params.get("utm_medium") || "",
    utmCampaign: params.get("utm_campaign") || "",
    screenW: window.innerWidth || 0,
    returning: returning
  });

  /* 얼마나 내려 읽었는지 */
  function measure() {
    var doc = document.documentElement;
    var height = Math.max(doc.scrollHeight - doc.clientHeight, 1);
    var depth = Math.round(((window.scrollY || 0) + doc.clientHeight) / (doc.scrollHeight || 1) * 100);
    if (height < 40) depth = 100;
    if (depth > maxScroll) maxScroll = Math.min(100, depth);
  }
  window.addEventListener("scroll", measure, { passive: true });
  measure();

  function leave() {
    if (sent) return;
    sent = true;
    post({ kind: "leave", viewId: viewId, sessionId: sessionId,
           dwellMs: Date.now() - started, maxScroll: maxScroll }, true);
  }
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") leave();
  });
  window.addEventListener("pagehide", leave);

  /* 눌러 주길 바라는 것들 */
  function label(node) {
    return (node.getAttribute("aria-label") || node.textContent || "").trim().replace(/\s+/g, " ").slice(0, 120);
  }
  document.addEventListener("click", function (ev) {
    var link = ev.target && ev.target.closest ? ev.target.closest("a") : null;
    if (!link) return;
    var href = link.getAttribute("href") || "";
    var name = "";
    if (href.indexOf("tel:") === 0) name = "전화";
    else if (href.indexOf("#visit") >= 0) name = "상담예약";
    else if (href.indexOf("/winter") === 0) name = "특강배너";
    else if (/^https?:/.test(href) && href.indexOf(location.hostname) < 0) name = "바깥링크";
    if (!name) return;
    post({ kind: "event", viewId: viewId, sessionId: sessionId,
           path: path, name: name, label: label(link) }, true);
  }, true);
})();
