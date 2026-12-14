const cache = new Map();
const tabs = {}; // tabId -> { on, busy }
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

async function translateOne(s, target, src, signal) {
  if (signal?.aborted) return s;
  const key = src + "\u0001" + target + "\u0001" + s;
  if (cache.has(key)) return cache.get(key);
  if (s.length > 1800) return s;
  const url =
    "https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=" +
    encodeURIComponent(src || "auto") + "&tl=" + encodeURIComponent(target) +
    "&q=" + encodeURIComponent(s);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  const onAbort = () => ctrl.abort();
  if (signal) signal.addEventListener("abort", onAbort, { once: true });
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) return s;
    const j = await r.json();
    const out = j[0].map((x) => x[0]).join("");
    cache.set(key, out);
    return out;
  } catch (e) {
    return s;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }
}

async function translateMany(texts, target, src, tabId) {
  const signal = tabSignal(tabId);
  const out = new Array(texts.length);
  let i = 0;
  async function worker() {
    while (i < texts.length && !signal?.aborted) {
      const n = i++;
      out[n] = await translateOne(texts[n], target, src, signal);
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));
  return out;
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
    const t = (tabs[tabId] = tabs[tabId] || { on: false, busy: 0 });
    t.on = !!r.on;
    if (!t.on) t.busy = 0;
    badge(tabId);
  }
  return r || { on: false };
}

async function getState(tabId) {
  try {
    return await queryState(tabId);
  } catch (e) {
    if (await ensureContent(tabId)) {
      try {
        return await queryState(tabId);
      } catch (e2) {}
    }
    return { on: false, unreachable: true };
  }
}

async function setTab(tabId, on) {
  const h = await hostOf(tabId);
  if (h) {
    const { sites = {} } = await chrome.storage.local.get("sites");
    if (on) sites[h] = 1;
    else delete sites[h];
    await chrome.storage.local.set({ sites });
  }
  if (!on) {
    abortTab(tabId);
    const t = (tabs[tabId] = tabs[tabId] || { on: false, busy: 0 });
    t.on = false;
    t.busy = 0;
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
    const t = (tabs[id] = tabs[id] || { on: false, busy: 0, pct: 0 });
    if (typeof m.on === "boolean" && sender.frameId === 0) t.on = m.on;
    if (m.busyReset) {
      t.busy = 0;
      t.pct = 0;
    } else if (m.busy) {
      t.busy = Math.max(0, (t.busy || 0) + m.busy);
    }
    if (typeof m.pct === "number" && sender.frameId === 0) t.pct = m.pct;
    if (!t.on || !t.busy) {
      if (!t.on) t.busy = 0;
      t.pct = 0;
    }
    badge(id);
    return false;
  }
  if (m.type === "state") {
    getState(m.tabId).then((s) => {
      const t = tabs[m.tabId] || {};
      send({ ...s, busy: s.on ? (t.busy || 0) : 0, pct: s.on && t.busy ? (t.pct || 0) : 0 });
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
