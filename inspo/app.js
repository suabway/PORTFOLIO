/* Flatline Inspo: a mobile, offline library of saved Instagram posts and reels.
 * Data lives in IndexedDB on the device. No server, no account. */
(function () {
  "use strict";

  var T = window.INSPO_TAGS;
  var ZIP = window.INSPO_ZIP;
  var PAGE = 60;

  var state = {
    items: [],
    tags: [],
    view: "library",
    q: "",
    kind: "all",
    chip: null,
    shown: PAGE,
    open: null
  };

  /* ---------- tiny helpers ---------- */

  function $(id) { return document.getElementById(id); }

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === "text") n.textContent = v;
      else if (k === "on") Object.keys(v).forEach(function (ev) { n.addEventListener(ev, v[ev]); });
      else n.setAttribute(k, v === true ? "" : v);
    });
    (kids || []).forEach(function (c) { if (c) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }

  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }

  var toastTimer;
  function toast(msg, action) {
    var t = $("toast");
    clear(t);
    t.appendChild(el("span", { text: msg }));
    if (action) t.appendChild(el("button", { text: action.label, on: { click: function () { action.run(); t.classList.remove("show"); } } }));
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("show"); }, action ? 6000 : 3000);
  }

  // Instagram exports store UTF-8 bytes as Latin-1 escapes ("Ã©" for "é").
  function fixText(s) {
    if (typeof s !== "string") return "";
    try { return decodeURIComponent(escape(s)); } catch (e) { return s; }
  }

  function relDate(ms) {
    var d = new Date(ms);
    var days = Math.floor((Date.now() - ms) / 86400000);
    if (days < 1) return "Today";
    if (days < 2) return "Yesterday";
    if (days < 7) return days + " days ago";
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
  }

  /* ---------- Instagram links ---------- */

  var IG_RE = /https?:\/\/(?:www\.|m\.)?instagram\.com\/[^\s"'<>]+/gi;

  function parseIg(url) {
    var m = /instagram\.com\/(?:[\w.]+\/)?(p|reel|reels|tv)\/([\w-]+)/i.exec(url);
    if (m) {
      var kind = m[1].toLowerCase() === "p" ? "post" : "reel";
      return { id: m[2], code: m[2], kind: kind, url: "https://www.instagram.com/" + (kind === "post" ? "p" : "reel") + "/" + m[2] + "/" };
    }
    if (/instagram\.com\/share\//i.test(url)) {
      var clean = url.split("?")[0];
      return { id: "s_" + clean.replace(/\W+/g, "_").slice(-40), code: null, kind: /\/reel/i.test(clean) ? "reel" : "post", url: clean };
    }
    return null;
  }

  function findLinks(text) { return (text || "").match(IG_RE) || []; }

  /* ---------- storage ---------- */

  var dbp = new Promise(function (resolve, reject) {
    var req = indexedDB.open("flatline-inspo", 1);
    req.onupgradeneeded = function () {
      var db = req.result;
      db.createObjectStore("items", { keyPath: "id" });
      db.createObjectStore("thumbs");
      db.createObjectStore("meta");
    };
    req.onsuccess = function () { resolve(req.result); };
    req.onerror = function () { reject(req.error); };
  });

  function tx(store, mode, fn) {
    return dbp.then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(store, mode);
        var out = fn(t.objectStore(store));
        t.oncomplete = function () { resolve(out && "result" in out ? out.result : out); };
        t.onerror = function () { reject(t.error); };
      });
    });
  }

  var db = {
    all: function () { return tx("items", "readonly", function (s) { return s.getAll(); }); },
    put: function (items) { return tx("items", "readwrite", function (s) { items.forEach(function (i) { s.put(i); }); }); },
    del: function (id) { return tx("items", "readwrite", function (s) { s.delete(id); }); },
    getMeta: function (k) { return tx("meta", "readonly", function (s) { return s.get(k); }); },
    setMeta: function (k, v) { return tx("meta", "readwrite", function (s) { s.put(v, k); }); },
    getThumb: function (id) { return tx("thumbs", "readonly", function (s) { return s.get(id); }); },
    setThumb: function (id, b) { return tx("thumbs", "readwrite", function (s) { s.put(b, id); }); },
    delThumb: function (id) { return tx("thumbs", "readwrite", function (s) { s.delete(id); }); },
    wipe: function () {
      return Promise.all(["items", "thumbs", "meta"].map(function (n) { return tx(n, "readwrite", function (s) { s.clear(); }); }));
    }
  };

  function askPersist() {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  }

  /* ---------- tagging ---------- */

  function computeTags(item) {
    var auto = T.autoTags(item, state.tags);
    var add = (item.manual && item.manual.add) || [];
    var rem = (item.manual && item.manual.remove) || [];
    var set = {};
    auto.concat(add).forEach(function (t) { if (rem.indexOf(t) === -1) set[t] = 1; });
    return Object.keys(set);
  }

  function tagByName(n) {
    for (var i = 0; i < state.tags.length; i++) if (state.tags[i].name === n) return state.tags[i];
    return null;
  }

  function saveTags() { return db.setMeta("tags", state.tags); }

  /* ---------- adding items ---------- */

  function makeItem(link, extra) {
    var p = parseIg(link);
    if (!p) return null;
    var item = {
      id: p.id, code: p.code, kind: p.kind, url: p.url,
      author: extra.author || "", caption: extra.caption || "", notes: extra.notes || "",
      savedAt: extra.savedAt || Date.now(), addedAt: Date.now(),
      source: extra.source || "paste", hasThumb: false, manual: { add: [], remove: [] }
    };
    item.tags = computeTags(item);
    return item;
  }

  // Merge new items in; returns number actually new.
  function addItems(list) {
    var byId = {};
    state.items.forEach(function (i) { byId[i.id] = i; });
    var fresh = [], changed = [];
    list.forEach(function (n) {
      var old = byId[n.id];
      if (!old) { byId[n.id] = n; fresh.push(n); return; }
      // Fill in a caption/author we didn't have before.
      var touched = false;
      if (!old.caption && n.caption) { old.caption = n.caption; touched = true; }
      if (!old.author && n.author) { old.author = n.author; touched = true; }
      if (n.savedAt < old.savedAt) { old.savedAt = n.savedAt; touched = true; }
      if (touched) { old.tags = computeTags(old); changed.push(old); }
    });
    state.items = Object.keys(byId).map(function (k) { return byId[k]; });
    askPersist();
    return db.put(fresh.concat(changed)).then(function () { render(); return fresh.length; });
  }

  /* ---------- search ---------- */

  function haystack(i) {
    return T.norm([i.caption, i.notes, i.author, (i.tags || []).join(" ")].join(" "));
  }

  function matchTags(q) {
    if (!q) return [];
    return state.tags.filter(function (t) {
      var name = T.norm(t.name);
      if (name === q || name.replace(/ /g, "") === q.replace(/ /g, "")) return true;
      if (q.length > 3 && name.indexOf(q) === 0) return true;
      return (t.words || []).some(function (w) { return T.norm(w) === q; });
    }).map(function (t) { return t.name; });
  }

  function filtered() {
    var q = T.norm(state.q).trim().replace(/^#/, "");
    var hitTags = matchTags(q);
    var tokens = q.split(/\s+/).filter(Boolean);
    return state.items.filter(function (i) {
      if (state.kind !== "all" && i.kind !== state.kind) return false;
      if (state.chip && (i.tags || []).indexOf(state.chip) === -1) return false;
      if (!q) return true;
      var hay = haystack(i);
      if (hitTags.length && (i.tags || []).some(function (t) { return hitTags.indexOf(t) !== -1; })) return true;
      return tokens.every(function (tok) { return hay.indexOf(tok) !== -1; });
    }).sort(function (a, b) { return b.savedAt - a.savedAt; });
  }

  /* ---------- thumbnails ---------- */

  var thumbUrls = {};
  function thumbUrl(id) {
    if (thumbUrls[id]) return Promise.resolve(thumbUrls[id]);
    return db.getThumb(id).then(function (b) {
      if (!b) return null;
      thumbUrls[id] = URL.createObjectURL(b);
      return thumbUrls[id];
    });
  }

  var io = "IntersectionObserver" in window ? new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      io.unobserve(e.target);
      fillThumb(e.target);
    });
  }, { rootMargin: "300px" }) : null;

  function fillThumb(box) {
    thumbUrl(box.dataset.id).then(function (u) {
      if (!u) return;
      box.insertBefore(el("img", { src: u, alt: "", decoding: "async" }), box.firstChild);
      box.classList.add("has-img");
    });
  }

  function shrinkImage(file) {
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () {
        var max = 720, w = img.naturalWidth, h = img.naturalHeight, s = Math.min(1, max / Math.max(w, h));
        var c = document.createElement("canvas");
        c.width = Math.round(w * s); c.height = Math.round(h * s);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(img.src);
        c.toBlob(function (b) { resolve(b || file); }, "image/jpeg", 0.8);
      };
      img.onerror = function () { resolve(file); };
      img.src = URL.createObjectURL(file);
    });
  }

  /* ---------- rendering ---------- */

  function card(i) {
    var cap = (i.notes || i.caption || "").replace(/\s+/g, " ").trim();
    var box = el("div", { class: "thumb kind-" + i.kind, "data-id": i.id }, [
      el("p", { class: "thumb-text", text: cap || (i.kind === "reel" ? "Reel" : "Post") + (i.author ? " by @" + i.author : "") })
    ]);
    if (i.hasThumb) { if (io) io.observe(box); else fillThumb(box); }
    var label = (i.kind === "reel" ? "Reel" : "Post") + (i.author ? " by " + i.author : "") + (cap ? ": " + cap.slice(0, 80) : "");
    return el("li", null, [
      el("button", { class: "tile", "aria-label": label, on: { click: function () { openSheet(i.id); } } }, [
        box,
        el("span", { class: "badge", "aria-hidden": "true", text: i.kind === "reel" ? "Reel" : "Post" }),
        el("span", { class: "meta", "aria-hidden": "true" }, [
          el("span", { class: "who", text: i.author ? "@" + i.author : relDate(i.savedAt) }),
          el("span", { class: "tags", text: (i.tags || []).slice(0, 2).join(" · ") })
        ])
      ])
    ]);
  }

  function renderChips() {
    var c = $("chips");
    clear(c);
    var counts = {};
    state.items.forEach(function (i) { (i.tags || []).forEach(function (t) { counts[t] = (counts[t] || 0) + 1; }); });
    var names = state.tags.map(function (t) { return t.name; }).sort(function (a, b) { return (counts[b] || 0) - (counts[a] || 0); });
    names.forEach(function (n) {
      c.appendChild(el("button", {
        class: "chip", "aria-pressed": state.chip === n ? "true" : "false",
        on: { click: function () { state.chip = state.chip === n ? null : n; state.shown = PAGE; renderLibrary(); } }
      }, [n, el("span", { class: "n", text: String(counts[n] || 0) })]));
    });
  }

  function renderLibrary() {
    renderChips();
    var list = filtered();
    var g = $("grid");
    clear(g);
    list.slice(0, state.shown).forEach(function (i) { g.appendChild(card(i)); });
    if (list.length > state.shown) {
      g.appendChild(el("li", { class: "more" }, [el("button", { class: "btn", text: "Show more", on: { click: function () { state.shown += PAGE; renderLibrary(); } } })]));
    }
    var filtering = state.q || state.chip || state.kind !== "all";
    $("count").textContent = state.items.length ? list.length + (filtering ? " of " + state.items.length : "") + " saved" : "";
    var empty = $("empty");
    empty.hidden = list.length > 0;
    empty.querySelector(".empty-title").textContent = state.items.length ? "No matches" : "Nothing here yet";
    empty.querySelector("p:not(.empty-title)").textContent = state.items.length
      ? "Try another word, or clear the filters."
      : "Import the posts and reels you sent to flatlineaccount, or paste a link.";
    empty.querySelector("button").hidden = state.items.length > 0;
    $("q-clear").hidden = !state.q;
  }

  function rankList(ol, rows, onPick) {
    clear(ol);
    if (!rows.length) { ol.appendChild(el("li", { class: "muted", text: "Not enough saves yet." })); return; }
    rows.forEach(function (r) {
      ol.appendChild(el("li", null, [el("button", { on: { click: function () { onPick(r.key); } } }, [
        el("span", { class: "k", text: r.label || r.key }),
        el("span", { class: "v", text: r.n + (r.up ? "  ↑" : "") })
      ])]));
    });
  }

  function countBy(items, fn) {
    var m = {};
    items.forEach(function (i) { fn(i).forEach(function (k) { if (k) m[k] = (m[k] || 0) + 1; }); });
    return m;
  }

  function renderTrends() {
    var now = Date.now(), d30 = 30 * 86400000;
    var recent = state.items.filter(function (i) { return now - i.savedAt <= d30; });
    var prior = state.items.filter(function (i) { return now - i.savedAt > d30 && now - i.savedAt <= 2 * d30; });
    // Fall back to everything when there's been nothing in 30 days.
    var pool = recent.length >= 5 ? recent : state.items;

    var tg = $("trend-grid");
    clear(tg);
    var trending = state.items.filter(function (i) { return (i.tags || []).indexOf("trending") !== -1; })
      .sort(function (a, b) { return b.savedAt - a.savedAt; }).slice(0, 12);
    trending.forEach(function (i) { tg.appendChild(card(i)); });
    $("trend-empty").hidden = trending.length > 0;

    function top(map, before, n) {
      return Object.keys(map).map(function (k) { return { key: k, n: map[k], up: before && map[k] > (before[k] || 0) * 1.5 + 1 }; })
        .sort(function (a, b) { return b.n - a.n; }).slice(0, n);
    }
    var tagNow = countBy(pool, function (i) { return i.tags || []; });
    var tagBefore = countBy(prior, function (i) { return i.tags || []; });
    rankList($("rank-tags"), top(tagNow, tagBefore, 8), function (k) { go("library"); setChip(k); });

    var hNow = countBy(pool, function (i) { return T.hashtags(i.caption); });
    var hBefore = countBy(prior, function (i) { return T.hashtags(i.caption); });
    rankList($("rank-hashtags"), top(hNow, hBefore, 10).filter(function (r) { return r.n > 1; }).map(function (r) { r.label = "#" + r.key; return r; }),
      function (k) { go("library"); setQuery("#" + k); });

    var aNow = countBy(pool, function (i) { return [i.author]; });
    rankList($("rank-authors"), top(aNow, null, 10).filter(function (r) { return r.n > 1; }).map(function (r) { r.label = "@" + r.key; return r; }),
      function (k) { go("library"); setQuery(k); });
  }

  function renderSettings() {
    var ul = $("taglist");
    clear(ul);
    state.tags.forEach(function (t) {
      ul.appendChild(el("li", null, [
        el("span", { text: t.name }),
        el("button", { class: "icon-btn", "aria-label": "Remove tag " + t.name, text: "×", on: { click: function () {
          state.tags = state.tags.filter(function (x) { return x !== t; });
          saveTags().then(retagAll);
        } } })
      ]));
    });
    if (navigator.storage && navigator.storage.estimate) {
      navigator.storage.estimate().then(function (e) {
        $("storage-info").textContent = state.items.length + " saves, using about " + Math.max(1, Math.round((e.usage || 0) / 1048576)) + " MB on this device.";
      });
    }
  }

  function render() {
    if (state.view === "library") renderLibrary();
    if (state.view === "trends") renderTrends();
    if (state.view === "settings") renderSettings();
  }

  /* ---------- navigation ---------- */

  var TITLES = { library: "Library", trends: "Trends", add: "Add", settings: "More" };

  function go(view, fromHash) {
    if (!TITLES[view]) view = "library";
    state.view = view;
    Object.keys(TITLES).forEach(function (v) { $("view-" + v).hidden = v !== view; });
    document.querySelectorAll(".tabbar button").forEach(function (b) {
      if (b.dataset.go === view) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    $("view-title").textContent = TITLES[view];
    if (!fromHash && location.hash !== "#" + view) history.replaceState(null, "", "#" + view);
    window.scrollTo(0, 0);
    render();
  }

  function setQuery(q) { state.q = q; $("q").value = q; state.shown = PAGE; renderLibrary(); }
  function setChip(t) { state.chip = t; state.q = ""; $("q").value = ""; state.shown = PAGE; renderLibrary(); }

  /* ---------- detail sheet ---------- */

  function find(id) { for (var i = 0; i < state.items.length; i++) if (state.items[i].id === id) return state.items[i]; return null; }

  function openSheet(id) {
    var i = find(id);
    if (!i) return;
    state.open = id;
    $("sheet-title").textContent = (i.kind === "reel" ? "Reel" : "Post") + (i.author ? " by @" + i.author : "");
    $("sheet-open").href = i.url;
    $("sheet-caption").textContent = i.caption || "No caption saved.";
    $("sheet-notes").value = i.notes || "";
    $("sheet-preview").disabled = !i.code || !navigator.onLine;
    var media = $("sheet-media");
    clear(media);
    media.appendChild(el("p", { class: "muted", text: relDate(i.savedAt) + (i.hasThumb ? "" : ". No screenshot yet.") }));
    if (i.hasThumb) thumbUrl(i.id).then(function (u) { if (u) media.insertBefore(el("img", { src: u, alt: "Screenshot you attached" }), media.firstChild); });
    renderSheetTags(i);
    var d = $("sheet");
    if (d.showModal) d.showModal(); else d.setAttribute("open", "");
  }

  function renderSheetTags(i) {
    var box = $("sheet-tags");
    clear(box);
    state.tags.forEach(function (t) {
      var on = (i.tags || []).indexOf(t.name) !== -1;
      box.appendChild(el("button", { class: "chip", "aria-pressed": on ? "true" : "false", text: t.name, on: { click: function () {
        i.manual = i.manual || { add: [], remove: [] };
        var add = i.manual.add, rem = i.manual.remove;
        function drop(a) { var k = a.indexOf(t.name); if (k !== -1) a.splice(k, 1); }
        if (on) { drop(add); rem.push(t.name); } else { drop(rem); add.push(t.name); }
        i.tags = computeTags(i);
        db.put([i]);
        renderSheetTags(i);
      } } }));
    });
  }

  function closeSheet() {
    var d = $("sheet");
    if (d.close) d.close(); else d.removeAttribute("open");
  }

  /* ---------- Instagram export import ---------- */

  function parseExport(json, path) {
    var folder = (/inbox\/([^/]+)\//.exec(path || "") || [])[1] || path || "thread";
    var people = (json.participants || []).map(function (p) { return fixText(p.name); });
    var title = fixText(json.title || "") || people.join(", ");
    var shares = [];
    (json.messages || []).forEach(function (m) {
      var links = [];
      if (m.share && m.share.link) links.push(m.share.link);
      findLinks(fixText(m.content)).forEach(function (l) { links.push(l); });
      links.forEach(function (link) {
        shares.push({
          link: link,
          caption: fixText(m.share && m.share.share_text),
          author: fixText(m.share && m.share.original_content_owner),
          savedAt: m.timestamp_ms || Date.now()
        });
      });
    });
    return { key: folder, title: title, people: people, shares: shares };
  }

  function readImportFiles(files) {
    var threads = {};
    function addThread(t) {
      var cur = threads[t.key];
      if (!cur) threads[t.key] = t; else cur.shares = cur.shares.concat(t.shares);
    }
    return Array.prototype.reduce.call(files, function (p, f) {
      return p.then(function () {
        if (/\.zip$/i.test(f.name) || f.type === "application/zip") {
          return ZIP.list(f).then(function (entries) {
            var msgs = entries.filter(function (e) { return /messages\/(inbox|message_requests)\/[^/]+\/message_\d+\.json$/i.test(e.name); });
            if (!msgs.length) throw new Error("No messages found in " + f.name + ". Make sure you picked Messages and JSON format.");
            return msgs.reduce(function (pp, e) {
              return pp.then(function () { return ZIP.readText(f, e); }).then(function (txt) { addThread(parseExport(JSON.parse(txt), e.name)); });
            }, Promise.resolve());
          });
        }
        return f.text().then(function (txt) {
          var json = JSON.parse(txt);
          if (json && json.items && json.version) return restoreBackup(json); // a backup picked here by mistake
          addThread(parseExport(json, f.webkitRelativePath || f.name));
        });
      });
    }, Promise.resolve()).then(function () {
      return Object.keys(threads).map(function (k) { return threads[k]; }).filter(function (t) { return t.shares.length; })
        .sort(function (a, b) { return b.shares.length - a.shares.length; });
    });
  }

  function showThreadPicker(threads) {
    var out = $("import-result");
    clear(out);
    if (!threads.length) { out.appendChild(el("p", { class: "muted", text: "No shared posts or reels were found in those files." })); return; }
    var flat = threads.filter(function (t) { return /flatline/i.test(t.key + " " + t.title + " " + t.people.join(" ")); });
    var preset = flat.length ? flat : [threads[0]];
    var form = el("form", { class: "picker" });
    form.appendChild(el("p", { class: "label", text: "Which chats should I pull from?" }));
    threads.forEach(function (t, idx) {
      var id = "thr-" + idx;
      form.appendChild(el("label", { class: "check", for: id }, [
        el("input", { type: "checkbox", id: id, value: String(idx), checked: preset.indexOf(t) !== -1 }),
        el("span", { text: t.title || t.key }),
        el("span", { class: "n", text: t.shares.length + " shared" })
      ]));
    });
    form.appendChild(el("button", { class: "btn primary", type: "submit", text: "Import" }));
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var picked = [];
      form.querySelectorAll("input:checked").forEach(function (c) { picked.push(threads[+c.value]); });
      var items = [];
      picked.forEach(function (t) {
        t.shares.forEach(function (s) {
          var it = makeItem(s.link, { caption: s.caption, author: s.author, savedAt: s.savedAt, source: "import" });
          if (it) items.push(it);
        });
      });
      addItems(items).then(function (n) {
        clear(out);
        out.appendChild(el("p", { class: "ok", text: "Added " + n + " new " + (n === 1 ? "save" : "saves") + ". " + (items.length - n) + " were already in your library." }));
        toast("Imported " + n + " saves", { label: "View", run: function () { go("library"); } });
      });
    });
    out.appendChild(form);
  }

  /* ---------- backup ---------- */

  function exportBackup() {
    var thumbs = {};
    var withThumb = state.items.filter(function (i) { return i.hasThumb; });
    return Promise.all(withThumb.map(function (i) {
      return db.getThumb(i.id).then(function (b) {
        if (!b) return;
        return new Promise(function (r) { var fr = new FileReader(); fr.onload = function () { thumbs[i.id] = fr.result; r(); }; fr.readAsDataURL(b); });
      });
    })).then(function () {
      var data = { app: "flatline-inspo", version: 1, exportedAt: new Date().toISOString(), tags: state.tags, items: state.items, thumbs: thumbs };
      var blob = new Blob([JSON.stringify(data)], { type: "application/json" });
      var name = "inspo-backup-" + new Date().toISOString().slice(0, 10) + ".json";
      var file = new File([blob], name, { type: "application/json" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        return navigator.share({ files: [file], title: "Inspo backup" }).catch(function () {});
      }
      var a = el("a", { href: URL.createObjectURL(blob), download: name });
      document.body.appendChild(a); a.click(); a.remove();
    });
  }

  function restoreBackup(data) {
    if (!data || !Array.isArray(data.items)) throw new Error("That isn't an Inspo backup.");
    if (Array.isArray(data.tags)) {
      data.tags.forEach(function (t) { if (!tagByName(t.name)) state.tags.push(t); });
      saveTags();
    }
    var thumbs = data.thumbs || {};
    return Promise.all(Object.keys(thumbs).map(function (id) {
      return fetch(thumbs[id]).then(function (r) { return r.blob(); }).then(function (b) { return db.setThumb(id, b); });
    })).then(function () { return addItems(data.items); }).then(function (n) {
      toast("Restored " + n + " saves");
    });
  }

  function retagAll() {
    state.items.forEach(function (i) { i.tags = computeTags(i); });
    return db.put(state.items).then(render);
  }

  /* ---------- share target and wiring ---------- */

  function handleIncomingShare() {
    var p = new URLSearchParams(location.search);
    var blob = [p.get("url"), p.get("text"), p.get("title")].filter(Boolean).join(" ");
    if (!blob) return;
    history.replaceState(null, "", location.pathname + "#library");
    var links = findLinks(blob);
    var note = (p.get("text") || "").replace(IG_RE, "").trim();
    var items = links.map(function (l) { return makeItem(l, { caption: note, source: "share" }); }).filter(Boolean);
    if (!items.length) { toast("That share didn't include an Instagram link."); return; }
    addItems(items).then(function (n) {
      toast(n ? "Saved to your library" : "Already in your library", { label: "Open", run: function () { openSheet(items[0].id); } });
    });
  }

  function wire() {
    document.querySelectorAll("[data-go]").forEach(function (b) {
      b.addEventListener("click", function () { go(b.dataset.go); });
    });
    window.addEventListener("hashchange", function () { go(location.hash.slice(1), true); });

    var qTimer;
    $("q").addEventListener("input", function (e) {
      clearTimeout(qTimer);
      qTimer = setTimeout(function () { state.q = e.target.value; state.shown = PAGE; renderLibrary(); }, 120);
    });
    $("search-form").addEventListener("submit", function (e) { e.preventDefault(); $("q").blur(); });
    $("q-clear").addEventListener("click", function () { setQuery(""); $("q").focus(); });

    document.querySelectorAll(".seg button").forEach(function (b) {
      b.addEventListener("click", function () {
        state.kind = b.dataset.kind; state.shown = PAGE;
        document.querySelectorAll(".seg button").forEach(function (x) { x.setAttribute("aria-checked", x === b ? "true" : "false"); });
        renderLibrary();
      });
    });

    $("paste-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var links = findLinks($("paste").value);
      var note = $("paste-note").value.trim();
      var items = links.map(function (l) { return makeItem(l, { notes: note, source: "paste" }); }).filter(Boolean);
      if (!items.length) { toast("I couldn't find an Instagram post or reel link there."); return; }
      addItems(items).then(function (n) {
        $("paste").value = ""; $("paste-note").value = "";
        toast(n ? "Saved " + n : "Already saved", { label: "View", run: function () { go("library"); } });
      });
    });

    $("import-file").addEventListener("change", function (e) {
      var files = e.target.files;
      if (!files.length) return;
      var out = $("import-result");
      clear(out);
      out.appendChild(el("p", { class: "muted", text: "Reading " + files.length + " file" + (files.length > 1 ? "s" : "") + "…" }));
      readImportFiles(files).then(showThreadPicker).catch(function (err) {
        clear(out);
        out.appendChild(el("p", { class: "err", text: err.message || String(err) }));
      }).then(function () { e.target.value = ""; });
    });

    $("export-btn").addEventListener("click", exportBackup);
    $("restore-file").addEventListener("change", function (e) {
      var f = e.target.files[0];
      if (!f) return;
      f.text().then(function (t) { return restoreBackup(JSON.parse(t)); })
        .catch(function (err) { toast(err.message || "Couldn't read that backup."); })
        .then(function () { e.target.value = ""; });
    });

    $("tag-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var name = $("new-tag").value.trim().toLowerCase();
      if (!name || tagByName(name)) return;
      state.tags.push({ name: name, words: [name], custom: true });
      $("new-tag").value = "";
      saveTags().then(retagAll).then(function () { toast("Added " + name); });
    });
    $("retag-btn").addEventListener("click", function () { retagAll().then(function () { toast("Re-sorted " + state.items.length + " saves"); }); });
    $("wipe-btn").addEventListener("click", function () {
      if (!confirm("Delete every save, note and screenshot on this device? Export a backup first if you want to keep them.")) return;
      db.wipe().then(function () { state.items = []; state.tags = T.DEFAULT_TAGS.slice(); return saveTags(); }).then(function () { render(); toast("Library cleared"); });
    });

    // Sheet
    $("sheet-close").addEventListener("click", closeSheet);
    $("sheet").addEventListener("click", function (e) { if (e.target === $("sheet")) closeSheet(); });
    $("sheet").addEventListener("close", function () { state.open = null; render(); });
    var nTimer;
    $("sheet-notes").addEventListener("input", function (e) {
      var i = find(state.open);
      if (!i) return;
      i.notes = e.target.value;
      clearTimeout(nTimer);
      nTimer = setTimeout(function () { i.tags = computeTags(i); db.put([i]); renderSheetTags(i); }, 400);
    });
    $("sheet-preview").addEventListener("click", function () {
      var i = find(state.open);
      if (!i || !i.code) return;
      var media = $("sheet-media");
      clear(media);
      media.appendChild(el("iframe", {
        src: "https://www.instagram.com/p/" + i.code + "/embed/captioned/",
        title: "Instagram preview", loading: "lazy", allowtransparency: "true", referrerpolicy: "strict-origin-when-cross-origin"
      }));
    });
    $("thumb-file").addEventListener("change", function (e) {
      var f = e.target.files[0], i = find(state.open);
      if (!f || !i) return;
      shrinkImage(f).then(function (b) { return db.setThumb(i.id, b); }).then(function () {
        if (thumbUrls[i.id]) { URL.revokeObjectURL(thumbUrls[i.id]); delete thumbUrls[i.id]; }
        i.hasThumb = true;
        return db.put([i]);
      }).then(function () { openSheet(i.id); toast("Screenshot saved"); e.target.value = ""; });
    });
    $("sheet-delete").addEventListener("click", function () {
      var i = find(state.open);
      if (!i) return;
      closeSheet();
      state.items = state.items.filter(function (x) { return x !== i; });
      db.del(i.id).then(render);
      toast("Removed", { label: "Undo", run: function () { addItems([i]); } });
    });

    function net() { $("offline-pill").hidden = navigator.onLine; }
    window.addEventListener("online", net);
    window.addEventListener("offline", net);
    net();
  }

  function boot() {
    wire();
    Promise.all([db.all(), db.getMeta("tags")]).then(function (r) {
      state.items = r[0] || [];
      state.tags = r[1] && r[1].length ? r[1] : T.DEFAULT_TAGS.slice();
      if (!r[1]) saveTags();
      go(location.hash.slice(1) || "library", true);
      handleIncomingShare();
    });

    if ("serviceWorker" in navigator && location.protocol !== "file:") {
      navigator.serviceWorker.register("sw.js").catch(function () {});
    }
  }

  boot();
})();
