/* 매쓰두잉 — 원장 글 관리 */
(function () {
  "use strict";

  var el = function (id) { return document.getElementById(id); };
  var views = ["view-login", "view-setup", "view-password", "view-list", "view-editor", "view-stats"];
  var editingId = null;
  var dateFormat = new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "long", day: "numeric" });

  function show(id) {
    views.forEach(function (name) { el(name).classList.toggle("hidden", name !== id); });
    el("bar-nav").classList.toggle("hidden", id === "view-login" || id === "view-setup");
    el("to-stats").classList.toggle("hidden", id === "view-stats");
    el("to-list").classList.toggle("hidden", id !== "view-stats");
    window.scrollTo(0, 0);
  }

  function say(id, message, kind) {
    var box = el(id);
    box.textContent = message || "";
    box.classList.toggle("hidden", !message);
    if (kind) { box.className = "notice " + kind; if (!message) box.classList.add("hidden"); }
  }

  async function call(path, options) {
    var settings = Object.assign({ credentials: "same-origin", headers: {} }, options || {});
    if (settings.body !== undefined) {
      settings.headers["Content-Type"] = "application/json";
      settings.body = JSON.stringify(settings.body);
    }
    // 서버가 끝내 답하지 않으면 화면이 빈 채로 멈춘다. 15초에서 끊는다.
    var stop = new AbortController();
    var timer = setTimeout(function () { stop.abort(); }, 15000);
    settings.signal = stop.signal;
    var response;
    try {
      response = await fetch(path, settings);
    } catch (error) {
      throw new Error(stop.signal.aborted
        ? "서버가 답하지 않습니다."
        : "서버에 닿지 못했습니다.");
    } finally {
      clearTimeout(timer);
    }
    var data = null;
    try { data = await response.json(); } catch (error) { data = null; }
    if (!response.ok || !data || data.ok === false) {
      throw new Error((data && data.error) || "요청을 처리하지 못했습니다.");
    }
    return data;
  }

  /* ── 들어오기 ── */

  async function start() {
    try {
      var status = await call("/api/admin/session");
      el("login-id").value = status.adminId;
      el("login-id-shown").textContent = status.adminId;
      if (!status.passwordSet) return show("view-setup");
      if (status.signedIn) return loadList();
      show("view-login");
    } catch (error) {
      show("view-login");
      say("login-error", error.message + " 잠시 뒤 새로고침해 주세요.", "notice bad");
    }
  }

  el("setup-form").addEventListener("submit", async function (event) {
    event.preventDefault();
    say("setup-error", "");
    if (el("setup-password").value !== el("setup-confirm").value) {
      return say("setup-error", "두 비밀번호가 서로 다릅니다.", "notice bad");
    }
    var button = el("setup-submit");
    button.disabled = true;
    try {
      await call("/api/admin/password", {
        method: "POST",
        body: { setupCode: el("setup-code").value, password: el("setup-password").value },
      });
      el("setup-form").reset();
      await loadList();
    } catch (error) {
      say("setup-error", error.message, "notice bad");
    } finally {
      button.disabled = false;
    }
  });

  el("login-form").addEventListener("submit", async function (event) {
    event.preventDefault();
    say("login-error", "");
    var button = el("login-submit");
    button.disabled = true;
    try {
      await call("/api/admin/session", {
        method: "POST",
        body: { id: el("login-id").value, password: el("login-password").value },
      });
      el("login-password").value = "";
      await loadList();
    } catch (error) {
      say("login-error", error.message, "notice bad");
    } finally {
      button.disabled = false;
    }
  });

  el("sign-out").addEventListener("click", async function () {
    try { await call("/api/admin/session", { method: "DELETE" }); } catch (error) { /* 무시 */ }
    show("view-login");
  });

  /* ── 비밀번호 변경 ── */

  el("to-password").addEventListener("click", function () { say("password-error", ""); show("view-password"); });
  el("password-cancel").addEventListener("click", function () { el("password-form").reset(); loadList(); });

  el("password-form").addEventListener("submit", async function (event) {
    event.preventDefault();
    say("password-error", "");
    if (el("password-next").value !== el("password-confirm").value) {
      return say("password-error", "두 비밀번호가 서로 다릅니다.", "notice bad");
    }
    var button = el("password-submit");
    button.disabled = true;
    try {
      await call("/api/admin/password", {
        method: "POST",
        body: { currentPassword: el("password-current").value, password: el("password-next").value },
      });
      el("password-form").reset();
      await loadList("비밀번호를 바꿨습니다.");
    } catch (error) {
      say("password-error", error.message, "notice bad");
    } finally {
      button.disabled = false;
    }
  });

  /* ── 목록 ── */

  function rowOf(post) {
    var row = document.createElement("div");
    row.className = "row";

    var title = document.createElement("div");
    title.className = "title";
    var name = document.createElement("b");
    name.textContent = post.title;
    var meta = document.createElement("p");
    meta.textContent = dateFormat.format(new Date(post.published_at));
    title.append(name, meta);

    var tags = document.createElement("div");
    tags.style.cssText = "flex:0 0 auto;display:flex;gap:6px;flex-wrap:wrap";
    var state = document.createElement("span");
    state.className = "tag " + (post.is_published ? "on" : "off");
    state.textContent = post.is_published ? "공개" : "숨김";
    tags.append(state);
    if (post.source === "naver") {
      var from = document.createElement("span");
      from.className = "tag naver";
      from.textContent = "네이버";
      tags.append(from);
    }

    var acts = document.createElement("div");
    acts.className = "acts";
    if (post.source !== "naver") {
      var edit = document.createElement("button");
      edit.className = "btn line small";
      edit.type = "button";
      edit.textContent = "고치기";
      edit.addEventListener("click", function () { openEditor(post.id); });
      acts.append(edit);
    }
    var toggle = document.createElement("button");
    toggle.className = "btn line small";
    toggle.type = "button";
    toggle.textContent = post.is_published ? "숨기기" : "다시 공개";
    toggle.addEventListener("click", async function () {
      toggle.disabled = true;
      try {
        await call("/api/admin/notices/" + post.id, {
          method: "PATCH", body: { isPublished: !post.is_published },
        });
        await loadList(post.is_published ? "글을 숨겼습니다." : "글을 다시 공개했습니다.");
      } catch (error) {
        say("list-flash", error.message, "notice bad");
        toggle.disabled = false;
      }
    });
    acts.append(toggle);

    row.append(title, tags, acts);
    return row;
  }

  async function loadList(flash) {
    try {
      var data = await call("/api/admin/posts?limit=50");
      var rows = el("rows");
      rows.textContent = "";
      if (!data.posts.length) {
        var empty = document.createElement("div");
        empty.className = "empty";
        empty.textContent = "아직 올린 글이 없습니다. 오른쪽 위 ‘새 글 쓰기’로 시작하세요.";
        rows.append(empty);
      } else {
        data.posts.forEach(function (post) { rows.append(rowOf(post)); });
      }
      el("list-count").textContent = "모두 " + data.pagination.total + "건";
      say("list-flash", flash || "", "notice good");
      show("view-list");
    } catch (error) {
      show("view-login");
      say("login-error", error.message, "notice bad");
    }
  }

  /* ── 편집기 ── */

  function focusBody() { el("body").focus(); }

  document.querySelectorAll(".toolbar button[data-cmd]").forEach(function (button) {
    button.addEventListener("click", function () {
      focusBody();
      document.execCommand(button.dataset.cmd, false, null);
    });
  });

  document.querySelectorAll(".toolbar button[data-block]").forEach(function (button) {
    button.addEventListener("click", function () {
      focusBody();
      document.execCommand("formatBlock", false, button.dataset.block);
    });
  });

  el("add-link").addEventListener("click", function () {
    var url = window.prompt("연결할 주소를 https:// 로 시작해 입력하세요.", "https://");
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) return window.alert("https:// 로 시작하는 주소만 넣을 수 있습니다.");
    focusBody();
    document.execCommand("createLink", false, url);
  });

  el("add-image").addEventListener("click", function () {
    var url = window.prompt("이미지 주소를 https:// 로 시작해 입력하세요.", "https://");
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) return window.alert("https:// 로 시작하는 주소만 넣을 수 있습니다.");
    focusBody();
    document.execCommand("insertImage", false, url);
  });

  /* 붙여넣기는 서식 없이 — 서버 sanitize 와 어긋나는 태그가 끼지 않게 한다. */
  el("body").addEventListener("paste", function (event) {
    event.preventDefault();
    var text = (event.clipboardData || window.clipboardData).getData("text/plain");
    document.execCommand("insertText", false, text);
  });

  function openEditorNew() {
    editingId = null;
    el("editor-title").textContent = "새 글 쓰기";
    el("title").value = "";
    el("body").innerHTML = "";
    el("editor-state").textContent = "";
    say("editor-error", "");
    show("view-editor");
    el("title").focus();
  }

  async function openEditor(id) {
    try {
      var data = await call("/api/admin/post?id=" + id);
      editingId = data.post.id;
      el("editor-title").textContent = "글 고치기";
      el("title").value = data.post.title;
      el("body").innerHTML = data.post.body_html;
      el("editor-state").textContent = "마지막 저장 " + dateFormat.format(new Date(data.post.updated_at));
      say("editor-error", "");
      show("view-editor");
      el("title").focus();
    } catch (error) {
      say("list-flash", error.message, "notice bad");
    }
  }

  el("new-post").addEventListener("click", openEditorNew);
  el("editor-back").addEventListener("click", function () { loadList(); });
  el("cancel").addEventListener("click", function () {
    if (window.confirm("쓴 내용을 버리고 목록으로 갈까요?")) loadList();
  });

  el("save").addEventListener("click", async function () {
    say("editor-error", "");
    var title = el("title").value.trim();
    var bodyHtml = el("body").innerHTML.trim();
    if (!title) return say("editor-error", "제목을 입력해 주세요.", "notice bad");
    if (!bodyHtml || !el("body").textContent.trim()) {
      return say("editor-error", "본문을 입력해 주세요.", "notice bad");
    }
    var button = el("save");
    button.disabled = true;
    el("editor-state").textContent = "저장하는 중…";
    try {
      if (editingId) {
        await call("/api/admin/notices/" + editingId, { method: "PATCH", body: { title: title, bodyHtml: bodyHtml } });
        await loadList("글을 고쳤습니다.");
      } else {
        await call("/api/admin/notices", { method: "POST", body: { title: title, bodyHtml: bodyHtml } });
        await loadList("새 글을 올렸습니다.");
      }
    } catch (error) {
      say("editor-error", error.message, "notice bad");
      el("editor-state").textContent = "";
    } finally {
      button.disabled = false;
    }
  });

  /* ── 방문 통계 ── */

  var statsRange = "month";

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function num(value) { return Number(value || 0).toLocaleString("ko-KR"); }

  function seconds(value) {
    var s = Number(value || 0);
    if (s < 60) return s + "초";
    return Math.floor(s / 60) + "분 " + (s % 60) + "초";
  }

  function table(head, rows, render) {
    if (!rows || !rows.length) return '<p class="empty">아직 쌓인 기록이 없습니다.</p>';
    var top = rows.reduce(function (max, row) { return Math.max(max, Number(row._bar || 0)); }, 0) || 1;
    var body = rows.map(function (row) {
      var width = Math.round(Number(row._bar || 0) / top * 100);
      // 칸 안에 네모를 넣으면 브라우저가 표 밖으로 밀어낸다. 줄 자체에 색을 깐다.
      var tint = "linear-gradient(to right, rgba(255,217,46,.55) " + width + "%, transparent " + width + "%)";
      return '<tr style="background-image:' + tint + '">' + render(row) + "</tr>";
    }).join("");
    return '<table class="stat-table"><thead><tr>' + head + "</tr></thead><tbody>" + body + "</tbody></table>";
  }

  function spark(rows, labelOf, title, hint) {
    if (!rows || !rows.length) return "";
    var top = rows.reduce(function (max, r) { return Math.max(max, r.views); }, 0) || 1;
    var bars = rows.map(function (r) {
      var h = r.views ? Math.max(4, Math.round(r.views / top * 100)) : 2;
      return '<i class="' + (r.views ? "" : "dim") + '" style="height:' + h + '%" title="'
        + esc(labelOf(r)) + " · " + num(r.views) + '회"></i>';
    }).join("");
    var first = labelOf(rows[0]);
    var last = labelOf(rows[rows.length - 1]);
    return '<section class="panel"><h2>' + esc(title) + "</h2>"
      + '<p class="hint">' + esc(hint) + "</p>"
      + '<div class="spark">' + bars + "</div>"
      + '<div class="spark-x"><span>' + esc(first) + "</span><span>" + esc(last) + "</span></div></section>";
  }

  /* 기록이 있는 날만 그리면 하루 이틀치가 화면을 가득 채운 검은 덩어리가 된다.
     비어 있는 날·주·달도 자리를 잡아 준다. */
  function ymd(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0")
      + "-" + String(d.getDate()).padStart(2, "0");
  }
  function fillSeries(rows, key, count, step) {
    var found = {};
    (rows || []).forEach(function (row) { found[String(row[key]).slice(0, 10)] = row; });
    var now = new Date();
    var base;
    if (step === "week") {
      base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      base.setDate(base.getDate() - ((base.getDay() + 6) % 7));   // 그 주의 월요일
    } else if (step === "month") {
      base = new Date(now.getFullYear(), now.getMonth(), 1);
    } else {
      base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    }
    var out = [];
    for (var i = count - 1; i >= 0; i--) {
      var d;
      if (step === "week") d = new Date(base.getFullYear(), base.getMonth(), base.getDate() - i * 7);
      else if (step === "month") d = new Date(base.getFullYear(), base.getMonth() - i, 1);
      else d = new Date(base.getFullYear(), base.getMonth(), base.getDate() - i);
      var k = ymd(d);
      var row = found[k];
      if (!row) { row = { views: 0, sessions: 0 }; row[key] = k; }
      out.push(row);
    }
    return out;
  }

  function day(value) { return String(value || "").slice(5).replace("-", "."); }
  function month(value) { return String(value || "").slice(0, 7).replace("-", "."); }

  function drawStats(data) {
    var t = data.totals || {};
    var pages = (data.pages || []).map(function (r) { return Object.assign({ _bar: r.views }, r); });
    var sources = (data.sources || []).map(function (r) { return Object.assign({ _bar: r.sessions }, r); });
    var devices = (data.devices || []).map(function (r) { return Object.assign({ _bar: r.sessions }, r); });
    var browsers = (data.browsers || []).map(function (r) { return Object.assign({ _bar: r.sessions }, r); });
    var entries = (data.entries || []).map(function (r) { return Object.assign({ _bar: r.sessions }, r); });
    var paths = (data.paths || []).map(function (r) { return Object.assign({ _bar: r.moves }, r); });
    var events = (data.events || []).map(function (r) { return Object.assign({ _bar: r.hits }, r); });

    var deviceName = { pc: "PC", mobile: "휴대폰", tablet: "태블릿", unknown: "알 수 없음" };

    var html = ""
      + '<div class="cards">'
      + '<div class="card"><b>' + num(t.views) + "</b><span>본 쪽수</span></div>"
      + '<div class="card"><b>' + num(t.sessions) + "</b><span>방문</span></div>"
      + '<div class="card"><b>' + num(t.visitors) + "</b><span>사람 수 (하루 기준)</span></div>"
      + '<div class="card"><b>' + seconds(t.dwell_sec) + "</b><span>머문 시간</span></div>"
      + '<div class="card"><b>' + num(t.scroll_pct) + "%</b><span>내려 읽은 정도</span></div>"
      + "</div>";

    html += spark(fillSeries(data.daily, "on_day", data.days || 30, "day"),
      function (r) { return day(r.on_day); }, "날마다", "고른 기간의 하루치 쪽수입니다.");
    html += spark(fillSeries(data.weekly, "on_week", 12, "week"),
      function (r) { return day(r.on_week); }, "주마다", "최근 12주입니다.");
    html += spark(fillSeries(data.monthly, "on_month", 12, "month"),
      function (r) { return month(r.on_month); }, "달마다", "최근 12달입니다.");

    html += '<section class="panel"><h2>어떤 기기로 보는가</h2>'
      + '<p class="hint">방문 수 기준입니다.</p>'
      + table('<th>기기</th><th class="num">방문</th><th class="num">쪽수</th>', devices, function (r) {
          return "<td>" + esc(deviceName[r.name] || r.name) + '</td><td class="num">' + num(r.sessions)
            + '</td><td class="num">' + num(r.views) + "</td>";
        })
      + "</section>";

    html += '<section class="panel"><h2>브라우저와 운영체제</h2>'
      + '<p class="hint">카카오톡·네이버앱으로 들어온 것도 따로 셉니다.</p>'
      + table('<th>브라우저</th><th>운영체제</th><th class="num">방문</th>', browsers, function (r) {
          return "<td>" + esc(r.name) + "</td><td>" + esc(r.os) + '</td><td class="num">' + num(r.sessions) + "</td>";
        })
      + "</section>";

    html += '<section class="panel"><h2>어디서 들어오는가</h2>'
      + '<p class="hint">바깥에서 들어온 길입니다. 사이트 안에서의 이동은 빼고 셉니다.</p>'
      + table('<th>갈래</th><th>출처</th><th class="num">방문</th>', sources, function (r) {
          return "<td>" + esc(r.kind) + "</td><td>" + esc(r.host) + '</td><td class="num">' + num(r.sessions) + "</td>";
        })
      + "</section>";

    html += '<section class="panel"><h2>처음 닿는 쪽</h2>'
      + '<p class="hint">방문이 시작된 자리입니다.</p>'
      + table('<th>쪽</th><th class="num">방문</th>', entries, function (r) {
          return "<td>" + esc(r.path) + '</td><td class="num">' + num(r.sessions) + "</td>";
        })
      + "</section>";

    html += '<section class="panel"><h2>어느 쪽을 보는가</h2>'
      + '<p class="hint">머문 시간과 내려 읽은 정도를 같이 봅니다.</p>'
      + table('<th>쪽</th><th class="num">쪽수</th><th class="num">방문</th><th class="num">머문 시간</th><th class="num">내려 읽음</th>',
          pages, function (r) {
            return "<td>" + esc(r.path) + '</td><td class="num">' + num(r.views)
              + '</td><td class="num">' + num(r.sessions)
              + '</td><td class="num">' + seconds(r.dwell_sec)
              + '</td><td class="num">' + num(r.scroll_pct) + "%</td>";
          })
      + "</section>";

    html += '<section class="panel"><h2>어느 메뉴로 옮겨 가는가</h2>'
      + '<p class="hint">사이트 안에서 눌러 간 길입니다.</p>'
      + table('<th>길</th><th class="num">횟수</th>', paths, function (r) {
          return '<td class="flow">' + esc(r.from_path) + '<span class="arrow">→</span>' + esc(r.to_path)
            + '</td><td class="num">' + num(r.moves) + "</td>";
        })
      + "</section>";

    html += '<section class="panel"><h2>눌린 것</h2>'
      + '<p class="hint">전화, 상담 예약, 특강 배너, 바깥 링크입니다.</p>'
      + table('<th>갈래</th><th>누른 곳</th><th class="num">횟수</th>', events, function (r) {
          return "<td>" + esc(r.name) + "</td><td>" + esc(r.label) + '</td><td class="num">' + num(r.hits) + "</td>";
        })
      + "</section>";

    var hours = data.hours || [];
    if (hours.length) {
      var byHour = [];
      for (var h = 0; h < 24; h++) {
        var found = hours.filter(function (r) { return r.hour === h; })[0];
        byHour.push({ hour: h, views: found ? found.views : 0 });
      }
      html += spark(byHour, function (r) { return r.hour + "시"; }, "몇 시에 들어오는가", "서울 시각 기준입니다.");
    }

    el("stats-body").innerHTML = html;
  }

  async function loadStats() {
    say("stats-error", "");
    el("stats-body").innerHTML = '<p class="empty">불러오는 중…</p>';
    try {
      var data = await call("/api/admin/stats?range=" + statsRange);
      if (data.needsSetup) {
        el("stats-body").innerHTML = '<p class="empty">통계 표가 아직 만들어지지 않았습니다. '
          + 'Supabase SQL Editor 에서 db/schema.sql 의 page_views · page_events 부분을 한 번 실행해 주세요.</p>';
        return;
      }
      drawStats(data);
    } catch (error) {
      el("stats-body").innerHTML = "";
      say("stats-error", error.message, "notice bad");
    }
  }

  el("to-stats").addEventListener("click", function () { show("view-stats"); loadStats(); });
  el("to-list").addEventListener("click", function () { show("view-list"); });
  Array.prototype.forEach.call(document.querySelectorAll(".range [data-range]"), function (button) {
    button.addEventListener("click", function () {
      statsRange = button.getAttribute("data-range");
      Array.prototype.forEach.call(document.querySelectorAll(".range [data-range]"), function (other) {
        other.classList.toggle("is-on", other === button);
      });
      loadStats();
    });
  });

  start();
})();
