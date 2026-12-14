const cache = new Map();
const tabs = {}; // tabId -> { on, busy }

async function translateOne(s, target, src) {
  const key = src + "\u0001" + target + "\u0001" + s;
  if (cache.has(key)) return cache.get(key);
  if (s.length > 1800) return s;
  const url =
    "https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=" +
    encodeURIComponent(src || "auto") + "&tl=" + encodeURIComponent(target) +
    "&q=" + encodeURIComponent(s);
  try {
    const r = await fetch(url);
    if (!r.ok) return s;
    const j = await r.json();
    const out = j[0].map((x) => x[0]).join("");
    cache.set(key, out);
    return out;
  } catch (e) {
    return s;
  }
}

async function translateMany(texts, target, src) {
  const out = new Array(texts.length);
  let i = 0;
  async function worker() {
    while (i < texts.length) {
      const n = i++;
      out[n] = await translateOne(texts[n], target, src);
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));
  return out;
}

function badge(tabId) {
  const t = tabs[tabId] || {};
  if (t.busy > 0) {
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
  const t = await chrome.tabs.get(tabId);
  return new URL(t.url).hostname;
}

async function getState(tabId) {
  try {
    const r = await chrome.tabs.sendMessage(tabId, { type: "get" }, { frameId: 0 });
    return r || { on: false };
  } catch (e) {
    return { on: false, unreachable: true };
  }
}

async function setTab(tabId, on) {
  const h = await hostOf(tabId);
  const { sites = {} } = await chrome.storage.local.get("sites");
  if (on) sites[h] = 1;
  else delete sites[h];
  await chrome.storage.local.set({ sites });
  try {
    await chrome.tabs.sendMessage(tabId, { type: "set", on });
  } catch (e) {}
}

chrome.runtime.onMessage.addListener((m, sender, send) => {
  if (m.type === "tr") {
    translateMany(m.texts, m.target, m.src).then(send);
    return true;
  }
  if (m.type === "host") {
    try { send(new URL(sender.tab.url).hostname); } catch (e) { send(""); }
    return false;
  }
  if (m.type === "status" && sender.tab) {
    const id = sender.tab.id;
    const t = (tabs[id] = tabs[id] || { on: false, busy: 0 });
    if (typeof m.on === "boolean" && sender.frameId === 0) t.on = m.on;
    if (m.busy) t.busy = Math.max(0, (t.busy || 0) + m.busy);
    badge(id);
    return false;
  }
  if (m.type === "state") {
    getState(m.tabId).then((s) => send({ ...s, busy: (tabs[m.tabId] || {}).busy || 0 }));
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

chrome.tabs.onRemoved.addListener((id) => delete tabs[id]);

chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== "toggle") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  await setTab(tab.id, !(await getState(tab.id)).on);
});
