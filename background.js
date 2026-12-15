const cache = new Map();
const tabs = {}; // tabId -> { on, busy, pct, err }
const aborts = new Map(); // tabId -> AbortController

function abortTab(tabId) {
  const c = aborts.get(tabId);
  if (c) {
    c.abort();
    aborts.delete(tabId);
  }
}

function tabSignal(tabId) {
  if (!tabId) return undefined;
  let c = aborts.get(tabId);
  if (!c || c.signal.aborted) {
    c = new AbortController();
    aborts.set(tabId, c);
  }
  return c.signal;
}

async function fetchWithAbort(url, opts, signal, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onAbort = () => ctrl.abort();
  if (signal) signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }
}

async function translateBatchClients5(batch, target, src, signal) {
  const url =
    "https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=" +
    encodeURIComponent(src || "auto") + "&tl=" + encodeURIComponent(target);
  const body = batch.map((s) => "q=" + encodeURIComponent(s)).join("&");
  const r = await fetchWithAbort(
    url,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body,
    },
    signal
  );
  if (!r.ok) {
    const err = new Error(r.status === 429 ? "Rate limited by Google (429). Try again shortly." : "Google Translate error (HTTP " + r.status + ")");
    err.status = r.status;
    throw err;
  }
  const j = await r.json();
  if (!Array.isArray(j) || j.length !== batch.length) {
    throw new Error("Unexpected response from translation server");
  }
  return j.map((item, idx) => {
    if (Array.isArray(item)) return typeof item[0] === "string" ? item[0] : batch[idx];
    if (typeof item === "string") return item;
    return batch[idx];
  });
}

async function translateOneGtx(s, target, src, signal) {
  const url =
    "https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=" +
    encodeURIComponent(src || "auto") + "&tl=" + encodeURIComponent(target) +
    "&q=" + encodeURIComponent(s);
  const r = await fetchWithAbort(url, {}, signal);
  if (!r.ok) {
    const err = new Error(r.status === 429 ? "Rate limited by Google (429). Try again shortly." : "Google Translate error (HTTP " + r.status + ")");
    err.status = r.status;
    throw err;
  }
  const j = await r.json();
  return j[0].map((x) => x[0]).join("");
}

async function translateBatchFallback(batch, target, src, signal) {
  try {
    return await translateBatchClients5(batch, target, src, signal);
  } catch (e1) {
    if (signal?.aborted) throw e1;
    // Fallback to gtx endpoint sequentially/small-parallel if clients5 fails
    const out = new Array(batch.length);
    for (let i = 0; i < batch.length; i++) {
      if (signal?.aborted) throw e1;
      out[i] = await translateOneGtx(batch[i], target, src, signal);
    }
    return out;
  }
}

async function translateMany(texts, target, src, tabId) {
  const signal = tabSignal(tabId);
  const out = new Array(texts.length);
  const missing = [];

  for (let i = 0; i < texts.length; i++) {
    const s = texts[i];
    if (s.length > 1800) {
      out[i] = s;
      continue;
    }
    const key = (src || "auto") + "\u0001" + target + "\u0001" + s;
    if (cache.has(key)) out[i] = cache.get(key);
    else missing.push([i, s, key]);
  }

  if (!missing.length) return { out };

  // Pack missing strings into batches of <= 25 items and <= 2500 chars
  const batches = [];
  let cur = [];
  let chars = 0;
  for (const item of missing) {
    const len = item[1].length;
    if (cur.length >= 25 || (cur.length > 0 && chars + len > 2500)) {
      batches.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(item);
    chars += len;
  }
  if (cur.length) batches.push(cur);

  try {
    for (const b of batches) {
      if (signal?.aborted) return { out: null, error: "Cancelled" };
      const res = await translateBatchFallback(b.map((x) => x[1]), target, src, signal);
      for (let j = 0; j < b.length; j++) {
        const [idx, , key] = b[j];
        out[idx] = res[j];
        cache.set(key, res[j]);
      }
    }
    return { out };
  } catch (e) {
    if (signal?.aborted) return { out: null, error: "Cancelled" };
    return { out: null, error: e.message || "Translation failed" };
  }
}

function badge(tabId) {
  const t = tabs[tabId] || {};
  if (t.on && t.busy > 0) {
    chrome.action.setBadgeBackgroundColor({ tabId, color: "#FF8A00" });
    chrome.action.setBadgeText({ tabId, text: "..." });
  } else if (t.on) {
    chrome.action.setBadgeBackgroundColor({ tabId, color: "#2F9E5B" });
    chrome.action.setBadgeText({ tabId, text: "ON" });
  } else {
    chrome.action.setBadgeText({ tabId, text: "" });
  }
}

async function hostOf(tabId) {
  try {
    const t = await chrome.tabs.get(tabId);
    return t.url ? new URL(t.url).hostname : "";
  } catch (e) {
    return "";
  }
}

async function ensureContent(tabId) {
  try {
    const t = await chrome.tabs.get(tabId);
    if (!t.url || !/^https?:/.test(t.url)) return false;
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ["bridge.js"], world: "MAIN" });
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ["content.js"] });
    return true;
  } catch (e) {
    return false;
  }
}

async function queryState(tabId) {
  const r = await chrome.tabs.sendMessage(tabId, { type: "get" }, { frameId: 0 });
  if (r) {
    const t = (tabs[tabId] = tabs[tabId] || { on: false, busy: 0, pct: 0, err: "" });
    t.on = !!r.on;
    if (!t.on) {
      t.busy = 0;
      t.pct = 0;
      t.err = "";
    }
    badge(tabId);
  }
  return r || { on: false };
}

async function getState(tabId) {
  const h = await hostOf(tabId);
  const { alwaysSites = {} } = await chrome.storage.local.get("alwaysSites");
  const always = Boolean(h && alwaysSites[h]);
  try {
    const r = await queryState(tabId);
    return { ...r, host: h, always };
  } catch (e) {
    if (await ensureContent(tabId)) {
      try {
        const r = await queryState(tabId);
        return { ...r, host: h, always };
      } catch (e2) {}
    }
    return { on: false, unreachable: true, host: h, always };
  }
}

async function setTab(tabId, on) {
  if (!on) {
    abortTab(tabId);
    const t = (tabs[tabId] = tabs[tabId] || { on: false, busy: 0, pct: 0, err: "" });
    t.on = false;
    t.busy = 0;
    t.pct = 0;
    t.err = "";
    badge(tabId);
  }
  try {
    await chrome.tabs.sendMessage(tabId, { type: "set", on });
  } catch (e) {
    if (await ensureContent(tabId)) {
      try {
        await chrome.tabs.sendMessage(tabId, { type: "set", on });
      } catch (e2) {}
    }
  }
}

async function setAlways(tabId, always) {
  const h = await hostOf(tabId);
  if (!h) return;
  const { alwaysSites = {} } = await chrome.storage.local.get("alwaysSites");
  if (always) alwaysSites[h] = 1;
  else delete alwaysSites[h];
  await chrome.storage.local.set({ alwaysSites });
  await chrome.storage.local.remove("sites");
}

chrome.runtime.onMessage.addListener((m, sender, send) => {
  if (m.type === "tr") {
    translateMany(m.texts, m.target, m.src, sender.tab?.id).then(send);
    return true;
  }
  if (m.type === "host") {
    try { send(new URL(sender.tab.url).hostname); } catch (e) { send(""); }
    return false;
  }
  if (m.type === "status" && sender.tab) {
    const id = sender.tab.id;
    const t = (tabs[id] = tabs[id] || { on: false, busy: 0, pct: 0, err: "" });
    if (typeof m.on === "boolean" && sender.frameId === 0) t.on = m.on;
    if (m.busyReset) {
      t.busy = 0;
      t.pct = 0;
    } else if (m.busy) {
      t.busy = Math.max(0, (t.busy || 0) + m.busy);
    }
    if (typeof m.pct === "number" && sender.frameId === 0) t.pct = m.pct;
    if (typeof m.err === "string" && sender.frameId === 0) t.err = m.err;
    if (!t.on || !t.busy) {
      if (!t.on) { t.busy = 0; t.err = ""; }
      t.pct = 0;
    }
    badge(id);
    return false;
  }
  if (m.type === "state") {
    getState(m.tabId).then((s) => {
      const t = tabs[m.tabId] || {};
      send({
        ...s,
        err: s.err || t.err || "",
        busy: s.on ? (t.busy || 0) : 0,
        pct: s.on && t.busy ? (t.pct || 0) : 0,
      });
    });
    return true;
  }
  if (m.type === "detect") {
    chrome.tabs.sendMessage(m.tabId, { type: "detect" }, { frameId: 0 }).then(send, () => send(null));
    return true;
  }
  if (m.type === "setTab") {
    setTab(m.tabId, m.on).then(() => send({ ok: true }));
    return true;
  }
  if (m.type === "setAlways") {
    setAlways(m.tabId, !!m.always).then(() => send({ ok: true }));
    return true;
  }
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.remove("sites").catch(() => {});
});

chrome.tabs.onUpdated.addListener((id, info) => {
  if (info.status === "loading") {
    abortTab(id);
    delete tabs[id];
    badge(id);
  }
});

chrome.tabs.onRemoved.addListener((id) => {
  abortTab(id);
  delete tabs[id];
});

chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== "toggle") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  await setTab(tab.id, !(await getState(tab.id)).on);
});
