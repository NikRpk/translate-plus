const LANGS = [
  ["en", "English"], ["ja", "Japanese"], ["de", "German"], ["sv", "Swedish"], ["no", "Norwegian"],
  ["da", "Danish"], ["fi", "Finnish"], ["fr", "French"], ["es", "Spanish"], ["it", "Italian"],
  ["pt", "Portuguese"], ["nl", "Dutch"], ["pl", "Polish"], ["ru", "Russian"], ["tr", "Turkish"],
  ["ar", "Arabic"], ["hi", "Hindi"], ["th", "Thai"], ["vi", "Vietnamese"], ["id", "Indonesian"],
  ["zh-CN", "Chinese (Simplified)"], ["zh-TW", "Chinese (Traditional)"], ["ko", "Korean"],
];
const $ = (id) => document.getElementById(id);
const src = $("src"), lang = $("lang"), sw = $("sw"), alwaysEl = $("always"), note = $("note");
let tabId, on = false, busy = 0, pct = 0, always = false, host = "", engine = "online";
let seq = 0, busyAction = 0;

src.innerHTML = '<option value="auto">Detect language</option>' + LANGS.map(([c, n]) => `<option value="${c}">${n}</option>`).join("");
lang.innerHTML = LANGS.map(([c, n]) => `<option value="${c}">${n}</option>`).join("");

function paint(used, err) {
  const showBusy = on && busy > 0;
  sw.className = "sw" + (on ? " on" : "");
  $("state").textContent = on ? "Translation on" : "Translation off";
  $("spin").className = "spin" + (showBusy ? " show" : "");
  $("sub").textContent = showBusy
    ? (pct > 0 ? `Translating... ${pct}%` : "Translating...")
    : on
      ? (always ? "Always on for this site" : "On for this page only")
      : "Click to translate this page";
  alwaysEl.checked = always;
  alwaysEl.disabled = !host;
  $("always-wrap").className = "always" + (host ? "" : " dis");
  $("host-label").textContent = host || "this site";
  $("e-online").className = engine === "online" ? "sel" : "";
  $("e-device").className = engine === "device" ? "sel" : "";
  if (on && engine === "device" && used === "fallback")
    show("On-device failed: " + (err || "unknown") + ". Used online.", true);
  else if (on && err)
    show(err, true);
  else if (note.className === "err" && !note.textContent.startsWith("Reload this page"))
    show("");
}
function show(t, err) { note.textContent = t; note.className = err ? "err" : ""; }

async function poll() {
  if (!tabId || busyAction > 0) return;
  const mine = seq;
  const r = await chrome.runtime.sendMessage({ type: "state", tabId });
  if (mine !== seq || busyAction > 0) return;
  on = !!r.on;
  busy = r.busy || 0;
  pct = r.pct || 0;
  always = !!r.always;
  if (typeof r.host === "string") host = r.host;
  if (r.unreachable) show("Reload this page once. It cannot be reached yet.", true);
  else if (note.className === "err" && note.textContent.startsWith("Reload this page")) show("");
  paint(r.used, r.err);
}

async function reapply() {
  if (!on) return;
  await chrome.runtime.sendMessage({ type: "setTab", tabId, on: false });
  await chrome.runtime.sendMessage({ type: "setTab", tabId, on: true });
}

// Download the on-device language pack. Needs a click, so it runs here.
async function prepareDevice() {
  if (!("Translator" in self)) {
    show("On-device needs Chrome 138 or newer.", true);
    return false;
  }
  let from = src.value;
  if (from === "auto") from = await chrome.runtime.sendMessage({ type: "detect", tabId });
  if (!from) {
    show("Pick the From language first. I could not detect it.", true);
    return false;
  }
  const to = lang.value;
  if (from === to) return true;
  try {
    const av = await Translator.availability({ sourceLanguage: from, targetLanguage: to });
    if (av === "unavailable") {
      show(`On-device cannot do ${from} to ${to}.`, true);
      return false;
    }
    if (av !== "available") {
      $("spin").className = "spin show";
      await Translator.create({
        sourceLanguage: from, targetLanguage: to,
        monitor(m) { m.addEventListener("downloadprogress", (e) => show(`Downloading language pack: ${Math.round(e.loaded * 100)}%`)); },
      });
      show("Language pack ready.");
    }
    return true;
  } catch (e) {
    show("On-device failed: " + e.message, true);
    return false;
  } finally {
    paint();
  }
}

sw.onclick = async () => {
  seq++;
  busyAction++;
  try {
    on = !on;
    if (!on) { busy = 0; pct = 0; }
    paint();
    if (on && engine === "device") await prepareDevice();
    await chrome.runtime.sendMessage({ type: "setTab", tabId, on });
  } finally {
    busyAction--;
    await poll();
  }
};

alwaysEl.onchange = async () => {
  seq++;
  busyAction++;
  try {
    always = alwaysEl.checked;
    paint();
    await chrome.runtime.sendMessage({ type: "setAlways", tabId, always });
    if (always && !on) {
      on = true;
      paint();
      if (engine === "device") await prepareDevice();
      await chrome.runtime.sendMessage({ type: "setTab", tabId, on: true });
    }
  } finally {
    busyAction--;
    await poll();
  }
};

async function setEngine(e) {
  seq++;
  busyAction++;
  try {
    if (e === "device" && !(await prepareDevice())) e = "online";
    engine = e;
    await chrome.storage.local.set({ engine });
    paint();
    await reapply();
  } finally {
    busyAction--;
    await poll();
  }
}
$("e-online").onclick = () => setEngine("online");
$("e-device").onclick = () => setEngine("device");

src.onchange = async () => {
  seq++;
  busyAction++;
  try {
    await chrome.storage.local.set({ src: src.value });
    if (engine === "device") await prepareDevice();
    await reapply();
  } finally {
    busyAction--;
    await poll();
  }
};
lang.onchange = async () => {
  seq++;
  busyAction++;
  try {
    await chrome.storage.local.set({ lang: lang.value });
    if (engine === "device") await prepareDevice();
    await reapply();
  } finally {
    busyAction--;
    await poll();
  }
};

if (!("Translator" in self)) {
  const b = $("e-device");
  b.disabled = true;
  b.style.opacity = ".45";
  b.style.cursor = "not-allowed";
  b.title = "Chrome on this Mac does not offer the on-device translator";
}

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab.id;
  const s = await chrome.storage.local.get(["lang", "src", "engine"]);
  lang.value = s.lang || "en";
  src.value = s.src || "auto";
  engine = s.engine || "online";
  if (!("Translator" in self)) { engine = "online"; chrome.storage.local.set({ engine }); }
  await poll();
  setInterval(poll, 500);
})();
