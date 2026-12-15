// Changes only the TEXT of words (text nodes and a few labels).
// Never replaces, moves or clones page elements, so buttons and scripts keep working.
(() => {
  if (window.__tplusCleanup) {
    try { window.__tplusCleanup(); } catch (e) {}
  }

  const SKIP = "script,style,noscript,code,pre,textarea,svg,[contenteditable=''],[contenteditable='true'],[translate='no'],.notranslate";
  const ATTRS = ["placeholder", "title", "aria-label", "alt"];
  const BTN = "input[type=button],input[type=submit],input[type=reset]";
  const ATTR_SEL = "[placeholder],[title],[aria-label],[alt]," + BTN;

  let dead = false;
  let on = false;
  let gen = 0;
  let observer = null;
  let timer = null;
  let used = "";
  const rec = new WeakMap();
  const touched = new Set();
  let queue = new Set();

  const read = (n, a) => (a ? n.getAttribute(a) : n.nodeValue);
  const write = (n, a, v) => (a ? n.setAttribute(a, v) : (n.nodeValue = v));
  const key = (a) => a || "#";
  const status = (m) => {
    if (dead) return;
    try { chrome.runtime.sendMessage({ type: "status", ...m }).catch(() => {}); } catch (e) {}
  };

  // ---- small progress toast in the page corner (top frame only, never takes clicks) ----
  let pill = null;
  let pillPct = null;
  let pillFill = null;
  let progDone = 0;
  let progTotal = 0;

  function currentPct() {
    if (!progTotal) return 0;
    return Math.min(100, Math.round((progDone / progTotal) * 100));
  }

  function pillUpdate() {
    if (!pill || !pillPct || !pillFill) return;
    const pct = currentPct();
    pillPct.textContent = pct + "%";
    pillFill.style.width = pct + "%";
  }

  function pillShow(show) {
    if (window !== window.top) return;
    if (show && !pill && !dead) {
      const host = document.createElement("div");
      host.style.cssText = "all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647;pointer-events:none";
      const root = host.attachShadow({ mode: "closed" });
      root.innerHTML =
        "<style>@keyframes s{to{transform:rotate(360deg)}}" +
        ".p{display:flex;flex-direction:column;gap:5px;min-width:154px;font:500 13px -apple-system,sans-serif;color:#fff;" +
        "background:#2F6FC9;padding:8px 14px;border-radius:14px;box-shadow:0 4px 14px rgba(0,0,0,.25);font-variant-numeric:tabular-nums}" +
        ".row{display:flex;align-items:center;justify-content:space-between;gap:10px}" +
        ".l{display:flex;align-items:center;gap:8px}" +
        ".r{width:14px;height:14px;flex:none;border:2px solid rgba(255,255,255,.35);border-top-color:#fff;border-radius:50%;animation:s .7s linear infinite}" +
        ".pct{font-size:12px;font-weight:600;opacity:.92}" +
        ".bar{height:3px;background:rgba(255,255,255,.24);border-radius:99px;overflow:hidden}" +
        ".fill{height:100%;width:0%;background:#FF9900;border-radius:99px;transition:width .2s ease}</style>" +
        "<div class='p'><div class='row'><div class='l'><div class='r'></div><span>Translating...</span></div><span class='pct'>0%</span></div><div class='bar'><div class='fill'></div></div></div>";
      pillPct = root.querySelector(".pct");
      pillFill = root.querySelector(".fill");
      document.documentElement.appendChild(host);
      pill = host;
      pillUpdate();
    } else if (show && pill) {
      pillUpdate();
    } else if (!show && pill) {
      pill.remove();
      pill = null;
      pillPct = null;
      pillFill = null;
    }
  }
  let busyCount = 0;
  function busy(d) {
    busyCount = Math.max(0, busyCount + d);
    if (busyCount === 0) {
      progDone = 0;
      progTotal = 0;
    }
    pillShow(on && busyCount > 0);
    status({ busy: d, pct: busyCount > 0 ? currentPct() : 0 });
  }

  // ---- page language + on-device engine (talks to bridge.js in the page) ----
  let reqId = 0;
  let lastError = "";
  function ask(payload) {
    return new Promise((resolve, reject) => {
      const id = ++reqId;
      const t = setTimeout(() => { window.removeEventListener("st-res", h); reject(new Error("No answer from page (timeout)")); }, 60000);
      function h(e) {
        const d = JSON.parse(e.detail);
        if (d.id !== id) return;
        clearTimeout(t);
        window.removeEventListener("st-res", h);
        d.error ? reject(new Error(d.error)) : resolve(d);
      }
      window.addEventListener("st-res", h);
      window.dispatchEvent(new CustomEvent("st-req", { detail: JSON.stringify({ id, ...payload }) }));
    });
  }

  async function detectLang() {
    const h = (document.documentElement.lang || "").toLowerCase().split("-")[0];
    if (h) return h;
    try {
      const r = await ask({ op: "detect", sample: (document.body.innerText || "").slice(0, 600) });
      return (r.lang || "").split("-")[0];
    } catch (e) { return ""; }
  }

  async function viaDevice(texts, src, target) {
    const from = src && src !== "auto" ? src : await detectLang();
    if (!from) throw new Error("Could not tell the page language. Pick it in From.");
    if (from === target) return texts;
    const r = await ask({ op: "tr", texts, from, to: target });
    return r.out;
  }

  async function translate(texts) {
    const { lang = "en", src = "auto", engine = "online" } = await chrome.storage.local.get(["lang", "src", "engine"]);
    if (engine === "device") {
      try {
        const r = await viaDevice(texts, src, lang);
        used = "device";
        lastError = "";
        return { out: r };
      } catch (e) {
        used = "fallback";
        lastError = e.message;
      }
    } else used = "online";
    try {
      const r = await chrome.runtime.sendMessage({ type: "tr", texts, target: lang, src });
      if (Array.isArray(r)) return { out: r };
      return r || { out: null, error: "No response from background" };
    } catch (e) {
      return { out: null, error: e.message || "Could not reach extension" };
    }
  }

  // ---- collect, prioritize viewport-first, translate in chunks, apply ----
  function slots(root, list) {
    if (root.nodeType === 3) {
      const p = root.parentElement;
      if (p && !p.closest(SKIP)) list.push([root, null]);
      return;
    }
    if (root.nodeType !== 1 || root.closest(SKIP)) return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) =>
        n.parentElement && !n.parentElement.closest(SKIP) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
    });
    let n;
    while ((n = w.nextNode())) list.push([n, null]);
    for (const el of [root, ...root.querySelectorAll(ATTR_SEL)]) {
      if (!el.matches || !el.matches(ATTR_SEL) || el.closest(SKIP)) continue;
      for (const a of ATTRS) if (el.hasAttribute(a)) list.push([el, a]);
      if (el.matches(BTN) && el.hasAttribute("value")) list.push([el, "value"]);
    }
  }

  function prioritize(todo) {
    if (todo.length <= 12) return todo;
    const vh = window.innerHeight || 800;
    const cacheRect = new Map();
    const visible = [];
    const rest = [];
    for (const item of todo) {
      const el = item[1] ? item[0] : item[0].parentElement;
      let near = false;
      if (el) {
        let v = cacheRect.get(el);
        if (v === undefined) {
          const r = el.getBoundingClientRect();
          v = (r.width > 0 || r.height > 0) && r.bottom > -200 && r.top < vh * 1.5;
          cacheRect.set(el, v);
        }
        near = v;
      }
      if (near) visible.push(item);
      else rest.push(item);
    }
    return visible.concat(rest);
  }

  async function run(root) {
    if (!on || dead) return;
    const my = gen;
    const list = [];
    slots(root, list);
    const raw = [];
    for (const [n, a] of list) {
      const cur = read(n, a);
      if (!cur || !/\p{L}/u.test(cur)) continue;
      const s = (rec.get(n) || {})[key(a)];
      if (s && s.out === cur) continue;
      raw.push([n, a, cur]);
    }
    if (!raw.length) return;

    const todo = prioritize(raw);
    const byText = new Map();
    for (const item of todo) {
      const k = item[2].trim();
      let arr = byText.get(k);
      if (!arr) byText.set(k, (arr = []));
      arr.push(item);
    }
    const uniq = [...byText.keys()];

    progTotal += uniq.length;
    busy(1);
    try {
      let idx = 0;
      let chunkSize = 15;
      while (idx < uniq.length) {
        if (!on || dead || my !== gen) return;
        const part = uniq.slice(idx, idx + chunkSize);
        idx += part.length;
        chunkSize = 25;

        const r = await translate(part);
        if (!on || dead || my !== gen) return;
        if (!r || !r.out) {
          lastError = (r && r.error) || "Translation failed";
          status({ err: lastError });
          return;
        }
        if (lastError && used === "online") {
          lastError = "";
          status({ err: "" });
        }

        const res = r.out;
        for (let j = 0; j < part.length; j++) {
          const tr = res[j];
          if (!tr) continue;
          const items = byText.get(part[j]);
          if (!items) continue;
          for (const [n, a, cur] of items) {
            if (read(n, a) !== cur) continue;
            const out = cur.match(/^\s*/)[0] + tr + cur.match(/\s*$/)[0];
            let o = rec.get(n);
            if (!o) rec.set(n, (o = {}));
            const prev = o[key(a)];
            o[key(a)] = { orig: prev && prev.out === cur ? prev.orig : cur, out };
            touched.add(n);
            if (out !== cur) write(n, a, out);
          }
        }

        progDone += part.length;
        pillUpdate();
        status({ pct: currentPct() });
      }
    } finally {
      if (my === gen && !dead) busy(-1);
    }
  }

  function restore() {
    for (const n of touched) {
      const o = rec.get(n);
      if (!o) continue;
      for (const k in o) {
        const a = k === "#" ? null : k;
        try { if (read(n, a) === o[k].out) write(n, a, o[k].orig); } catch (e) {}
      }
      rec.delete(n);
    }
    touched.clear();
  }

  function schedule(node) {
    queue.add(node);
    clearTimeout(timer);
    timer = setTimeout(() => {
      const q = [...queue];
      queue = new Set();
      q.forEach((n) => n.isConnected && run(n));
    }, 300);
  }

  function start() {
    if (on || dead) return;
    on = true;
    gen++;
    lastError = "";
    progDone = 0;
    progTotal = 0;
    status({ on: true, pct: 0, err: "" });
    run(document.body || document.documentElement);
    observer = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === "childList") m.addedNodes.forEach((n) => schedule(n));
        else schedule(m.target);
      }
    });
    observer.observe(document.documentElement, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ATTRS.concat("value"),
    });
  }

  function stop() {
    if (!on) return;
    on = false;
    gen++;
    lastError = "";
    if (observer) observer.disconnect();
    observer = null;
    clearTimeout(timer);
    queue = new Set();
    busyCount = 0;
    progDone = 0;
    progTotal = 0;
    pillShow(false);
    restore();
    status({ on: false, busyReset: true, err: "" });
  }

  function onMessage(m, s, send) {
    if (dead) return;
    if (m.type === "get") send({ on, used, err: lastError });
    else if (m.type === "set") {
      if (m.on) start();
      else stop();
    } else if (m.type === "detect") {
      detectLang().then((l) => send(l));
      return true;
    }
  }
  chrome.runtime.onMessage.addListener(onMessage);

  async function syncWithSite() {
    if (dead) return;
    try {
      let host = window === window.top ? location.hostname : "";
      if (!host) host = await chrome.runtime.sendMessage({ type: "host" });
      const { alwaysSites = {} } = await chrome.storage.local.get("alwaysSites");
      if (dead) return;
      if (host && alwaysSites[host]) {
        if (!on) start();
        else status({ on: true });
      } else if (on) {
        stop();
      }
    } catch (e) {}
  }

  function onPageShow(e) {
    if (e.persisted) syncWithSite();
  }
  window.addEventListener("pageshow", onPageShow);

  window.__tplusCleanup = () => {
    dead = true;
    on = false;
    gen++;
    if (observer) observer.disconnect();
    observer = null;
    clearTimeout(timer);
    queue = new Set();
    busyCount = 0;
    progDone = 0;
    progTotal = 0;
    pillShow(false);
    window.removeEventListener("pageshow", onPageShow);
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch (e) {}
  };

  syncWithSite();
})();
