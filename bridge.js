// Runs inside the page itself so Chrome's built-in Translator API is available.
(() => {
  if (window.__tplusBridge) return;
  window.__tplusBridge = true;
  const cache = {};
  addEventListener("st-req", async (e) => {
    const { id, op, texts, from, to, sample } = JSON.parse(e.detail);
    const reply = (d) => window.dispatchEvent(new CustomEvent("st-res", { detail: JSON.stringify({ id, ...d }) }));
    try {
      if (op === "detect") {
        if (!("LanguageDetector" in self)) return reply({ lang: "" });
        const d = await LanguageDetector.create();
        const r = await d.detect(sample);
        return reply({ lang: r[0] ? r[0].detectedLanguage : "" });
      }
      if (!("Translator" in self)) return reply({ error: "Translator API is missing on this page (needs Chrome 138+ and an https page)" });
      const k = from + ">" + to;
      let t = cache[k];
      if (!t) {
        const av = await Translator.availability({ sourceLanguage: from, targetLanguage: to });
        if (av === "unavailable") return reply({ error: "Chrome has no " + from + " to " + to + " model" });
        t = cache[k] = await Translator.create({ sourceLanguage: from, targetLanguage: to });
      }
      const out = [];
      for (const s of texts) out.push(await t.translate(s));
      reply({ out });
    } catch (err) {
      reply({ error: err.name + ": " + err.message });
    }
  });
})();
