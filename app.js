/* Deutsch A1 / A2 / B2 – Karteikarten, Grammatik & Fehlertraining. No build step, no dependencies. */
(() => {
  "use strict";

  const LESSONS = (window.LESSONS || []).slice().sort((a, b) => a.id - b.id);
  const $ = (s, el = document) => el.querySelector(s);
  const app = $("#app");

  // ---------- storage (safe) ----------
  // Per-site settings (A1 / A2 / B2). The B2 root page has no SITE object, so it keeps its original storage key.
  const SITE = Object.assign({
    key: "kompass-b2-flashcards-v1",
    bookLabel: "Kompass DaF B2",
    extraLabel: "Zusatz: B1 / B2 (nicht im Buch)",
    noGrammarExtra: "Dieser Zusatz-Wortschatz hat keinen Grammatikteil. Die Grammatik findest du in Lektion 1–10.<br><span class=\"fa\">این بخش فقط واژگان است؛ گرامر در درس‌های ۱ تا ۱۰ است.</span>",
  }, window.SITE || {});
  const KEY = SITE.key;
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const saved = load();
  const store = {
    known: saved.known || {},        // cardId -> true
    starred: saved.starred || {},    // cardId -> true
    mistakes: saved.mistakes || {},  // lessonId -> { w: {cardId: n}, g: {questionId: n} }
    dir: saved.dir || "de",
    lesson: saved.lesson || (LESSONS[0] && LESSONS[0].id),
    theme: saved.theme || null,
    auto: !!saved.auto,   // read the German word aloud automatically
    voice: saved.voice || "",                         // chosen German voice (name)
    rate: saved.rate || (saved.slow ? 0.75 : 1),      // speech speed
    play: Object.assign({ ex: true, coll: false, fa: false }, saved.play || {}),
    dailyDone: saved.dailyDone || {},
    pos: saved.pos || {},              // saved place per lesson / mode / filter: resume where you stopped
    mode: saved.mode || "cards",       // last used mode
    view: saved.view || {},            // lessonId -> { s: [sections], st: starOnly, un: unknownOnly }
  };
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* private mode etc. */ } };

  // ---------- state ----------
  const state = {
    mode: "cards",
    sections: new Set(), starOnly: false, unknownOnly: false,
    review: false,                  // true while practising the mistakes list
    deck: [], i: 0, flipped: false,
    round: { good: 0, bad: 0, missed: [] },
    learn: null, write: null,
    gview: "explain", gtopic: "", gquiz: null,
  };

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const lesson = () => LESSONS.find(l => l.id === store.lesson) || LESSONS[0];

  // ---------- mistakes ----------
  function mbox() {
    const k = String(lesson().id);
    if (!store.mistakes[k]) store.mistakes[k] = { w: {}, g: {} };
    return store.mistakes[k];
  }
  function addMistake(kind, id) { const m = mbox()[kind]; m[id] = (m[id] || 0) + 1; persist(); }
  function clearMistake(kind, id) { delete mbox()[kind][id]; persist(); }
  function undoMistake(kind, id) { const m = mbox()[kind]; if (m[id] > 1) m[id]--; else delete m[id]; persist(); }
  const mistakeCards = () => { const m = mbox().w; return lesson().cards.filter(c => m[c.id]); };
  const mistakeQs = () => { const m = mbox().g; return (lesson().quiz || []).filter(q => m[q.id]); };
  function wordWrong(c) { delete store.known[c.id]; addMistake("w", c.id); }
  function wordRight(c, firstTry = true) {
    if (firstTry) store.known[c.id] = true;
    if (state.review) clearMistake("w", c.id); else persist();
  }

  function pool() {
    const L = lesson(); if (!L) return [];
    return L.cards.filter(c =>
      (!state.sections.size || state.sections.has(c.s)) &&
      (!state.starOnly || store.starred[c.id]) &&
      (!state.unknownOnly || !store.known[c.id]));
  }

  // ---------- speech ----------
  // Uses the browser's built-in speech synthesis (Web Speech API) with a German voice.
  const sysTTS = "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
  const hasTTS = sysTTS || typeof Audio !== "undefined";
  let deVoice = null, faVoice = null, voicesLoaded = false, deVoices = [];
  // Higher score = more natural voice (cloud / neural voices first).
  function voiceScore(x) {
    let s = 0;
    if (/natural|neural|online|wavenet/i.test(x.name)) s += 6;
    if (/google/i.test(x.name)) s += 4;
    if (/premium|enhanced|siri|verbessert/i.test(x.name)) s += 4;
    if (/katja|conrad|amala|seraphina|florian|anna|petra|helena|markus|yannick|viktoria/i.test(x.name)) s += 1;
    if (/de[-_]DE/i.test(x.lang)) s += 2;
    if (/espeak|compact/i.test(x.name)) s -= 5;
    return s;
  }
  function pickVoice() {
    if (!sysTTS) return;
    const v = speechSynthesis.getVoices();
    if (v.length) voicesLoaded = true;
    deVoices = v.filter(x => /^de([-_]|$)/i.test(x.lang)).sort((a, b) => voiceScore(b) - voiceScore(a));
    deVoice = deVoices.find(x => x.name === store.voice) || deVoices[0] || null;
    faVoice = v.filter(x => /^fa([-_]|$)/i.test(x.lang)).sort((a, b) => voiceScore(b) - voiceScore(a))[0] || null;
    updateVoiceNote();
    if (typeof settingsOpen !== "undefined" && settingsOpen) renderSettings();
  }
  if (sysTTS) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; setTimeout(() => { voicesLoaded = true; pickVoice(); }, 2500); }
  // ---------- audio engine ----------
  // 1) real human recordings of single words (Wiktionary / Wikimedia Commons, free licences),
  // 2) optional neural voice that runs in the browser (Piper "Thorsten", downloaded once),
  // 3) the system voice (Web Speech API) as fallback.
  const cleanSay = t => String(t || "").replace(/_{2,}/g, " … ").replace(/\s+/g, " ").trim();
  const player = typeof Audio !== "undefined" ? new Audio() : null;
  let playerRes = null, playerTimer = null;
  const SILENT = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=";
  if (player) {
    player.preload = "auto";
    const unlock = () => { try { player.src = SILENT; const p = player.play(); if (p) p.catch(() => {}); } catch (e) {} document.removeEventListener("pointerdown", unlock, true); };
    document.addEventListener("pointerdown", unlock, true);
  }
  function stopPlayer() {
    clearTimeout(playerTimer);
    if (player) { try { player.pause(); } catch (e) {} }
    const r = playerRes; playerRes = null; if (r) r();
  }
  function stopAll() { stopPlayer(); if (sysTTS) speechSynthesis.cancel(); }
  function playUrl(url) {
    return new Promise((res, rej) => {
      if (!player) return rej(new Error("no audio"));
      stopPlayer();
      const done = () => { clearTimeout(playerTimer); if (playerRes === res) playerRes = null; res(); };
      playerRes = res;
      player.onended = done;
      player.onerror = () => { clearTimeout(playerTimer); if (playerRes === res) playerRes = null; rej(new Error("audio error")); };
      player.src = url;
      try { player.preservesPitch = true; } catch (e) {}
      player.defaultPlaybackRate = store.rate; player.playbackRate = store.rate;
      player.onloadedmetadata = () => { player.playbackRate = store.rate; };
      playerTimer = setTimeout(done, 30000);
      const p = player.play();
      if (p) p.catch(e => { clearTimeout(playerTimer); if (playerRes === res) playerRes = null; rej(e); });
    });
  }

  // --- 0) studio recordings: every word and sentence of the site, generated once with one natural voice
  //     (Piper "Thorsten" for German, "Amir" for Persian) and stored as audio/<lang>/<xx>/<hash>.mp3
  const APP_BASE = (() => { try { return new URL(".", document.currentScript.src).href; } catch (e) { return ""; } })();
  function cyrb53(str, seed = 0) {
    let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (let i = 0, ch; i < str.length; i++) {
      ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507); h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507); h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
  }
  const studioKey = text => cleanSay(text);
  const studioUrl = (text, lang) => { const h = cyrb53(studioKey(text)); return `${APP_BASE}audio/${lang}/${h.slice(0, 2)}/${h}.mp3`; };
  const studioMissing = new Set();
  const useStudio = () => store.engine !== "system";
  async function playStudio(text, lang) {
    const url = studioUrl(text, lang);
    if (studioMissing.has(url)) return false;
    try { await playUrl(url); return true; } catch (e) { studioMissing.add(url); return false; }
  }

  // --- 1) human recordings from Wiktionary
  const HUMAN_KEY = "kompass-human-audio-v1";
  let humanCache = {};
  try { humanCache = JSON.parse(localStorage.getItem(HUMAN_KEY) || "{}") || {}; } catch (e) {}
  const humanPending = new Map();
  const canOgg = (() => { try { return !!(player && player.canPlayType('audio/ogg; codecs="vorbis"')); } catch (e) { return false; } })();
  function humanWord(text) {
    const t = cleanSay(text).replace(/[.!?]$/, "").replace(/^(der|die|das|sich)\s+/i, "").trim();
    return /^[A-Za-zÄÖÜäöüß]+(-[A-Za-zÄÖÜäöüß]+)?$/.test(t) && t.length > 1 ? t : null;
  }
  const reEsc = x => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  function findHuman(word) {
    if (word in humanCache) return Promise.resolve(humanCache[word]);
    if (humanPending.has(word)) return humanPending.get(word);
    const api = "https://de.wiktionary.org/w/api.php?action=query&format=json&origin=*&generator=images&gimlimit=50&prop=imageinfo&iiprop=url&titles=" + encodeURIComponent(word);
    const p = fetch(api).then(r => r.json()).then(j => {
      const pages = Object.values((j.query && j.query.pages) || {});
      const re = new RegExp("(^De-|^LL-Q188 \\(deu\\)-.*-)" + reEsc(word) + "\\d?\\.(ogg|oga|wav|mp3|flac|opus)$", "i");
      const files = pages.filter(f => f.imageinfo && f.imageinfo[0] && re.test(f.title.replace(/^[^:]+:/, "")));
      const rank = f => { const n = f.title.replace(/^[^:]+:/, ""); return (n.toLowerCase().startsWith("de-" + word.toLowerCase() + ".") ? 4 : 0) + (/^De-/i.test(n) ? 2 : 0) + (/\.wav$/i.test(n) ? 1 : 0); };
      files.sort((a, b) => rank(b) - rank(a));
      const url = files.length ? files[0].imageinfo[0].url : "";
      humanCache[word] = url;
      try { localStorage.setItem(HUMAN_KEY, JSON.stringify(humanCache)); } catch (e) {}
      return url;
    }).catch(() => "").finally(() => humanPending.delete(word));
    humanPending.set(word, p);
    return p;
  }
  function playableUrl(url) {
    if (/\.(ogg|oga|opus|flac)$/i.test(url) && !canOgg) {
      const m = url.match(/^(https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/)(.+\/)([^/]+)$/);
      if (m) return m[1] + "transcoded/" + m[2] + m[3] + "/" + m[3] + ".mp3";
    }
    return url;
  }
  // Look up recordings in advance (so playback starts at once).
  function prefetchHuman(texts) {
    if (store.human !== true || useStudio()) return;
    texts.forEach(t => { const w = humanWord(t); if (w && !(w in humanCache)) findHuman(w); });
  }

  // --- 2) neural voice in the browser (Piper, voice "Thorsten")
  const NEURAL_VOICE = "de_DE-thorsten-medium";
  const NEURAL_LIBS = ["https://cdn.jsdelivr.net/npm/@diffusionstudio/vits-web@1.0.3/+esm", "https://esm.sh/@diffusionstudio/vits-web@1.0.3"];
  let neural = null, neuralState = "off", neuralMsg = "", neuralProgress = 0;
  const neuralCache = new Map();
  async function importNeural() {
    let last;
    for (const u of NEURAL_LIBS) { try { return await import(u); } catch (e) { last = e; } }
    throw last;
  }
  async function loadNeural(download) {
    if (neural) return neural;
    if (neuralState === "loading") return null;
    neuralState = "loading"; neuralMsg = ""; neuralProgress = 0; refreshSettings();
    try {
      const mod = await importNeural();
      const stored = (await mod.stored().catch(() => [])) || [];
      if (!stored.includes(NEURAL_VOICE)) {
        if (!download) { neuralState = "off"; refreshSettings(); return null; }
        const parts = {};
        await mod.download(NEURAL_VOICE, p => {
          if (p && p.total) { parts[p.url] = [p.loaded, p.total]; const v = Object.values(parts); neuralProgress = v.reduce((a, x) => a + x[0], 0) / v.reduce((a, x) => a + x[1], 0); refreshSettings(true); }
        });
      }
      await mod.predict({ text: "Hallo.", voiceId: NEURAL_VOICE });   // warm-up
      neural = mod; neuralState = "ready"; refreshSettings();
      return mod;
    } catch (e) {
      console.warn("Neural voice:", e);
      neuralState = "error"; neuralMsg = String(e && e.message || e).slice(0, 140); refreshSettings();
      return null;
    }
  }
  async function neuralUrl(text) {
    if (neuralCache.has(text)) return neuralCache.get(text);
    const blob = await neural.predict({ text, voiceId: NEURAL_VOICE });
    const u = URL.createObjectURL(blob);
    neuralCache.set(text, u);
    if (neuralCache.size > 300) { const k = neuralCache.keys().next().value; URL.revokeObjectURL(neuralCache.get(k)); neuralCache.delete(k); }
    return u;
  }
  if (store.engine === "neural") store.engine = "studio";   // the in-browser voice is replaced by the studio recordings

  // --- 3) system voice
  function sysUtter(text, lang) {
    return new Promise(res => {
      if (!sysTTS || !text) return res();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang === "fa" ? "fa-IR" : "de-DE";
      const v = lang === "fa" ? faVoice : deVoice; if (v) u.voice = v;
      u.rate = store.rate;
      let done = false;
      const fin = () => { if (!done) { done = true; clearTimeout(t); res(); } };
      const t = setTimeout(fin, 2000 + text.length * 140 / store.rate);
      u.onend = fin; u.onerror = fin;
      speechSynthesis.speak(u);
    });
  }
  // Speak and wait until finished (used everywhere, also in the listening mode).
  async function utter(text, lang = "de") {
    text = cleanSay(text);
    if (!text) return;
    if (useStudio() && await playStudio(text, lang)) return;
    if (lang === "de") {
      if (store.human === true) {
        const w = humanWord(text);
        if (w) { const url = await findHuman(w); if (url) { try { await playUrl(playableUrl(url)); return; } catch (e) { if (playableUrl(url) !== url) { try { await playUrl(url); return; } catch (e2) {} } } } }
      }
      if (store.engine === "neural" && neural) {
        try { await playUrl(await neuralUrl(text)); return; } catch (e) { console.warn(e); }
      }
    }
    return sysUtter(text, lang);
  }
  let speakToken = 0;
  function speak(text) {
    stopAll();
    const my = ++speakToken;
    text = cleanSay(text);
    if (!text) return;
    // Keep the click "user gesture" for the system voice when no other source applies.
    const w = store.human === true ? humanWord(text) : null;
    if (!useStudio() && !(w && humanCache[w] !== "") && !(store.engine === "neural" && neural)) { sysUtter(text, "de"); return; }
    utter(text).then(() => {}, () => {}); void my;
  }
  const wait = ms => new Promise(r => setTimeout(r, ms));
  // Text to read aloud for a headword: drop grammar notes and plural markers, read both parts of "A / B" and "A ≠ B".
  function noParens(t) { let o; do { o = t; t = t.replace(/\s*\([^()]*\)/g, " "); } while (t !== o); return t.replace(/\s+([,.!?;:])/g, "$1"); }
  function sayWord(w) {
    return noParens(w).split(/\s*[\/≠;]\s*/)
      .map(p => p.replace(/,.*$/, "").replace(/\s*\+\s*[ADG]\b.*$/, "").replace(/[~=≈]/g, " ").replace(/\s+/g, " ").trim())
      .filter(Boolean).join(", ");
  }
  const sayText = t => noParens(String(t)).replace(/\b(vgl\.|ugs\.)/g, " ").replace(/[≈≠=~]/g, ",").replace(/\s+/g, " ").replace(/^[\s,]+|[\s,]+$/g, "");
  const sayBtn = (text, cls = "say", title = "Vorlesen") =>
    hasTTS && text ? `<button type="button" class="${cls}" data-say="${esc(text)}" title="${title}" aria-label="${title}">🔊</button>` : "";
  function updateVoiceNote() {
    let n = document.getElementById("voiceNote");
    const show = !sysTTS || (voicesLoaded && !deVoice);
    if (!show) { if (n) n.hidden = true; return; }
    if (!n) {
      n = document.createElement("p"); n.id = "voiceNote"; n.className = "lesson-note";
      const app = document.getElementById("app"); if (!app) return;
      app.parentNode.insertBefore(n, app);
    }
    n.innerHTML = !sysTTS
      ? `Dein Browser unterstützt keine Sprachausgabe. Bitte Chrome, Edge oder Safari benutzen.<span class="fa">مرورگر شما از خواندن متن پشتیبانی نمی‌کند؛ لطفاً از Chrome، Edge یا Safari استفاده کنید.</span>`
      : `Auf diesem Gerät ist keine deutsche Stimme installiert – die Aussprache kann falsch klingen. Installiere „Deutsch“ in den Sprach- bzw. Text-zu-Sprache-Einstellungen deines Geräts.<span class="fa">روی این دستگاه صدای آلمانی نصب نیست و تلفظ ممکن است درست نباشد. در تنظیمات دستگاه، بخش زبان / تبدیل متن به گفتار، زبان آلمانی را نصب کنید.</span>`;
    n.hidden = false;
  }
  function cleanWord(w) {
    return w.replace(/\([^)]*\)/g, "").split(/\s*[\/≠]\s*/)[0]
      .replace(/,.*$/, "").replace(/\s*\+\s*[ADG]\b.*$/, "").replace(/\s+/g, " ").trim();
  }

  // ---------- header / filters ----------
  function initChrome() {
    const sel = $("#lesson");
    const opt = l => `<option value="${l.id}">${esc(l.title)} (${l.cards.length})</option>`;
    const book = LESSONS.filter(l => l.id < 100), extra = LESSONS.filter(l => l.id >= 100);
    sel.innerHTML = `<optgroup label="${esc(SITE.bookLabel)}">${book.map(opt).join("")}</optgroup>` +
      (extra.length ? `<optgroup label="${esc(SITE.extraLabel)}">${extra.map(opt).join("")}</optgroup>` : "");
    sel.value = store.lesson;
    sel.onchange = () => { store.lesson = +sel.value; persist(); loadView(); renderChips(); setMode(state.mode); };

    $("#themeBtn").onclick = () => {
      const cur = document.documentElement.dataset.theme ||
        (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
      store.theme = cur === "dark" ? "light" : "dark"; applyTheme(); persist();
    };
    applyTheme();

    document.querySelectorAll(".modes button").forEach(b => b.onclick = () => setMode(b.dataset.mode));

    const dir = $("#dirToggle");
    dir.checked = store.dir === "fa";
    dir.onchange = () => { store.dir = dir.checked ? "fa" : "de"; persist(); updateDirLabel(); restart(); };
    updateDirLabel();
    $("#starOnly").onchange = e => { state.starOnly = e.target.checked; saveView(); restart(); };
    initSettings();
    if (!(window.TAEGLICH || []).length) { const db = $("#dailyBtn"); if (db) db.hidden = true; }
    $("#unknownOnly").onchange = e => { state.unknownOnly = e.target.checked; saveView(); restart(); };
    const pa = $("#playAll");
    if (pa) pa.onclick = () => {
      if (state.mode === "listen") { togglePlay(); return; }
      setMode("listen"); togglePlay();
    };
    renderChips();
  }
  function applyTheme() { if (store.theme) document.documentElement.dataset.theme = store.theme; }
  function updateDirLabel() { $("#dirLabel").textContent = store.dir === "fa" ? "Persisch" : "Deutsch"; }
  function renderChips() {
    const L = lesson(); const box = $("#sections");
    const chips = [`<button class="chip ${state.sections.size ? "" : "on"}" data-s="">Alle</button>`]
      .concat(L.sections.map(s => `<button class="chip ${state.sections.has(s.id) ? "on" : ""}" data-s="${s.id}" title="${esc(s.title)}">${s.id} · ${esc(s.title)}</button>`));
    box.innerHTML = chips.join("");
    box.querySelectorAll(".chip").forEach(c => c.onclick = () => {
      const s = c.dataset.s;
      if (!s) state.sections.clear();
      else state.sections.has(s) ? state.sections.delete(s) : state.sections.add(s);
      saveView(); renderChips(); restart();
    });
  }
  function setMode(m, opts = {}) {
    state.mode = m;
    if (!opts.deck && m !== "mistakes") { store.mode = m; persist(); }
    document.querySelectorAll(".modes button").forEach(b => b.classList.toggle("active", b.dataset.mode === m));
    stopPlay();
    $(".filters").hidden = (["grammar", "mistakes", "artikel", "verben", "daily", "texte", "pruefung", "buch"].includes(m) || !!opts.deck);
    if (m === "grammar" && !opts.keepGrammar) { state.gview = "explain"; state.gquiz = null; }
    restart(opts);
    window.scrollTo({ top: 0 });
  }
  function updateStats() {
    const L = lesson(); const total = L.cards.length;
    const known = L.cards.filter(c => store.known[c.id]).length;
    const stars = L.cards.filter(c => store.starred[c.id]).length;
    const mw = Object.keys(mbox().w).length, mg = Object.keys(mbox().g).length;
    $("#stats").textContent = `${L.title}: ${known} / ${total} gelernt · ${stars} markiert · ${mw + mg} Fehler offen`;
    const note = $("#lessonNote");
    if (note) {
      const [de, fa] = (L.note || "").split(" · ");
      note.innerHTML = L.note ? `${esc(de)}${fa ? `<span class="fa">${esc(fa)}</span>` : ""}` : "";
      note.hidden = !L.note;
    }
    const badge = $("#mbadge");
    if (badge) { badge.textContent = mw + mg; badge.hidden = !(mw + mg); }
  }

  let shuffleOn = false;
  const POS_MODES = ["cards", "listen", "learn", "write"];
  const posKey = () => [store.lesson, state.mode, [...state.sections].sort().join(""), state.starOnly ? 1 : 0, state.unknownOnly ? 1 : 0, store.dir].join("|");
  const idsOf = a => (a || []).map(c => c.id);
  function savePos() {
    if (state.review || !POS_MODES.includes(state.mode)) return;
    let p = null;
    if (state.mode === "cards") p = { o: idsOf(state.deck), i: state.i, g: state.round.good, b: state.round.bad, m: idsOf(state.round.missed), sh: shuffleOn ? 1 : 0 };
    else if (state.mode === "listen") p = { o: idsOf(state.deck), i: state.play.i };
    else if (state.mode === "learn" && state.learn) { const L = state.learn; p = { q: idsOf(L.queue), t: L.total, n: L.n, r: L.right, w: idsOf(L.wrongCards) }; }
    else if (state.mode === "write" && state.write) { const W = state.write; p = { q: idsOf(W.queue), t: W.total, n: W.n, r: W.right, w: idsOf(W.wrongCards) }; }
    if (!p) return;
    p.ts = Date.now();
    store.pos[posKey()] = p;
    const keys = Object.keys(store.pos);
    if (keys.length > 60) keys.sort((a, b) => store.pos[a].ts - store.pos[b].ts).slice(0, keys.length - 60).forEach(k => delete store.pos[k]);
    persist();
  }
  function restorePos() {
    const p = store.pos[posKey()]; if (!p) return false;
    const byId = new Map(lesson().cards.map(c => [c.id, c]));
    const get = ids => (ids || []).map(id => byId.get(id)).filter(Boolean);
    if ((state.mode === "cards" || state.mode === "listen") && p.o) {
      const d = get(p.o); if (!d.length) return false;
      state.deck = d;
      if (state.mode === "cards") { state.i = Math.min(p.i || 0, d.length); state.round = { good: p.g || 0, bad: p.b || 0, missed: get(p.m) }; shuffleOn = !!p.sh; }
      else state.play.i = Math.min(p.i || 0, d.length - 1);
      return true;
    }
    if (state.mode === "learn" && p.q) {
      state.learn = { queue: get(p.q), total: p.t || 0, n: p.n || 0, right: p.r || 0, wrongSet: new Set(p.w || []), wrongCards: get(p.w), answered: false };
      return true;
    }
    if (state.mode === "write" && p.q) {
      state.write = { queue: get(p.q), total: p.t, n: p.n || 0, right: p.r || 0, done: false, wrongCards: get(p.w) };
      return true;
    }
    return false;
  }
  function saveView() {
    store.view[store.lesson] = { s: [...state.sections], st: state.starOnly ? 1 : 0, un: state.unknownOnly ? 1 : 0 };
    persist();
  }
  function loadView() {
    const v = store.view[store.lesson] || {};
    state.sections = new Set((v.s || []).filter(x => lesson().sections.some(s => s.id === x)));
    state.starOnly = !!v.st; state.unknownOnly = !!v.un;
    const so = $("#starOnly"); if (so) so.checked = state.starOnly;
    const uo = $("#unknownOnly"); if (uo) uo.checked = state.unknownOnly;
  }
  function restart(opts = {}) {
    state.review = !!opts.deck;
    state.deck = opts.deck ? shuffle(opts.deck) : (shuffleOn ? shuffle(pool()) : pool());
    state.i = 0; state.flipped = false; state.round = { good: 0, bad: 0, missed: [] };
    state.learn = null; state.write = null;
    if (state.play) state.play.i = 0;
    if (!opts.deck) {
      if (opts.fresh) { delete store.pos[posKey()]; persist(); }
      else restorePos();
    }
    if (state.mode !== "grammar") state.gquiz = null;
    render();
  }

  function render() {
    updateStats();
    setTimeout(savePos, 0);
    switch (state.mode) {
      case "cards": return renderCards();
      case "learn": return renderLearn();
      case "write": return renderWrite();
      case "grammar": return renderGrammar();
      case "mistakes": return renderMistakes();
      case "listen": return renderListen();
      case "artikel": return renderArtikel();
      case "verben": return renderVerben();
      case "daily": return renderDaily();
      case "texte": return renderTexte();
      case "pruefung": return renderPruefung();
      case "buch": return renderBuch();
      default: return renderList();
    }
  }

  const emptyMsg = () => `<div class="panel empty">Keine Karten für diese Auswahl.<br><span class="fa">کارتی با این فیلتر وجود ندارد.</span></div>`;
  const progressBar = (n, total, extra = "") =>
    `<div class="progress"><span>${Math.min(n, total)} / ${total}</span><div class="bar"><i style="width:${total ? (100 * n / total) : 0}%"></i></div>${extra}</div>`;
  const reviewBanner = () => state.review
    ? `<div class="banner"><b>Fehler-Training</b> · <span class="fa">مرور اشتباه‌ها — هر کلمه‌ای را درست جواب بدهی از فهرست حذف می‌شود.</span>
        <button class="link" data-goto="mistakes">Zurück zur Fehlerliste</button></div>` : "";

  // ---------- verb forms on cards (Präteritum, Perfekt) ----------
  let verbIdx = null;
  function cardVerb(c) {
    if (!window.VERBEN || !window.Konjugation) return null;
    if (!verbIdx) { verbIdx = new Map(); window.VERBEN.forEach(v => { if (!verbIdx.has(v.inf)) verbIdx.set(v.inf, []); verbIdx.get(v.inf).push(v); }); }
    if (/^(der|die|das)\s/i.test(c.w.trim())) return null;
    const part = sayWord(c.w).split(",")[0].trim();
    const refl = /^sich\s/.test(part);
    const w = part.replace(/^sich\s+/, "").split(/\s+/)[0];
    const cands = verbIdx.get(w); if (!cands) return null;
    return cands.find(x => !!x.refl === refl) || cands[0];
  }
  const vformCache = new Map();
  function verbForms(c) {
    if (vformCache.has(c.id)) return vformCache.get(c.id);
    let r = null;
    try {
      const v = cardVerb(c);
      if (v) {
        const k = window.Konjugation.conjugate(v);
        const row = id => { const t = k.tenses.find(x => x.id === id); return t ? t.rows[2][1] : ""; };
        r = { prt: row("prt"), perf: row("perf") };
        if (!r.prt || !r.perf) r = null;
      }
    } catch (e) { r = null; }
    vformCache.set(c.id, r);
    return r;
  }
  function verbFormsHtml(c, compact) {
    const f = verbForms(c); if (!f) return "";
    const one = (lab, fa, x) => `<span class="vf"><span class="vf-l">${lab} <span class="fa">${fa}</span></span> <b>er ${esc(x)}</b> ${sayBtn("er " + x)}</span>`;
    return `<div class="${compact ? "vforms compact" : "row vforms"}">${compact ? "" : `<div class="lab">Verbformen · <span class="fa">شکل‌های فعل</span></div>`}
      ${one("Präteritum", "گذشته‌ی ساده", f.prt)}${one("Perfekt", "گذشته‌ی نقلی", f.perf)}</div>`;
  }

  function backDetails(c) {
    return `
      ${verbFormsHtml(c)}
      <div class="row"><div class="lab">Synonym(e) ${sayBtn(sayText(c.syn))}</div><div class="syn">${esc(c.syn)}</div></div>
      <div class="row"><div class="lab">Beispiel ${sayBtn(c.de, "say", "Satz vorlesen (B)")} <span class="hint-tap">· Wort antippen = Bedeutung</span></div>
        <div class="ex">${sent(c.de)}</div><div class="exfa fa">${esc(c.fas)}</div></div>
      ${buchEx(c)}
      ${collHtml(c)}`;
  }
  // ---------- private book layer (decrypted in the browser with the owner's key) ----------
  const buchL = () => (window.BUCH || {})[lesson().id] || null;
  function buchEx(c) {
    const B = window.BUCH && window.BUCH[c.id.split("-")[0].slice(1)];
    const xs = B && B.beispiele && B.beispiele[c.id];
    if (!xs || !xs.length) return "";
    return `<div class="row buch-ex"><div class="lab">📖 Im Buch · <span class="fa">جمله‌ی کتاب</span></div>
      ${xs.map(x => `<div class="ex">${sent(x.de)} ${sayBtn(x.de)}</div><div class="exfa fa">${esc(x.fa)}</div>`).join("")}</div>`;
  }

  // ---------- flashcards ----------
  function renderCards() {
    const d = state.deck;
    if (!d.length) { app.innerHTML = emptyMsg(); return; }
    if (state.i >= d.length) return renderCardsDone();
    const c = d[state.i]; const faFront = store.dir === "fa";
    const star = store.starred[c.id] ? "on" : "";
    const front = faFront ? `<div class="big fa">${esc(c.fa)}</div>` : `<div class="big">${esc(c.w)}</div>`;
    const sec = lesson().sections.find(s => s.id === c.s);
    app.innerHTML = `
      ${reviewBanner()}
      ${progressBar(state.i, d.length, `<span class="tally"><span class="b">✗ ${state.round.bad}</span><span class="g">✓ ${state.round.good}</span></span>`)}
      <div class="stage">
        <div class="card ${state.flipped ? "flipped" : ""}" id="card" tabindex="0" role="button" aria-label="Karte umdrehen">
          <div class="face front">
            <span class="corner">${c.s} · ${esc(sec ? sec.title : "")}</span>
            <div class="tools">
              ${!faFront ? sayBtn(sayWord(c.w), "tool", "Vorlesen (A)") : ""}
              <button class="tool star ${star}" data-star="${c.id}" title="Markieren (S)">★</button>
            </div>
            ${front}
            <span class="hint">Klicken oder Leertaste zum Umdrehen</span>
          </div>
          <div class="face back">
            <div class="tools">
              ${sayBtn(sayWord(c.w), "tool", "Vorlesen (A)")}
              <button class="tool star ${star}" data-star="${c.id}" title="Markieren (S)">★</button>
            </div>
            <div class="head"><span class="hw">${esc(c.w)}</span><span class="mean fa">${esc(c.fa)}</span></div>
            ${backDetails(c)}
          </div>
        </div>
      </div>
      <div class="ctrl">
        <button class="nav" id="prev" title="Zurück (←)" aria-label="Zurück">←</button>
        <div class="judge">
          <button class="btn bad" id="bad">✗ Noch nicht<span class="fa">هنوز نه</span></button>
          <button class="btn good" id="good">✓ Gewusst<span class="fa">بلد بودم</span></button>
        </div>
        <button class="nav" id="next" title="Weiter (→)" aria-label="Weiter">→</button>
      </div>
      <div class="subctrl">
        ${state.review ? "" : `<button class="link" id="shuf">${shuffleOn ? "Reihenfolge: gemischt ✓" : "Karten mischen"}</button>`}
        <button class="link" id="reset">Neu starten</button>
      </div>`;
    const card = $("#card");
    card.onclick = e => { if (e.target.closest(".tool,.say,.tok")) return; flip(); };
    bindCommon(app);
    $("#prev").onclick = () => go(-1);
    $("#next").onclick = () => go(1);
    $("#bad").onclick = () => judge(false);
    $("#good").onclick = () => judge(true);
    const sh = $("#shuf"); if (sh) sh.onclick = () => { shuffleOn = !shuffleOn; restart({ fresh: true }); };
    $("#reset").onclick = () => restart(state.review ? { deck: mistakeCards() } : { fresh: true });
    addSwipe(card);
    prefetchHuman(d.slice(state.i, state.i + 3).map(x => sayWord(x.w)));
    if (store.auto && !faFront && !state.flipped) speak(sayWord(c.w));
  }
  function flip() {
    state.flipped = !state.flipped; const el = $("#card"); if (el) el.classList.toggle("flipped", state.flipped);
    const c = state.deck[state.i];
    if (store.auto && state.flipped && store.dir === "fa" && c) speak(sayWord(c.w));
  }
  function go(step) {
    const n = state.i + step;
    if (n < 0) return;
    state.i = Math.min(n, state.deck.length); state.flipped = false; render();
  }
  function judge(ok) {
    const c = state.deck[state.i]; if (!c) return;
    if (ok) { wordRight(c); state.round.good++; }
    else { wordWrong(c); state.round.bad++; state.round.missed.push(c); }
    const el = $("#card");
    if (el) el.classList.add(ok ? "swipe-right" : "swipe-left");
    setTimeout(() => { state.i++; state.flipped = false; render(); }, 160);
  }
  function renderCardsDone() {
    const r = state.round, total = r.good + r.bad;
    app.innerHTML = `
      <div class="panel done">
        <div class="lab">Runde beendet · <span class="fa">پایان دور</span></div>
        <div class="score">${r.good} / ${total || state.deck.length}</div>
        <div>gewusst${r.bad ? ` · <b>${r.bad}</b> noch zu lernen` : " – alles gewusst! 🎉"}</div>
        ${r.missed.length ? missedList(r.missed) : ""}
        <div class="actions">
          ${r.missed.length ? `<button class="btn primary" id="again">✗-Karten wiederholen (${r.missed.length})</button>` : ""}
          <button class="btn" id="restart">Alle Karten neu</button>
          <button class="btn" data-goto="mistakes">Zur Fehlerliste</button>
        </div>
      </div>`;
    const again = $("#again");
    if (again) again.onclick = () => { state.deck = shuffle(r.missed); state.i = 0; state.flipped = false; state.round = { good: 0, bad: 0, missed: [] }; render(); };
    $("#restart").onclick = () => restart(state.review ? { deck: mistakeCards() } : { fresh: true });
    bindCommon(app);
  }
  function missedList(cards) {
    return `<div class="missed"><div class="lab">Diese Wörter hast du nicht gewusst · <span class="fa">این کلمه‌ها را بلد نبودی</span></div>
      ${cards.map(c => `<div class="mrow"><span><b>${esc(c.w)}</b> ${sayBtn(sayWord(c.w))}</span><span class="fa">${esc(c.fa)}</span></div>`).join("")}</div>`;
  }
  function addSwipe(el) {
    let x0 = null, y0 = null;
    el.addEventListener("touchstart", e => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
    el.addEventListener("touchend", e => {
      if (x0 === null) return;
      const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
      x0 = null;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) { e.preventDefault(); judge(dx > 0); }
    });
  }

  // ---------- learn (multiple choice) ----------
  function renderLearn() {
    const d = state.deck;
    if (!d.length) { app.innerHTML = emptyMsg(); return; }
    if (!state.learn) state.learn = { queue: shuffle(d), total: d.length, n: 0, right: 0, wrongSet: new Set(), wrongCards: [], answered: false };
    const L = state.learn;
    if (!L.queue.length) return renderScore(L.right, L.total, L.wrongCards);
    const c = L.queue[0];
    const faFront = store.dir === "fa";
    if (!L.opts || L.opts.card !== c) {
      const key = x => faFront ? x.w : x.fa;
      const others = shuffle(lesson().cards.filter(x => x.id !== c.id && key(x) !== key(c))).slice(0, 3);
      L.opts = { card: c, list: shuffle([c, ...others]) };
    }
    const prompt = faFront ? `<div class="big fa">${esc(c.fa)}</div>` : `<div class="big">${esc(c.w)}</div>`;
    const optHtml = L.opts.list.map((o, k) =>
      `<button class="choice ${faFront ? "" : "fa"}" data-id="${o.id}"><span class="k">${k + 1}</span>${esc(faFront ? o.w : o.fa)}</button>`).join("");
    app.innerHTML = `
      ${reviewBanner()}
      ${progressBar(L.n, L.total, `<span class="tally"><span class="g">✓ ${L.right}</span></span>`)}
      <div class="panel">
        <div class="q"><div class="lab">${faFront ? "Welches deutsche Wort passt? · <span class='fa'>کدام کلمه‌ی آلمانی؟</span>" : "Was bedeutet das? · <span class='fa'>معنی‌اش چیست؟</span>"}</div>
          ${prompt}
          ${!faFront ? sayBtn(sayWord(c.w)) : ""}
        </div>
        <div class="choices">${optHtml}</div>
        <div class="feedback" id="fb"></div>
      </div>`;
    bindCommon(app);
    app.querySelectorAll(".choice").forEach(b => b.onclick = () => answerLearn(b.dataset.id));
    if (store.auto && !faFront) speak(sayWord(c.w));
  }
  function answerLearn(id) {
    const L = state.learn; if (L.answered) return;
    L.answered = true;
    const c = L.queue[0]; const ok = id === c.id;
    app.querySelectorAll(".choice").forEach(b => {
      b.disabled = true;
      if (b.dataset.id === c.id) b.classList.add("right");
      else if (b.dataset.id === id) b.classList.add("wrong");
    });
    const fb = $("#fb");
    if (ok) {
      const first = !L.wrongSet.has(c.id);
      if (first) { L.right++; L.n++; }
      wordRight(c, first);
      fb.innerHTML = `<span class="ok">Richtig! · <span class="fa">درست است!</span></span> <b>${esc(c.w)}</b> ${sayBtn(sayWord(c.w))}`;
      bindCommon(fb);
      if (store.auto) speak(sayWord(c.w));
      setTimeout(() => nextLearn(false), 750);
    } else {
      if (!L.wrongSet.has(c.id)) { L.wrongSet.add(c.id); L.wrongCards.push(c); L.n++; }
      wordWrong(c);
      fb.innerHTML = `<span class="no">Leider falsch. · <span class="fa">اشتباه بود.</span></span><div class="reveal" style="text-align:left">
        <b>${esc(c.w)}</b> ${sayBtn(sayWord(c.w))} — <span class="fa">${esc(c.fa)}</span>${backDetails(c)}</div>
        <div style="margin-top:12px"><button class="btn primary" id="cont">Weiter (Enter)</button></div>`;
      bindCommon(fb);
      $("#cont").onclick = () => nextLearn(true);
      $("#cont").focus();
    }
  }
  function nextLearn(requeue) {
    const L = state.learn; if (!L) return;
    const c = L.queue.shift();
    // a wrong answer comes back a few cards later, until it is answered correctly (like Quizlet "Learn")
    if (requeue) L.queue.splice(Math.min(L.queue.length, 3 + Math.floor(Math.random() * 3)), 0, c);
    L.answered = false; L.opts = null; render();
  }

  // ---------- write ----------
  const norm = s => s.toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .replace(/^(der|die|das|sich)\s+/, "").replace(/[^a-z\s-]/g, "").replace(/\s+/g, " ").trim();
  function accepted(c) {
    const parts = c.w.replace(/\([^)]*\)/g, "").split(/\s*[\/≠]\s*/);
    const out = new Set();
    parts.forEach(p => {
      const t = p.replace(/,.*$/, "").replace(/\s*\+\s*[ADG]\b.*$/, "").trim();
      if (t) { out.add(norm(t)); out.add(norm(t.replace(/^sich\s+/, ""))); }
    });
    return [...out].filter(Boolean);
  }
  function lev(a, b) {
    const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }
  function renderWrite() {
    const d = state.deck;
    if (!d.length) { app.innerHTML = emptyMsg(); return; }
    if (!state.write) state.write = { queue: shuffle(d), n: 0, right: 0, done: false, wrongCards: [] };
    const W = state.write;
    if (!W.queue.length) return renderScore(W.right, W.n, W.wrongCards);
    const c = W.queue[0];
    app.innerHTML = `
      ${reviewBanner()}
      ${progressBar(W.n, W.n + W.queue.length, `<span class="tally"><span class="g">✓ ${W.right}</span></span>`)}
      <div class="panel">
        <div class="q"><div class="lab">Schreib das deutsche Wort · <span class="fa">کلمه‌ی آلمانی را بنویس</span></div>
          <div class="big fa">${esc(c.fa)}</div>
          <div class="syn" style="margin-top:6px">≈ ${esc(c.syn)}</div>
        </div>
        <form class="answer-box" id="wf" autocomplete="off">
          <input id="ans" lang="de" spellcheck="false" autocapitalize="off" placeholder="z. B. der Stoff" aria-label="Antwort">
          <button class="btn primary" type="submit">Prüfen</button>
        </form>
        <div class="subctrl"><button class="link" id="dunno">Weiß ich nicht · <span class="fa">نمی‌دانم</span></button></div>
        <div class="feedback" id="fb"></div>
      </div>`;
    bindCommon(app);
    const inp = $("#ans"); inp.focus();
    $("#wf").onsubmit = e => { e.preventDefault(); W.done ? nextWrite() : checkWrite(inp.value); };
    $("#dunno").onclick = () => checkWrite("");
  }
  function checkWrite(val) {
    const W = state.write; if (W.done) return;
    W.done = true;
    const c = W.queue[0]; const inp = $("#ans");
    const v = norm(val); const acc = accepted(c);
    const ok = !!v && acc.includes(v);
    const close = !ok && v && acc.some(a => lev(a, v) <= (a.length > 6 ? 2 : 1));
    inp.classList.add(ok ? "right" : "wrong"); inp.readOnly = true;
    const fb = $("#fb");
    const reveal = `<div class="reveal" style="text-align:left"><b>${esc(c.w)}</b> ${sayBtn(sayWord(c.w))} — <span class="fa">${esc(c.fa)}</span>${backDetails(c)}</div>`;
    if (store.auto) speak(sayWord(c.w));
    if (ok) {
      W.right++; wordRight(c);
      fb.innerHTML = `<span class="ok">Richtig! · <span class="fa">درست است!</span></span>${reveal}<div style="margin-top:12px"><button class="btn primary" id="cont">Weiter (Enter)</button></div>`;
    } else {
      wordWrong(c); W.wrongCards.push(c);
      fb.innerHTML = `<span class="no">${close ? "Fast! Kleiner Tippfehler." : val ? "Leider falsch." : "Die Lösung:"}</span>${reveal}
        <div style="margin-top:12px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
          ${val ? `<button class="btn" id="override">Ich hatte recht</button>` : ""}
          <button class="btn primary" id="cont">Weiter (Enter)</button></div>`;
      const o = $("#override");
      if (o) o.onclick = () => { undoMistake("w", c.id); W.wrongCards.pop(); W.right++; wordRight(c); nextWrite(); };
    }
    bindCommon(fb);
    $("#cont").onclick = nextWrite;
    $("#cont").focus();
  }
  function nextWrite() { const W = state.write; W.queue.shift(); W.n++; W.done = false; render(); }

  function renderScore(right, n, wrongCards = []) {
    const pct = n ? Math.round(100 * right / n) : 0;
    app.innerHTML = `
      <div class="panel done">
        <div class="lab">Ergebnis · <span class="fa">نتیجه</span></div>
        <div class="score">${pct}%</div>
        <div>${right} von ${n} beim ersten Versuch richtig</div>
        ${wrongCards.length ? missedList(wrongCards) : ""}
        <div class="actions">
          ${wrongCards.length && !state.review ? `<button class="btn primary" id="wrongAgain">Falsche noch einmal (${wrongCards.length})</button>` : ""}
          <button class="btn" id="again">Noch einmal</button>
          <button class="btn" data-goto="mistakes">Zur Fehlerliste</button>
        </div>
      </div>`;
    const wa = $("#wrongAgain"); if (wa) wa.onclick = () => setMode(state.mode, { deck: wrongCards });
    $("#again").onclick = () => restart(state.review ? { deck: mistakeCards() } : { fresh: true });
    bindCommon(app);
  }

  // ---------- grammar ----------
  function renderGrammar() {
    const L = lesson();
    const topics = L.grammar || [];
    if (!topics.length) {
      app.innerHTML = L.id >= 100
        ? `<div class="panel empty">${SITE.noGrammarExtra}</div>`
        : `<div class="panel empty">Für diese Lektion gibt es noch keine Grammatik.</div>`;
      return;
    }
    const tabs = `<div class="gtabs">
      <button class="chip ${state.gview === "explain" ? "on" : ""}" data-gv="explain">Erklärung · <span class="fa">توضیح</span></button>
      <button class="chip ${state.gview === "quiz" ? "on" : ""}" data-gv="quiz">Übungen · <span class="fa">تمرین</span> (${(L.quiz || []).length})</button>
    </div>`;
    if (state.gview === "explain") {
      app.innerHTML = tabs + topics.map((t, k) => `
        <article class="panel gtopic">
          <div class="gtitle"><h2>${k + 1}. ${esc(t.title)}</h2><span class="fa">${esc(t.title_fa)}</span></div>
          <p class="goal">${esc(t.goal_de)}</p><p class="goal fa">${esc(t.goal_fa)}</p>
          ${t.rules.map(r => `
            <section class="rule">
              <h3>${esc(r.head)}</h3>
              <p>${esc(r.de)}</p>
              <p class="fa rfa">${esc(r.fa)}</p>
              ${r.ex.map(([de, fa]) => `<div class="gex"><div class="ex">${sent(de)} ${sayBtn(de.replace(/…/g, " ").replace(/→/g, ". "))}</div><div class="exfa fa">${esc(fa)}</div></div>`).join("")}
            </section>`).join("")}
          ${t.table ? `<div class="lab" style="margin-top:14px">Überblick · <span class="fa">جمع‌بندی</span></div>
            <div class="tbl-wrap"><table class="gtable">${t.table.map(r => `<tr><td><b>${esc(r[0])}</b></td><td>${esc(r[1])}</td><td><i>${esc(r[2])}</i> ${sayBtn(r[2].replace(/…/g, " ").replace(/→/g, ". "))}</td><td class="fa">${esc(r[3])}</td></tr>`).join("")}</table></div>` : ""}
          ${(t.alltag || []).length ? `<div class="alltag">
            <div class="al-head"><div class="lab">Im Alltag · 5 nützliche Sätze <span class="fa">۵ جمله‌ی کاربردی روزانه با همین گرامر</span></div>
              <button class="btn small" data-alplay="${t.id}">▶ Alle anhören</button></div>
            <ol class="al-list">${t.alltag.map(x => `<li><div class="d-de">${sent(x.de)} ${sayBtn(x.de)}</div><div class="fa d-fa">${esc(x.fa)}</div>${x.note ? `<div class="fa d-note">💡 ${esc(x.note)}</div>` : ""}</li>`).join("")}</ol>
          </div>` : ""}
          <div class="actions-left"><button class="btn primary" data-startq="${t.id}">Übungen zu „${esc(t.title)}“</button></div>
        </article>`).join("") +
        `<div class="actions" style="justify-content:center;display:flex;margin-top:12px"><button class="btn primary" data-startq="">Alle Übungen starten · <span class="fa">شروع همه‌ی تمرین‌ها</span></button></div>`;
    } else {
      app.innerHTML = tabs + `<div id="gq"></div>`;
      renderQuiz();
    }
    app.querySelectorAll("[data-gv]").forEach(b => b.onclick = () => { state.gview = b.dataset.gv; if (state.gview === "quiz") state.gquiz = null; renderGrammar(); });
    app.querySelectorAll("[data-startq]").forEach(b => b.onclick = () => startQuiz(b.dataset.startq));
    app.querySelectorAll("[data-alplay]").forEach(b => b.onclick = async () => {
      const t = topics.find(x => x.id === b.dataset.alplay); if (!t) return;
      stopPlay(); const tok = state.play.token;
      for (const x of t.alltag) { if (tok !== state.play.token || state.mode !== "grammar") return; await utter(x.de); await wait(600 / store.rate); }
    });
    bindCommon(app);
  }
  function startQuiz(topic, onlyQs) {
    const L = lesson();
    state.gtopic = topic || "";
    const qs = onlyQs || (L.quiz || []).filter(q => !topic || q.t === topic);
    state.gquiz = { queue: shuffle(qs), total: qs.length, n: 0, right: 0, wrong: [], done: false, review: !!onlyQs };
    state.gview = "quiz";
    if (state.mode !== "grammar") { setMode("grammar", { keepGrammar: true }); return; }
    renderGrammar();
  }
  function renderQuiz() {
    const box = $("#gq");
    if (!state.gquiz) startQuizInline();
    const G = state.gquiz;
    if (!G.queue.length) return renderQuizDone(box);
    const q = G.queue[0];
    const topic = (lesson().grammar || []).find(t => t.id === q.t);
    if (q.type === "mc" && !G.order) G.order = shuffle(q.opts.map((_, k) => k));   // random option order per question
    const body = q.type === "mc"
      ? `<div class="choices gchoices">${G.order.map((k, pos) => `<button class="choice" data-k="${k}"><span class="k">${pos + 1}</span>${esc(q.opts[k])}</button>`).join("")}</div>`
      : `<form class="answer-box" id="gf" autocomplete="off"><input id="gans" lang="de" spellcheck="false" autocapitalize="off" placeholder="Antwort …" aria-label="Antwort"><button class="btn primary" type="submit">Prüfen</button></form>`;
    box.innerHTML = `
      ${G.review ? `<div class="banner"><b>Grammatikfehler wiederholen</b> · <span class="fa">مرور سؤال‌هایی که اشتباه جواب دادی</span></div>` : ""}
      ${progressBar(G.n, G.total, `<span class="tally"><span class="g">✓ ${G.right}</span></span>`)}
      <div class="panel">
        <div class="lab">${esc(topic ? topic.title : "")} · <span class="fa">${esc(topic ? topic.title_fa : "")}</span></div>
        <div class="gq">${esc(q.q).replace("___", '<span class="blank">___</span>')}</div>
        ${body}
        <div class="feedback" id="gfb"></div>
      </div>`;
    if (q.type === "mc") box.querySelectorAll(".choice").forEach(b => b.onclick = () => answerQuiz(+b.dataset.k));
    else { const i = $("#gans"); i.focus(); $("#gf").onsubmit = e => { e.preventDefault(); G.done ? nextQuiz() : answerQuiz(i.value); }; }
  }
  function startQuizInline() {
    const L = lesson(); const qs = (L.quiz || []).filter(q => !state.gtopic || q.t === state.gtopic);
    state.gquiz = { queue: shuffle(qs), total: qs.length, n: 0, right: 0, wrong: [], done: false, review: false };
  }
  const gnorm = s => s.toLowerCase().replace(/[.,!?;:„“"']/g, "").replace(/\s+/g, " ").trim();
  function answerQuiz(ans) {
    const G = state.gquiz; if (G.done) return;
    G.done = true;
    const q = G.queue[0];
    let ok;
    if (q.type === "mc") {
      ok = ans === q.a;
      $("#gq").querySelectorAll(".choice").forEach(b => {
        b.disabled = true; const k = +b.dataset.k;
        if (k === q.a) b.classList.add("right"); else if (k === ans) b.classList.add("wrong");
      });
    } else {
      ok = q.a.map(gnorm).includes(gnorm(ans));
      const i = $("#gans"); i.readOnly = true; i.classList.add(ok ? "right" : "wrong");
    }
    G.n++;
    if (ok) { G.right++; if (G.review) clearMistake("g", q.id); }
    else { G.wrong.push(q); addMistake("g", q.id); }
    const solution = q.type === "mc" ? q.opts[q.a] : q.a.join(" / ");
    $("#gfb").innerHTML = `
      <span class="${ok ? "ok" : "no"}">${ok ? "Richtig! · <span class='fa'>درست است!</span>" : "Leider falsch. · <span class='fa'>اشتباه بود.</span>"}</span>
      ${ok ? "" : `<div class="sol">Lösung: <b>${esc(solution)}</b></div>`}
      ${fullSentence(q) ? `<div class="sol full"><i>${esc(fullSentence(q))}</i> ${sayBtn(fullSentence(q), "say", "Satz anhören")}</div>` : ""}
      <div class="explain"><div>${esc(q.de)}</div><div class="fa">${esc(q.fa)}</div></div>
      <div style="margin-top:12px"><button class="btn primary" id="gcont">Weiter (Enter)</button></div>`;
    $("#gcont").onclick = nextQuiz;
    $("#gcont").focus();
    updateStats();
  }
  // The complete, correct sentence of a grammar question (for reading aloud).
  function fullSentence(q) {
    const ans = q.type === "mc" ? q.opts[q.a] : q.a[0];
    let t = q.q;
    if (/→/.test(t)) t = t.split("→").pop();                      // transformation tasks: keep the target sentence
    t = noParens(t).trim();                                       // drop hints like "(lernen)"
    if (!/_{3}/.test(t)) {
      // e.g. "Welcher Satz ist richtig?" – the correct option itself is the sentence
      return q.type === "mc" && /\s/.test(ans) && !/[=+]/.test(q.q) ? ans.replace(/^…\s*/, "") : "";
    }
    if (/[=+]/.test(t)) return ans;
    const blanks = t.match(/_{3,}/g).length, parts = String(ans).split(/\s+/);
    if (blanks > 1 && parts.length === blanks) { let k = 0; t = t.replace(/_{3,}/g, () => parts[k++]); }
    else { let first = true; t = t.replace(/_{3,}/g, () => (first ? (first = false, ans) : "")); }
    t = t.replace(/^„|“$/g, "").replace(/…/g, " ").replace(/\s+([,.!?])/g, "$1").replace(/\s+/g, " ").trim();
    return t;
  }
  function nextQuiz() { const G = state.gquiz; G.queue.shift(); G.done = false; G.order = null; renderQuiz(); }
  function renderQuizDone(box) {
    const G = state.gquiz;
    const pct = G.total ? Math.round(100 * G.right / G.total) : 0;
    box.innerHTML = `
      <div class="panel done">
        <div class="lab">Grammatik-Ergebnis · <span class="fa">نتیجه‌ی گرامر</span></div>
        <div class="score">${pct}%</div>
        <div>${G.right} von ${G.total} richtig</div>
        ${G.wrong.length ? `<div class="missed"><div class="lab">Falsch beantwortet · <span class="fa">سؤال‌هایی که اشتباه جواب دادی</span></div>
          ${G.wrong.map(q => `<div class="mrow"><span>${esc(q.q)} ${sayBtn(fullSentence(q))}</span><b>${esc(q.type === "mc" ? q.opts[q.a] : q.a.join(" / "))}</b></div>`).join("")}</div>` : ""}
        <div class="actions">
          ${G.wrong.length ? `<button class="btn primary" id="gwrong">Falsche wiederholen (${G.wrong.length})</button>` : ""}
          <button class="btn" id="gagain">Alle noch einmal</button>
          <button class="btn" id="gexp">Zur Erklärung</button>
        </div>
      </div>`;
    const w = $("#gwrong"); if (w) w.onclick = () => startQuiz(state.gtopic, G.wrong.slice());
    $("#gagain").onclick = () => startQuiz(state.gtopic);
    $("#gexp").onclick = () => { state.gview = "explain"; renderGrammar(); };
  }

  // ---------- mistakes ----------
  function renderMistakes() {
    const cards = mistakeCards(), qs = mistakeQs();
    const m = mbox();
    const sorted = cards.slice().sort((a, b) => (m.w[b.id] || 0) - (m.w[a.id] || 0));
    app.innerHTML = `
      <div class="panel">
        <h2 class="mtitle">Meine Fehler · ${esc(lesson().title)} <span class="fa">اشتباه‌های من</span></h2>
        <p class="muted">Alles, was du in Karteikarten, Lernen, Schreiben und Grammatik falsch beantwortet hast. Im Fehler-Training wird jedes richtig beantwortete Wort von der Liste gestrichen.</p>
        <p class="muted fa" style="text-align:right">هر چیزی که در کارت‌ها، چندگزینه‌ای، نوشتن یا گرامر اشتباه جواب داده‌ای این‌جا می‌آید. در مرور اشتباه‌ها، هر مورد را که درست جواب بدهی از فهرست حذف می‌شود.</p>
      </div>
      <section class="panel" style="margin-top:12px">
        <div class="mhead"><h3>Wörter (${cards.length})</h3>
          ${cards.length ? `<div class="mbtns">
            <button class="btn primary" data-review="learn">Wiederholen: Lernen</button>
            <button class="btn" data-review="cards">Karteikarten</button>
            <button class="btn" data-review="write">Schreiben</button></div>` : ""}
        </div>
        ${cards.length ? `<div class="mlist">${sorted.map(c => `
          <div class="mrow"><span><b>${esc(c.w)}</b> ${sayBtn(sayWord(c.w))} <span class="cnt">×${m.w[c.id]}</span></span><span class="fa">${esc(c.fa)}</span>
          <button class="link" data-del-w="${c.id}" title="Entfernen">✕</button></div>`).join("")}</div>`
          : `<div class="empty">Keine offenen Wortfehler. 🎉 <span class="fa">هیچ اشتباهی در لغت‌ها نداری.</span></div>`}
      </section>
      <section class="panel" style="margin-top:12px">
        <div class="mhead"><h3>Grammatik (${qs.length})</h3>
          ${qs.length ? `<div class="mbtns"><button class="btn primary" id="greview">Grammatikfehler wiederholen</button></div>` : ""}
        </div>
        ${qs.length ? `<div class="mlist">${qs.map(q => `
          <div class="mrow"><span>${esc(q.q)} ${sayBtn(fullSentence(q))} <span class="cnt">×${m.g[q.id]}</span></span><b>${esc(q.type === "mc" ? q.opts[q.a] : q.a.join(" / "))}</b>
          <button class="link" data-del-g="${q.id}" title="Entfernen">✕</button></div>`).join("")}</div>`
          : `<div class="empty">Keine offenen Grammatikfehler. <span class="fa">اشتباه گرامری نداری.</span></div>`}
      </section>
      ${cards.length || qs.length ? `<div class="subctrl"><button class="link" id="clearAll">Liste leeren</button></div>` : ""}`;
    app.querySelectorAll("[data-review]").forEach(b => b.onclick = () => setMode(b.dataset.review, { deck: mistakeCards() }));
    const gr = $("#greview"); if (gr) gr.onclick = () => startQuiz("", mistakeQs());
    app.querySelectorAll("[data-del-w]").forEach(b => b.onclick = () => { clearMistake("w", b.dataset.delW); render(); });
    app.querySelectorAll("[data-del-g]").forEach(b => b.onclick = () => { clearMistake("g", b.dataset.delG); render(); });
    const ca = $("#clearAll");
    if (ca) ca.onclick = () => { if (confirm("Alle Fehler dieser Lektion löschen?")) { store.mistakes[String(lesson().id)] = { w: {}, g: {} }; persist(); render(); } };
  }

  // ---------- list ----------
  function renderList() {
    const items = pool();
    app.innerHTML = `<input class="search" id="q" placeholder="Suchen … / جستجو" aria-label="Suchen">
      <div class="list" id="lst"></div>`;
    const draw = q => {
      q = (q || "").toLowerCase();
      const L = lesson();
      let html = "", lastSec = null, count = 0;
      items.forEach(c => {
        const hay = (c.w + " " + c.fa + " " + c.syn + " " + c.de + " " + c.fas).toLowerCase();
        if (q && !hay.includes(q)) return;
        if (c.s !== lastSec) { lastSec = c.s; const s = L.sections.find(x => x.id === c.s); html += `<div class="sec-title">${c.s} · ${esc(s ? s.title : "")}</div>`; }
        count++;
        html += `<div class="item">
          <button class="tool star ${store.starred[c.id] ? "on" : ""}" data-star="${c.id}" title="Markieren">★</button>
          <div><div class="w">${esc(c.w)}${store.known[c.id] ? '<span class="known-dot" title="gelernt"></span>' : ""}
            ${hasTTS ? `<button class="say" data-say="${esc(cleanWord(c.w))}">🔊</button>` : ""}</div>
            <div class="m fa" style="text-align:left">${esc(c.fa)}</div><div class="s">≈ ${esc(c.syn)}</div>${verbFormsHtml(c, true)}</div>
          <div class="col2"><div class="e">${sent(c.de)} ${sayBtn(c.de)}</div><div class="ef fa">${esc(c.fas)}</div>${collHtml(c, true)}</div>
        </div>`;
      });
      $("#lst").innerHTML = count ? html : `<div class="empty">Nichts gefunden.</div>`;
      bindCommon($("#lst"));
    };
    $("#q").oninput = e => draw(e.target.value);
    draw("");
  }


  // =====================================================================
  //  Common expressions (collocations) and clickable sentence words
  // =====================================================================
  function collHtml(c, compact) {
    if (!c.c || !c.c.length) return "";
    return `<div class="row coll${compact ? " compact" : ""}"><div class="lab">Wendungen · <span class="fa">اصطلاحات پرکاربرد</span></div>
      <ul class="colls">${c.c.map(([de, fa]) => `<li><span class="cde">${sent(de)}</span> ${sayBtn(sayText(de))}<span class="cfa fa">${esc(fa)}</span></li>`).join("")}</ul></div>`;
  }
  const TOKRE = /([A-Za-zÄÖÜäöüßéèêàâçñışğ]+(?:-[A-Za-zÄÖÜäöüßéèêàâçñışğ]+)*)/;
  function sent(text) {
    return String(text).split(TOKRE).map((p, i) => (i % 2 ? `<span class="tok">${esc(p)}</span>` : esc(p))).join("");
  }
  const GL = window.GLOSSAR || {};
  let cardIndex = null;
  const baseOf = w => sayWord(w).split(",")[0].replace(/^(der|die|das|sich)\s+/i, "").trim().toLowerCase();
  function getCardIndex() {
    if (cardIndex) return cardIndex;
    cardIndex = new Map();
    for (const L of LESSONS) for (const c of L.cards) { const k = baseOf(c.w); if (k && !cardIndex.has(k)) cardIndex.set(k, c); }
    return cardIndex;
  }
  function lookup(tok) {
    const cap = tok[0].toUpperCase() + tok.slice(1);
    const g = GL[tok] || GL[tok.toLowerCase()] || GL[cap];
    const lemma = g ? g[0] : tok;
    const idx = getCardIndex();
    const card = idx.get(lemma.toLowerCase()) || idx.get(tok.toLowerCase());
    return { lemma, fa: g ? g[1] : "", card };
  }
  let pop = null;
  function showGloss(el) {
    const tok = el.textContent, r = lookup(tok);
    if (!pop) { pop = document.createElement("div"); pop.className = "gloss-pop"; pop.setAttribute("role", "dialog"); document.body.appendChild(pop); }
    const lemmaLine = r.lemma && r.lemma.toLowerCase() !== tok.toLowerCase() ? ` <span class="gl-lemma">→ ${esc(r.lemma)}</span>` : "";
    pop.innerHTML = `<div class="gl-head"><b>${esc(tok)}</b>${lemmaLine} ${sayBtn(r.lemma || tok)}<button class="gl-x" aria-label="Schließen">✕</button></div>
      ${r.fa ? `<div class="fa gl-fa">${esc(r.fa)}</div>` : ""}
      ${r.card ? `<div class="gl-card"><span>${esc(r.card.w)}</span><span class="fa">${esc(r.card.fa)}</span></div>` : ""}
      ${!r.fa && !r.card ? `<div class="gl-none">Keine Übersetzung gefunden · <span class="fa">معنی پیدا نشد</span></div>` : ""}`;
    bindCommon(pop);
    pop.querySelector(".gl-x").onclick = hideGloss;
    document.querySelectorAll(".tok.on").forEach(x => x.classList.remove("on")); el.classList.add("on");
    pop.style.display = "block";
    const b = el.getBoundingClientRect(), pw = Math.min(300, innerWidth - 24);
    pop.style.width = pw + "px";
    let left = b.left + scrollX + b.width / 2 - pw / 2;
    left = Math.max(12 + scrollX, Math.min(left, scrollX + innerWidth - pw - 12));
    pop.style.left = left + "px";
    const h = pop.offsetHeight;
    pop.style.top = (b.bottom + 8 + h > innerHeight ? b.top + scrollY - h - 8 : b.bottom + scrollY + 8) + "px";
  }
  function hideGloss() { if (pop) pop.style.display = "none"; document.querySelectorAll(".tok.on").forEach(x => x.classList.remove("on")); }
  document.addEventListener("click", e => {
    const t = e.target.closest(".tok");
    if (t) { e.stopPropagation(); showGloss(t); return; }
    if (pop && !e.target.closest(".gloss-pop")) hideGloss();
  }, true);

  // =====================================================================
  //  Settings: voice, speed, auto-play
  // =====================================================================
  var settingsOpen = false;
  function initSettings() {
    const btn = document.createElement("button");
    btn.id = "setBtn"; btn.className = "icon-btn"; btn.title = "Stimme & Tempo"; btn.setAttribute("aria-label", "Stimme und Tempo");
    btn.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/></svg>`;
    $("#themeBtn").before(btn);
    const sh = document.createElement("div"); sh.id = "settings"; sh.className = "sheet"; sh.hidden = true;
    document.body.appendChild(sh);
    btn.onclick = () => { settingsOpen = !settingsOpen; sh.hidden = !settingsOpen; if (settingsOpen) renderSettings(); };
  }
  const RATES = [0.75, 1, 1.25, 1.5, 2];
  function refreshSettings(progressOnly) {
    if (typeof settingsOpen === "undefined" || !settingsOpen) return;
    const pr = document.getElementById("nProg");
    if (progressOnly && pr) { pr.value = neuralProgress; const t = document.getElementById("nPct"); if (t) t.textContent = Math.round(neuralProgress * 100) + " %"; return; }
    renderSettings();
  }
  function engineBlock() {
    const studio = useStudio();
    return `<div class="lab">Stimme · <span class="fa">صدا</span></div>
      <div class="chips">
        <button class="chip ${studio ? "on" : ""}" data-engine="studio">★ Natürliche Stimme · <span class="fa">صدای طبیعی</span></button>
        <button class="chip ${!studio ? "on" : ""}" data-engine="system">Gerätestimme · <span class="fa">صدای دستگاه</span></button>
      </div>
      <p class="muted small">„Natürliche Stimme“: alle Wörter, Sätze und Wendungen sind mit <b>einer</b> ruhigen, natürlichen Männerstimme aufgenommen (Persisch mit einer persischen Stimme). Nur wenn eine Aufnahme fehlt, liest die Gerätestimme.
        <span class="fa">«صدای طبیعی»: همه‌ی کلمه‌ها، جمله‌ها و اصطلاح‌ها با <b>یک</b> صدای ثابت و طبیعی ضبط شده‌اند (معنی فارسی با صدای فارسی). فقط اگر فایلی نباشد، صدای دستگاه می‌خواند.</span></p>`;
  }
  function renderSettings() {
    const sh = $("#settings"); if (!sh) return;
    const opts = deVoices.map(v => `<option value="${esc(v.name)}" ${deVoice && v.name === deVoice.name ? "selected" : ""}>${esc(v.name)}${voiceScore(v) >= 6 ? " ★" : ""}</option>`).join("");
    sh.innerHTML = `
      <div class="sheet-head"><b>Stimme & Tempo</b> <span class="fa">صدا و سرعت</span><button class="gl-x" id="setClose" aria-label="Schließen">✕</button></div>
      ${!hasTTS ? `<p class="muted">Dein Browser unterstützt keine Sprachausgabe.</p>` : `
      ${engineBlock()}
      <label class="toggle" style="margin-top:10px"><input type="checkbox" id="humanSay" ${store.human === true ? "checked" : ""}><span>🎙️ Echte Aufnahmen für einzelne Wörter · <span class="fa">صدای واقعی انسان برای کلمه‌ها</span></span></label>
      <p class="muted small">Aufnahmen von Muttersprachlern aus Wiktionary / Wikimedia Commons (freie Lizenz). Verschiedene Sprecher, Nomen ohne Artikel – standardmäßig aus.
        <span class="fa">تلفظ کلمه‌ها با صدای آلمانی‌زبان‌های واقعی (از ویکی‌واژه). هر کلمه را یک نفر خوانده و اسم‌ها بدون آرتیکل‌اند؛ به‌طور پیش‌فرض خاموش است.</span></p>
      <label class="lab" for="voiceSel" style="margin-top:14px">Gerätestimme (Ersatz) · <span class="fa">صدای دستگاه (جایگزین)</span></label>
      <div class="row-flex"><select id="voiceSel">${opts || `<option>Keine deutsche Stimme gefunden</option>`}</select>
        <button class="btn" id="voiceTest">▶ Testen</button></div>
      <p class="muted small">★ = natürliche Stimme. Am natürlichsten klingen: <b>Microsoft Edge</b> („… Online (Natural)“), <b>Chrome</b> („Google Deutsch“), <b>iPhone/Mac</b> (Stimmen mit „Premium/Verbessert“ in den Einstellungen laden).
        <span class="fa">بهترین و روان‌ترین صداها: مرورگر Edge (صداهای Natural)، Chrome (Google Deutsch)، و در آیفون/مک صداهای «Premium/پیشرفته» را از تنظیمات دانلود کنید.</span></p>
      <div class="lab">Tempo · <span class="fa">سرعت</span></div>
      <div class="chips">${RATES.map(r => `<button class="chip ${store.rate === r ? "on" : ""}" data-rate="${r}">${r}×</button>`).join("")}</div>
      <label class="toggle" style="margin-top:12px"><input type="checkbox" id="autoSay" ${store.auto ? "checked" : ""}><span>🔊 Wort automatisch vorlesen · <span class="fa">خواندن خودکار</span></span></label>
      <p class="muted small">Persische Stimme: ${faVoice ? esc(faVoice.name) + " ✓" : "nicht vorhanden – im Hören-Modus wird die Bedeutung nur angezeigt."}</p>`}`;
    $("#setClose").onclick = () => { settingsOpen = false; sh.hidden = true; };
    const vs = $("#voiceSel");
    if (vs) vs.onchange = () => { store.voice = vs.value; persist(); pickVoice(); stopAll(); sysUtter("Hallo! So klinge ich.", "de"); };
    const vt = $("#voiceTest"); if (vt) vt.onclick = () => { stopAll(); sysUtter("Guten Tag! Ich lese dir die Wörter und Sätze vor.", "de"); };
    sh.querySelectorAll("[data-rate]").forEach(b => b.onclick = () => { store.rate = +b.dataset.rate; persist(); renderSettings(); speak("Das ist mein Tempo."); if (state.mode === "listen") syncListenControls(); });
    const au = $("#autoSay"); if (au) au.onchange = () => { store.auto = au.checked; persist(); };
    const hs = $("#humanSay"); if (hs) hs.onchange = () => { store.human = hs.checked; persist(); if (hs.checked) speak("Gesundheit"); };
    sh.querySelectorAll("[data-engine]").forEach(b => b.onclick = async () => {
      store.engine = b.dataset.engine; persist(); renderSettings();
      speak(store.engine === "system" ? "Guten Tag! Das ist die Stimme Ihres Geräts." : "Guten Tag! Ich lese dir die Wörter und Sätze vor.");
    });
  }

  // =====================================================================
  //  Listening mode: play all words one after another (1×, 1.5×, 2× …)
  // =====================================================================
  state.play = { i: 0, playing: false, token: 0 };
  function stopPlay() {
    if (!state.play) return;
    state.play.playing = false; state.play.token++;
    stopAll(); syncPlayAll();
  }
  function togglePlay() {
    if (state.play.playing) { stopPlay(); syncListenControls(); return; }
    if (state.play.i >= state.deck.length) state.play.i = 0;
    state.play.playing = true; const tok = ++state.play.token;
    syncListenControls(); playLoop(tok);
  }
  async function playLoop(tok) {
    const alive = () => state.play.playing && tok === state.play.token && state.mode === "listen";
    const gap = ms => wait(ms / store.rate);
    while (alive() && state.play.i < state.deck.length) {
      const c = state.deck[state.play.i];
      showListenCard();
      await utter(sayWord(c.w)); if (!alive()) return;
      await gap(500);
      if (store.play.fa && (faVoice || useStudio())) { await utter(c.fa, "fa"); if (!alive()) return; await gap(400); }
      if (store.play.ex) { await utter(c.de); if (!alive()) return; await gap(600); }
      if (store.play.coll && c.c) { for (const [d] of c.c) { await utter(sayText(d)); if (!alive()) return; await gap(300); } }
      await gap(500);
      if (!alive()) return;
      state.play.i++;
    }
    if (tok === state.play.token) { state.play.playing = false; if (state.mode === "listen") { if (state.play.i >= state.deck.length) state.play.i = Math.max(0, state.deck.length - 1); syncListenControls(); } }
  }
  function renderListen() {
    const d = state.deck;
    if (!d.length) { app.innerHTML = emptyMsg(); return; }
    if (state.play.i >= d.length) state.play.i = 0;
    app.innerHTML = `
      <div class="panel listen">
        <div id="lsProg"></div>
        <div id="lsCard" class="ls-card"></div>
        <div class="ls-ctrl">
          <button class="nav" id="lsPrev" aria-label="Zurück">⏮</button>
          <button class="btn primary ls-play" id="lsPlay"></button>
          <button class="nav" id="lsNext" aria-label="Weiter">⏭</button>
        </div>
        <div class="ls-opts">
          <div class="chips" id="lsRates">${RATES.map(r => `<button class="chip" data-rate="${r}">${r}×</button>`).join("")}</div>
          <label class="toggle"><input type="checkbox" id="lsEx" ${store.play.ex ? "checked" : ""}><span>Beispielsatz · <span class="fa">جمله</span></span></label>
          <label class="toggle"><input type="checkbox" id="lsColl" ${store.play.coll ? "checked" : ""}><span>Wendungen · <span class="fa">اصطلاحات</span></span></label>
          <label class="toggle"><input type="checkbox" id="lsFa" ${store.play.fa ? "checked" : ""} ${faVoice || useStudio() ? "" : "disabled"}><span>Persisch vorlesen · <span class="fa">خواندن معنی فارسی</span></span></label>
        </div>
        <p class="muted small">Leertaste = Start/Pause · Die Liste folgt den Filtern oben (Abschnitte, markiert, ungelernt).
          <span class="fa">همه‌ی کلمه‌های این درس پشت سر هم پخش می‌شوند؛ سرعت را با دکمه‌های ×۱ تا ×۲ عوض کنید.</span></p>
      </div>`;
    $("#lsPlay").onclick = togglePlay;
    $("#lsPrev").onclick = () => { const was = state.play.playing; stopPlay(); state.play.i = Math.max(0, state.play.i - 1); showListenCard(); if (was) togglePlay(); else syncListenControls(); };
    $("#lsNext").onclick = () => { const was = state.play.playing; stopPlay(); state.play.i = Math.min(d.length - 1, state.play.i + 1); showListenCard(); if (was) togglePlay(); else syncListenControls(); };
    app.querySelectorAll("#lsRates [data-rate]").forEach(b => b.onclick = () => { store.rate = +b.dataset.rate; persist(); syncListenControls(); });
    const bindOpt = (id, key) => { $(id).onchange = e => { store.play[key] = e.target.checked; persist(); }; };
    bindOpt("#lsEx", "ex"); bindOpt("#lsColl", "coll"); bindOpt("#lsFa", "fa");
    showListenCard(); syncListenControls();
  }
  function showListenCard() {
    const box = $("#lsCard"); if (!box) return;
    const d = state.deck, c = d[state.play.i]; if (!c) return;
    prefetchHuman(d.slice(state.play.i, state.play.i + 3).map(x => sayWord(x.w)));
    savePos();
    box.innerHTML = `<div class="ls-word">${esc(c.w)} ${sayBtn(sayWord(c.w))}</div>
      <div class="fa ls-fa">${esc(c.fa)}</div>
      <div class="ex">${sent(c.de)} ${sayBtn(c.de)}</div><div class="exfa fa">${esc(c.fas)}</div>
      ${collHtml(c, true)}`;
    bindCommon(box);
    const pr = $("#lsProg"); if (pr) pr.innerHTML = progressBar(state.play.i + 1, d.length);
  }
  function syncPlayAll() {
    const pa = $("#playAll"); if (!pa) return;
    const on = state.mode === "listen" && state.play.playing;
    pa.innerHTML = on ? `⏸ Pause · <span class="fa">توقف</span>` : `▶ Alle Wörter abspielen · <span class="fa">پخش همه‌ی کلمه‌ها</span>`;
  }
  function syncListenControls() {
    syncPlayAll();
    const b = $("#lsPlay"); if (!b) return;
    b.innerHTML = state.play.playing ? "⏸ Pause" : "▶ Alle abspielen";
    app.querySelectorAll("#lsRates [data-rate]").forEach(x => x.classList.toggle("on", +x.dataset.rate === store.rate));
  }

  // =====================================================================
  //  Article search (der / die / das) and article quiz
  // =====================================================================
  function umlaut(n) {
    return n.replace(/(au|a|o|u)([^aeiouäöü]*(?:e[^aeiouäöü]*)?)$/i, (m, v, rest) => ({ au: "äu", a: "ä", o: "ö", u: "ü", Au: "Äu", A: "Ä", O: "Ö", U: "Ü" }[v] || v) + rest);
  }
  function parseNoun(w) {
    const m = w.match(/^((?:der|die|das)(?:\s*\/\s*(?:der|die|das))?)\s+(.+)$/);
    if (!m) return null;
    const arts = m[1].split("/").map(a => a.trim());
    let rest = m[2];
    const note = (rest.match(/\(.*?\)/g) || []).join(" ");
    rest = rest.replace(/\(.*?\)/g, " ").split(/\s+[\/≠]\s+/)[0].trim();
    let [noun, mark] = rest.split(/\s*,\s*/);
    noun = (noun || "").trim(); mark = (mark || "").trim();
    let plural = "";
    if (/nur\s*Pl/i.test(note)) plural = noun;
    else if (/nur\s*Sg/i.test(note) && !mark) plural = "";
    else if (mark === "-") plural = noun;
    else if (/^¨/.test(mark)) plural = umlaut(noun) + mark.replace(/^¨-?/, "");
    else if (/^-/.test(mark)) plural = noun + mark.slice(1).split("/")[0];
    else if (mark) plural = mark.split("/")[0].trim();
    return { arts, noun, plural, note: note.replace(/[()]/g, ""), mark };
  }
  let nounList = null;
  function getNouns() {
    if (nounList) return nounList;
    const seen = new Set(); nounList = [];
    for (const L of LESSONS) for (const c of L.cards) {
      const p = parseNoun(c.w); if (!p || !p.noun) continue;
      const k = p.arts.join("/") + " " + p.noun; if (seen.has(k)) continue; seen.add(k);
      nounList.push({ ...p, c, set: L.title });
    }
    nounList.sort((a, b) => a.noun.localeCompare(b.noun, "de"));
    return nounList;
  }
  state.art = { q: "", f: "", limit: 150, quiz: null };
  const artTag = a => `<span class="art art-${a}">${a}</span>`;
  function renderArtikel() {
    const A = state.art, all = getNouns();
    if (A.quiz) return renderArtQuiz();
    const counts = { der: 0, die: 0, das: 0 }; all.forEach(n => n.arts.forEach(a => counts[a]++));
    app.innerHTML = `
      <div class="panel">
        <h2 class="mtitle">Artikel suchen <span class="fa">جستجوی آرتیکل</span></h2>
        <input class="search" id="artQ" placeholder="Nomen eingeben … z. B. Vorschlag / معنی فارسی" value="${esc(A.q)}" aria-label="Nomen suchen">
        <div class="chips">
          <button class="chip ${A.f ? "" : "on"}" data-f="">Alle (${all.length})</button>
          <button class="chip ${A.f === "der" ? "on" : ""}" data-f="der">${artTag("der")} ${counts.der}</button>
          <button class="chip ${A.f === "die" ? "on" : ""}" data-f="die">${artTag("die")} ${counts.die}</button>
          <button class="chip ${A.f === "das" ? "on" : ""}" data-f="das">${artTag("das")} ${counts.das}</button>
          <button class="btn primary" id="artQuiz" style="margin-left:auto">Artikel üben · <span class="fa">تمرین آرتیکل</span></button>
        </div>
      </div>
      <div class="list" id="artList" style="margin-top:12px"></div>`;
    const draw = () => {
      const q = A.q.trim().toLowerCase();
      const res = all.filter(n => (!A.f || n.arts.includes(A.f)) && (!q || n.noun.toLowerCase().includes(q) || n.c.fa.includes(A.q.trim())));
      const exact = q ? res.filter(n => n.noun.toLowerCase() === q) : [];
      const list = exact.concat(res.filter(n => !exact.includes(n)));
      $("#artList").innerHTML = list.length ? list.slice(0, A.limit).map(n => `
        <div class="art-row">
          <div class="art-main">${n.arts.map(artTag).join("/")} <b>${esc(n.noun)}</b> ${sayBtn(n.arts[0] + " " + n.noun)}</div>
          <div class="art-pl">${n.plural ? `Plural: ${artTag("die")} ${esc(n.plural)}` : `<span class="muted">kein Plural</span>`}${n.note ? ` <span class="muted">(${esc(n.note)})</span>` : ""}</div>
          <div class="fa art-fa">${esc(n.c.fa)}</div>
        </div>`).join("") + (list.length > A.limit ? `<div class="empty"><button class="btn" id="artMore">Mehr anzeigen (${list.length - A.limit})</button></div>` : "")
        : `<div class="empty">Kein Nomen gefunden · <span class="fa">پیدا نشد</span></div>`;
      bindCommon($("#artList"));
      const more = $("#artMore"); if (more) more.onclick = () => { A.limit += 300; draw(); };
    };
    const qi = $("#artQ"); qi.oninput = () => { A.q = qi.value; A.limit = 150; draw(); };
    app.querySelectorAll("[data-f]").forEach(b => b.onclick = () => { A.f = b.dataset.f; renderArtikel(); });
    $("#artQuiz").onclick = () => { A.quiz = { n: 0, right: 0, streak: 0, cur: null, done: false }; renderArtikel(); };
    draw();
  }
  function renderArtQuiz() {
    const Q = state.art.quiz, all = getNouns().filter(n => n.arts.length === 1 || true);
    if (!Q.cur) Q.cur = all[Math.floor(Math.random() * all.length)];
    const n = Q.cur;
    app.innerHTML = `
      <div class="panel">
        <div class="mhead"><h2 class="mtitle" style="margin:0">Artikel üben <span class="fa">تمرین آرتیکل</span></h2>
          <span class="tally"><span class="g">✓ ${Q.right}</span> / ${Q.n} · 🔥 ${Q.streak}</span></div>
        <div class="q"><div class="big">___ ${esc(n.noun)}</div><div class="fa" style="margin-top:6px">${esc(n.c.fa)}</div></div>
        <div class="art-btns">${["der", "die", "das"].map(a => `<button class="choice art-choice art-${a}" data-a="${a}">${a}</button>`).join("")}</div>
        <div class="feedback" id="aqFb"></div>
        <div class="subctrl"><button class="link" id="aqBack">Zurück zur Suche</button></div>
      </div>`;
    app.querySelectorAll("[data-a]").forEach(b => b.onclick = () => {
      if (Q.done) return; Q.done = true; Q.n++;
      const ok = n.arts.includes(b.dataset.a);
      if (ok) { Q.right++; Q.streak++; } else Q.streak = 0;
      app.querySelectorAll("[data-a]").forEach(x => { x.disabled = true; if (n.arts.includes(x.dataset.a)) x.classList.add("right"); else if (x === b) x.classList.add("wrong"); });
      $("#aqFb").innerHTML = `<span class="${ok ? "ok" : "no"}">${ok ? "Richtig!" : "Falsch."}</span> ${n.arts.map(artTag).join("/")} <b>${esc(n.noun)}</b>${n.plural ? ` · Pl. die ${esc(n.plural)}` : ""} ${sayBtn(n.arts[0] + " " + n.noun)}
        <div style="margin-top:10px"><button class="btn primary" id="aqNext">Weiter (Enter)</button></div>`;
      bindCommon($("#aqFb"));
      if (store.auto) speak(n.arts[0] + " " + n.noun);
      $("#aqNext").onclick = () => { Q.cur = null; Q.done = false; renderArtQuiz(); };
      $("#aqNext").focus();
    });
    $("#aqBack").onclick = () => { state.art.quiz = null; renderArtikel(); };
  }

  // =====================================================================
  //  Verbs: conjugation tables for every verb of this level
  // =====================================================================
  state.verb = { q: "", sel: null };
  let verbList = null;
  function getVerbs() {
    if (verbList) return verbList;
    const VB = window.VERBEN || [];
    const byInf = new Map(); VB.forEach(v => { const k = v.inf; if (!byInf.has(k)) byInf.set(k, []); byInf.get(k).push(v); });
    const pageInf = new Map();
    for (const L of LESSONS) for (const c of L.cards) {
      for (const part of sayWord(c.w).split(",")) {
        const refl = /^sich\s/.test(part.trim());
        const words = part.trim().replace(/^sich\s+/, "").split(/\s+/);
        for (const w of [words[0], words[words.length - 1]]) {
          if (!w || !byInf.has(w)) continue;
          const cands = byInf.get(w);
          const v = cands.find(x => !!x.refl === refl) || cands[0];
          if (!pageInf.has(v.inf + "|" + (v.refl || ""))) pageInf.set(v.inf + "|" + (v.refl || ""), { v, c });
        }
      }
    }
    verbList = [...pageInf.values()].sort((a, b) => a.v.inf.localeCompare(b.v.inf, "de"));
    return verbList;
  }
  const verbLabel = v => (v.refl ? "sich " : "") + v.inf;
  function renderVerben() {
    const V = state.verb, all = getVerbs();
    if (!window.Konjugation || !all.length) { app.innerHTML = `<div class="panel empty">Für diese Stufe gibt es noch keine Verbtabellen.</div>`; return; }
    if (V.sel) return renderVerb(V.sel);
    app.innerHTML = `
      <div class="panel">
        <h2 class="mtitle">Verben konjugieren <span class="fa">صرف فعل‌ها در همه‌ی زمان‌ها</span></h2>
        <input class="search" id="vbQ" placeholder="Verb suchen … z. B. anfangen / معنی فارسی" value="${esc(V.q)}" aria-label="Verb suchen">
        <p class="muted small">${all.length} Verben · Präsens, Präteritum, Perfekt, Plusquamperfekt, Futur I/II, Konjunktiv I/II, Imperativ</p>
      </div>
      <div class="list" id="vbList" style="margin-top:12px"></div>`;
    const draw = () => {
      const q = V.q.trim().toLowerCase();
      const res = all.filter(({ v, c }) => !q || verbLabel(v).toLowerCase().includes(q) || (v.fa || "").includes(V.q.trim()) || (c.fa || "").includes(V.q.trim()));
      $("#vbList").innerHTML = res.length ? res.slice(0, 400).map(({ v, c }, i) => {
        const k = Konjugation.conjugate(v);
        return `<button class="vb-row" data-i="${all.indexOf(res[i])}"><b>${esc(verbLabel(v))}</b><span class="muted">${esc(k.summary.split(" – ").slice(1).join(" – "))}</span><span class="fa">${esc(v.fa || c.fa)}</span></button>`;
      }).join("") : `<div class="empty">Kein Verb gefunden · <span class="fa">پیدا نشد</span></div>`;
      $("#vbList").querySelectorAll("[data-i]").forEach(b => b.onclick = () => { V.sel = all[+b.dataset.i]; renderVerben(); window.scrollTo({ top: 0 }); });
    };
    const qi = $("#vbQ"); qi.oninput = () => { V.q = qi.value; draw(); };
    draw();
  }
  function renderVerb({ v, c }) {
    const k = Konjugation.conjugate(v);
    const spoken = (pron, form) => (pron.split("/")[0] + " " + form).replace(/!$/, "");
    app.innerHTML = `
      <div class="panel">
        <button class="link" id="vbBack">← Alle Verben</button>
        <div class="gtitle" style="margin-top:6px"><h2>${esc(verbLabel(v))} ${sayBtn(verbLabel(v))}</h2><span class="fa">${esc(v.fa || c.fa)}</span></div>
        <p class="vb-sum">${esc(k.summary)} ${sayBtn(k.summary.replace(/ – /g, ", "))}</p>
        ${c && c.de ? `<div class="ex">${sent(c.de)} ${sayBtn(c.de)}</div><div class="exfa fa">${esc(c.fas)}</div>` : ""}
      </div>
      <div class="vb-grid">${k.tenses.map(t => `
        <section class="panel vb-t">
          <h3>${esc(t.name)} <span class="fa">${esc(t.fa)}</span></h3>
          ${t.alt ? `<div class="muted small">${esc(t.alt)}</div>` : ""}
          <table>${t.rows.map(([p, f]) => `<tr><td class="vb-p">${esc(p)}</td><td>${esc(f)}</td><td>${sayBtn(t.id === "imp" ? f.replace(/!$/, "") : spoken(p, f))}</td></tr>`).join("")}</table>
        </section>`).join("")}</div>`;
    bindCommon(app);
    $("#vbBack").onclick = () => { state.verb.sel = null; renderVerben(); };
  }

  // =====================================================================
  //  5 useful sentences a day
  // =====================================================================
  state.day = { off: 0, showFa: true };
  function renderDaily() {
    const TG = window.TAEGLICH || [];
    if (!TG.length) { app.innerHTML = `<div class="panel empty">Die Tagessätze gibt es auf der B2-Seite.<br><span class="fa">جمله‌های روزانه در بخش B2 هستند.</span></div>`; return; }
    const today = Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5);
    const idx = (((today + state.day.off) % TG.length) + TG.length) % TG.length;
    const D = TG[idx];
    const date = new Date((today + state.day.off) * 864e5);
    const ds = date.toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
    const done = !!store.dailyDone[D.day];
    app.innerHTML = `
      <div class="panel daily">
        <div class="mhead">
          <button class="nav" id="dPrev" aria-label="Vorheriger Tag">◀</button>
          <div class="d-head"><div class="muted small">${state.day.off === 0 ? "Heute" : esc(ds)} · Tag ${D.day} von ${TG.length}</div>
            <h2 class="mtitle" style="margin:2px 0 0">${esc(D.theme)}</h2><div class="fa">${esc(D.theme_fa)}</div></div>
          <button class="nav" id="dNext" aria-label="Nächster Tag">▶</button>
        </div>
        <div class="d-tools">
          <button class="btn primary" id="dAll">▶ Alle 5 anhören</button>
          <label class="toggle"><input type="checkbox" id="dFa" ${state.day.showFa ? "checked" : ""}><span>Übersetzung zeigen · <span class="fa">ترجمه</span></span></label>
          <button class="btn ${done ? "good" : ""}" id="dDone">${done ? "✓ Gelernt" : "Als gelernt markieren"}</button>
        </div>
        <ol class="d-list">${D.s.map((x, i) => `
          <li><div class="d-de">${sent(x.de)} ${sayBtn(x.de)}</div>
            ${state.day.showFa ? `<div class="fa d-fa">${esc(x.fa)}</div>` : `<button class="link d-reveal" data-i="${i}">Übersetzung zeigen</button><div class="fa d-fa" hidden>${esc(x.fa)}</div>`}
            ${x.note ? `<div class="fa d-note">💡 ${esc(x.note)}</div>` : ""}</li>`).join("")}</ol>
        <p class="muted small">Jeden Tag kommen 5 neue Sätze. Tipp: Satz anhören, laut nachsprechen, dann ohne Übersetzung wiederholen.
          <span class="fa">هر روز ۵ جمله‌ی تازه؛ بشنوید، بلند تکرار کنید، بعد بدون ترجمه مرور کنید. روی هر کلمه بزنید تا معنی‌اش بیاید.</span></p>
      </div>`;
    bindCommon(app);
    $("#dPrev").onclick = () => { state.day.off--; renderDaily(); };
    $("#dNext").onclick = () => { state.day.off++; renderDaily(); };
    $("#dFa").onchange = e => { state.day.showFa = e.target.checked; renderDaily(); };
    app.querySelectorAll(".d-reveal").forEach(b => b.onclick = () => { b.nextElementSibling.hidden = false; b.remove(); });
    $("#dDone").onclick = () => { store.dailyDone[D.day] = !done; persist(); renderDaily(); };
    $("#dAll").onclick = async () => {
      const tok = ++state.play.token;
      for (const x of D.s) { if (tok !== state.play.token || state.mode !== "daily") return; await utter(x.de); await wait(700 / store.rate); }
    };
  }

  // =====================================================================
  //  Hörtexte: listening texts with transcript, translation and questions
  // =====================================================================
  state.hr = { t: null, cur: -1, playing: false, showText: false, showFa: false, ans: {} };
  function renderTexte() {
    const L = lesson();
    const H = ((window.HOEREN || {})[L.id] || []);
    if (!H.length) { app.innerHTML = `<div class="panel empty">Für diesen Teil gibt es (noch) keine Hörtexte.<br><span class="fa">برای این بخش هنوز متن شنیداری نیست.</span></div>`; return; }
    store.hrSel = store.hrSel || {};
    let ti = state.hr.t != null && state.hr.lesson === L.id ? state.hr.t : (store.hrSel[L.id] || 0);
    if (ti >= H.length) ti = 0;
    if (state.hr.lesson !== L.id || state.hr.t !== ti) Object.assign(state.hr, { lesson: L.id, t: ti, cur: -1, showText: false, showFa: false, ans: {} });
    const T = H[ti], R = state.hr;
    const nq = T.q.length, answered = Object.keys(R.ans).length, right = Object.entries(R.ans).filter(([k, v]) => T.q[k].a === v).length;
    app.innerHTML = `
      <div class="chips hr-tabs">${H.map((x, i) => `<button class="chip ${i === ti ? "on" : ""}" data-t="${i}">${i + 1} · ${esc(x.type)}</button>`).join("")}</div>
      <div class="panel hr">
        <div class="muted small">${esc(T.type)}</div>
        <h2 class="mtitle" style="margin:2px 0">${esc(T.title)}</h2>
        <div class="fa hr-fa-title">${esc(T.title_fa)}</div>
        ${T.intro_fa ? `<p class="fa hr-intro">${esc(T.intro_fa)}</p>` : ""}
        <div class="ls-ctrl">
          <button class="nav" id="hrPrev" aria-label="Satz zurück">⏮</button>
          <button class="btn primary ls-play" id="hrPlay">${R.playing ? "⏸ Pause" : R.cur > 0 ? "▶ Weiter hören" : "▶ Text anhören"}</button>
          <button class="nav" id="hrNext" aria-label="Nächster Satz">⏭</button>
        </div>
        <div class="ls-opts">
          <div class="chips" id="hrRates">${RATES.map(r => `<button class="chip ${store.rate === r ? "on" : ""}" data-rate="${r}">${r}×</button>`).join("")}</div>
          <label class="toggle"><input type="checkbox" id="hrText" ${R.showText ? "checked" : ""}><span>Text zeigen · <span class="fa">نمایش متن</span></span></label>
          <label class="toggle"><input type="checkbox" id="hrFa" ${R.showFa ? "checked" : ""}><span>Übersetzung · <span class="fa">ترجمه</span></span></label>
        </div>
        <div class="hr-prog">${progressBar(Math.max(0, R.cur + (R.playing ? 0 : 0)), T.s.length)}</div>
        ${R.showText ? `<ol class="hr-text">${T.s.map((x, i) => `<li class="${i === R.cur ? "cur" : ""}" data-si="${i}"><span class="hr-de">${sent(x.de)}</span> ${sayBtn(x.de)}
            ${R.showFa ? `<div class="fa hr-sfa">${esc(x.fa)}</div>` : ""}</li>`).join("")}</ol>`
          : `<p class="muted hr-hidden">Erst hören, dann die Fragen beantworten – danach den Text lesen.<br><span class="fa">اول گوش کنید و به سؤال‌ها جواب دهید، بعد متن را بخوانید. (برای دیدن متن، «Text zeigen» را بزنید.)</span></p>`}
      </div>
      <div class="panel hr-quiz">
        <h3>Fragen zum Text · <span class="fa">سؤال‌ها</span> <span class="muted small">${answered ? `${right} / ${nq} richtig` : ""}</span></h3>
        ${T.q.map((q, k) => {
          const a = R.ans[k];
          return `<div class="hr-q"><div class="hr-qq">${k + 1}. ${sent(q.q)}</div>
            <div class="hr-opts">${q.opts.map((o, j) => `<button class="choice ${a != null ? (j === q.a ? "right" : j === a ? "wrong" : "") : ""}" data-q="${k}" data-o="${j}" ${a != null ? "disabled" : ""}>${esc(o)}</button>`).join("")}</div>
            ${a != null ? `<div class="fa hr-expl">${a === q.a ? "✓ " : "✗ "}${esc(q.fa)}</div>` : ""}</div>`;
        }).join("")}
        ${answered === nq ? `<button class="btn" id="hrReset">Noch einmal · <span class="fa">دوباره</span></button>` : ""}
      </div>`;
    bindCommon(app);
    app.querySelectorAll(".hr-tabs [data-t]").forEach(b => b.onclick = () => { stopPlay(); state.hr.playing = false; store.hrSel[L.id] = +b.dataset.t; persist(); state.hr.t = +b.dataset.t; state.hr.lesson = null; renderTexte(); });
    $("#hrPlay").onclick = () => R.playing ? hrStop() : hrPlay(R.cur < 0 || R.cur >= T.s.length - 1 && !R.playing && R.done ? 0 : Math.max(0, R.cur));
    $("#hrPrev").onclick = () => hrPlay(Math.max(0, (R.cur < 0 ? 0 : R.cur) - 1));
    $("#hrNext").onclick = () => hrPlay(Math.min(T.s.length - 1, R.cur + 1));
    app.querySelectorAll("#hrRates [data-rate]").forEach(b => b.onclick = () => { store.rate = +b.dataset.rate; persist(); app.querySelectorAll("#hrRates .chip").forEach(c => c.classList.toggle("on", +c.dataset.rate === store.rate)); });
    $("#hrText").onchange = e => { R.showText = e.target.checked; renderTexte(); };
    $("#hrFa").onchange = e => { R.showFa = e.target.checked; if (R.showFa) R.showText = true; renderTexte(); };
    app.querySelectorAll(".hr-text li").forEach(li => li.ondblclick = () => hrPlay(+li.dataset.si));
    app.querySelectorAll(".hr-opts .choice").forEach(b => b.onclick = () => { R.ans[+b.dataset.q] = +b.dataset.o; renderTexte(); });
    const rs = $("#hrReset"); if (rs) rs.onclick = () => { R.ans = {}; renderTexte(); };
  }
  function hrStop() { stopPlay(); state.hr.playing = false; renderTexte(); }
  async function hrPlay(from) {
    const L = lesson(), H = (window.HOEREN || {})[L.id] || [], T = H[state.hr.t]; if (!T) return;
    stopPlay();
    const tok = state.play.token, R = state.hr;
    R.playing = true; R.done = false; R.cur = from; renderTexte();
    const alive = () => tok === state.play.token && state.mode === "texte" && R.playing;
    for (let i = from; i < T.s.length; i++) {
      R.cur = i;
      app.querySelectorAll(".hr-text li").forEach(li => li.classList.toggle("cur", +li.dataset.si === i));
      const pr = app.querySelector(".hr-prog"); if (pr) pr.innerHTML = progressBar(i + 1, T.s.length);
      const cur = app.querySelector(".hr-text li.cur"); if (cur && cur.getBoundingClientRect().bottom > innerHeight) cur.scrollIntoView({ block: "center", behavior: "smooth" });
      await utter(T.s[i].de); if (!alive()) return;
      await wait(350 / store.rate); if (!alive()) return;
    }
    R.playing = false; R.done = true; renderTexte();
  }

  // =====================================================================
  //  Prüfung: a TestDaF-style exam at the end of every lesson
  // =====================================================================
  const PARTS = [["lesen", "Leseverstehen", "درک مطلب"], ["hoeren", "Hörverstehen", "درک شنیداری"], ["schreiben", "Schriftlicher Ausdruck", "نوشتن"], ["sprechen", "Mündlicher Ausdruck", "صحبت کردن"]];
  state.pr = { part: "lesen", plays: 0, rec: null };
  function exState(id) { store.exam = store.exam || {}; return store.exam[id] = store.exam[id] || { ans: {}, done: {}, text: "", checks: {}, said: {}, history: [] }; }
  function scoreParts(E, X) {
    let lr = 0, lt = 0, hr = 0, ht = 0;
    E.lesen.forEach((t, k) => {
      if (t.type === "zuordnung") t.answers.forEach((a, i) => { lt++; if (X.ans[`l${k}_${i}`] === a) lr++; });
      else t.items.forEach((q, i) => { lt++; if (X.ans[`l${k}_${i}`] === q.a) lr++; });
    });
    E.hoeren.items.forEach((q, i) => { ht++; if (X.ans[`h_${i}`] === q.a) hr++; });
    E.hoeren.rf.forEach((q, i) => { ht++; if (X.ans[`r_${i}`] === q.a) hr++; });
    const sc = Object.values(X.checks.schreiben || {}).filter(Boolean).length, st = E.schreiben.checklist.length;
    return { lesen: [lr, lt], hoeren: [hr, ht], schreiben: [sc, st] };
  }
  function tdn(r, t) {
    const p = t ? r / t : 0;
    if (SITE.key.includes("b2") || !/deutsch-a|deutsch-b1/.test(SITE.key)) return p >= .85 ? "TDN 5" : p >= .65 ? "TDN 4" : p >= .45 ? "TDN 3" : "unter TDN 3";
    return p >= .6 ? "bestanden ✓" : "noch nicht bestanden";
  }
  function renderPruefung() {
    const L = lesson(), E = (window.PRUEFUNG || {})[L.id];
    if (!E) { app.innerHTML = `<div class="panel empty">Für diesen Teil gibt es (noch) keine Prüfung.<br><span class="fa">برای این بخش هنوز امتحانی نیست.</span></div>`; return; }
    const X = exState(L.id), P = state.pr, S = scoreParts(E, X);
    const res = k => X.done[k] && S[k] ? `<span class="pr-score">${S[k][0]}/${S[k][1]}</span>` : X.done[k] ? `<span class="pr-score">✓</span>` : "";
    let h = `<div class="panel pr-head"><div class="pr-title">TestDaF-Modellprüfung · <span class="fa">امتحان به سبک TestDaF</span></div>
      <div class="muted small">${esc(L.title)}</div>
      <div class="chips pr-tabs">${PARTS.map(([k, de, fa]) => `<button class="chip ${P.part === k ? "on" : ""}" data-part="${k}">${de} <span class="fa">${fa}</span> ${res(k)}</button>`).join("")}
        <button class="chip ${P.part === "ergebnis" ? "on" : ""}" data-part="ergebnis">Ergebnis <span class="fa">نتیجه</span></button></div></div>`;
    const done = !!X.done[P.part];
    const mark = (ok) => done ? (ok ? " right" : " wrong") : "";
    if (P.part === "lesen") {
      h += E.lesen.map((t, k) => {
        let body = "";
        if (t.type === "zuordnung") {
          body = `<p class="pr-intro">${esc(t.intro || "")}</p>${t.intro_fa ? `<p class="fa pr-intro-fa">${esc(t.intro_fa)}</p>` : ""}
            <div class="pr-texts">${t.texts.map(x => `<div class="pr-ad"><b>${esc(x.id)}</b> ${sent(x.text)}</div>`).join("")}</div>
            <ol class="pr-items">${t.situations.map((q, i) => { const v = X.ans[`l${k}_${i}`]; const ok = v === t.answers[i];
              return `<li class="${mark(ok).trim()}">${sent(q)}<div class="pr-pick">${[...t.texts.map(x => x.id), "0"].map(id => `<button class="chip sm ${v === id ? "on" : ""} ${done && id === t.answers[i] ? "ok" : ""}" data-a="l${k}_${i}" data-v="${id}" ${done ? "disabled" : ""}>${id}</button>`).join("")}</div></li>`; }).join("")}</ol>`;
        } else if (t.type === "mc") {
          body = `<div class="pr-text">${sent(t.text)}</div><ol class="pr-items">${t.items.map((q, i) => { const v = X.ans[`l${k}_${i}`];
            return `<li><div class="pr-q">${sent(q.q)}</div><div class="pr-opts">${q.opts.map((o, j) => `<button class="choice ${v === j ? "sel" : ""}${done ? (j === q.a ? " right" : v === j ? " wrong" : "") : ""}" data-a="l${k}_${i}" data-v="${j}" data-num="1" ${done ? "disabled" : ""}>${esc(o)}</button>`).join("")}</div></li>`; }).join("")}</ol>`;
        } else {
          const lab = { ja: "Ja", nein: "Nein", nicht: "Text sagt dazu nichts" };
          body = `<div class="pr-text">${sent(t.text)}</div><ol class="pr-items">${t.items.map((q, i) => { const v = X.ans[`l${k}_${i}`];
            return `<li><div class="pr-q">${sent(q.q)}</div><div class="pr-opts row3">${["ja", "nein", "nicht"].map(o => `<button class="choice ${v === o ? "sel" : ""}${done ? (o === q.a ? " right" : v === o ? " wrong" : "") : ""}" data-a="l${k}_${i}" data-v="${o}" ${done ? "disabled" : ""}>${lab[o]}</button>`).join("")}</div></li>`; }).join("")}</ol>`;
        }
        return `<section class="panel pr-sec"><h3>${esc(t.title)}</h3>${body}</section>`;
      }).join("");
    } else if (P.part === "hoeren") {
      const H = E.hoeren;
      h += `<section class="panel pr-sec"><h3>${esc(H.title)}</h3><p class="fa pr-intro-fa">${esc(H.intro_fa || "")}</p>
        <p class="muted small">Sie hören den Text zweimal. Lesen Sie zuerst die Aufgaben. · <span class="fa">متن را دو بار می‌شنوید. اول سؤال‌ها را بخوانید.</span></p>
        <div class="ls-ctrl"><button class="btn primary" id="prPlay" ${P.plays >= 2 && !done ? "disabled" : ""}>${state.play.playing ? "⏸ Stopp" : `▶ Hörtext abspielen (${Math.max(0, 2 - P.plays)}× übrig)`}</button></div>
        <ol class="pr-items">${H.items.map((q, i) => { const v = X.ans[`h_${i}`];
          return `<li><div class="pr-q">${sent(q.q)}</div><div class="pr-opts">${q.opts.map((o, j) => `<button class="choice ${v === j ? "sel" : ""}${done ? (j === q.a ? " right" : v === j ? " wrong" : "") : ""}" data-a="h_${i}" data-v="${j}" data-num="1" ${done ? "disabled" : ""}>${esc(o)}</button>`).join("")}</div></li>`; }).join("")}
        ${H.rf.map((q, i) => { const v = X.ans[`r_${i}`];
          return `<li><div class="pr-q">${sent(q.q)}</div><div class="pr-opts row2">${[[true, "richtig"], [false, "falsch"]].map(([o, lab]) => `<button class="choice ${v === o ? "sel" : ""}${done ? (o === q.a ? " right" : v === o ? " wrong" : "") : ""}" data-a="r_${i}" data-v="${o}" data-bool="1" ${done ? "disabled" : ""}>${lab}</button>`).join("")}</div></li>`; }).join("")}</ol>
        ${done ? `<details class="pr-trans"><summary>Hörtext lesen · <span class="fa">متن شنیداری</span></summary><p>${H.s.map(x => sent(x)).join(" ")}</p></details>` : ""}</section>`;
    } else if (P.part === "schreiben") {
      const W = E.schreiben, words = (X.text.trim().match(/\S+/g) || []).length;
      h += `<section class="panel pr-sec"><h3>${esc(W.title)}</h3><div class="pr-text">${sent(W.task)}</div><p class="fa pr-intro-fa">${esc(W.task_fa)}</p>
        <div class="lab">Inhaltspunkte · <span class="fa">نکته‌هایی که باید بنویسید</span></div><ul>${W.points.map(x => `<li>${esc(x)}</li>`).join("")}</ul>
        <details><summary>Redemittel · <span class="fa">عبارت‌های مفید</span></summary><ul>${W.redemittel.map(x => `<li>${esc(x)}</li>`).join("")}</ul></details>
        <textarea id="prText" class="pr-ta" rows="12" placeholder="Schreiben Sie hier Ihren Text … · متن خود را این‌جا بنویسید" ${done ? "readonly" : ""}>${esc(X.text)}</textarea>
        <div class="muted small" id="prWc">${words} Wörter</div>
        ${done ? `<div class="lab" style="margin-top:12px">Musterlösung · <span class="fa">پاسخ نمونه</span> ${sayBtn(W.model)}</div><div class="pr-model">${sent(W.model)}</div>
          <div class="lab" style="margin-top:12px">Selbstbewertung · <span class="fa">خودارزیابی: هر مورد را که در متنتان رعایت کرده‌اید علامت بزنید</span></div>
          ${W.checklist.map((c, i) => `<label class="toggle pr-check"><input type="checkbox" data-chk="${i}" ${(X.checks.schreiben || {})[i] ? "checked" : ""}><span>${esc(c)}</span></label>`).join("")}` : ""}</section>`;
    } else if (P.part === "sprechen") {
      h += E.sprechen.map((t, i) => `<section class="panel pr-sec"><h3>${esc(t.title)}</h3><div class="pr-text">${sent(t.task)}</div><p class="fa pr-intro-fa">${esc(t.task_fa)}</p>
        <div class="pr-timer" id="prT${i}">Vorbereitung ${t.prep} s · Sprechzeit ${t.time} s</div>
        <div class="ls-ctrl"><button class="btn primary" data-speak="${i}">🎤 Start · <span class="fa">شروع (آماده‌سازی، بعد صحبت)</span></button></div>
        ${X.said[i] ? `<div class="lab">Das haben Sie gesagt · <span class="fa">آنچه گفتید (تشخیص گفتار)</span></div><div class="pr-said">${esc(X.said[i])}</div>` : ""}
        <details ${X.done.sprechen ? "open" : ""}><summary>Musterantwort · <span class="fa">پاسخ نمونه</span></summary><div class="pr-model">${sent(t.model)} ${sayBtn(t.model)}</div></details></section>`).join("");
    } else {
      const tot = S.lesen[0] + S.hoeren[0], all = S.lesen[1] + S.hoeren[1];
      h += `<section class="panel pr-sec"><h3>Ergebnis · <span class="fa">نتیجه</span></h3>
        <table class="gtable pr-res"><tr><td>Leseverstehen</td><td>${X.done.lesen ? `${S.lesen[0]} / ${S.lesen[1]}` : "–"}</td><td>${X.done.lesen ? tdn(...S.lesen) : ""}</td></tr>
        <tr><td>Hörverstehen</td><td>${X.done.hoeren ? `${S.hoeren[0]} / ${S.hoeren[1]}` : "–"}</td><td>${X.done.hoeren ? tdn(...S.hoeren) : ""}</td></tr>
        <tr><td>Schriftlicher Ausdruck (Selbstbewertung)</td><td>${X.done.schreiben ? `${S.schreiben[0]} / ${S.schreiben[1]}` : "–"}</td><td>${X.done.schreiben ? tdn(...S.schreiben) : ""}</td></tr>
        <tr><td>Mündlicher Ausdruck</td><td>${X.done.sprechen ? "✓" : "–"}</td><td></td></tr></table>
        ${X.history.length ? `<div class="lab" style="margin-top:12px">Frühere Versuche · <span class="fa">دفعه‌های قبل</span></div><ul>${X.history.slice(-5).reverse().map(r => `<li>${esc(r.d)}: Lesen ${r.l}, Hören ${r.h}</li>`).join("")}</ul>` : ""}
        <div class="ls-ctrl"><button class="btn" id="prReset">Prüfung neu starten · <span class="fa">شروع دوباره‌ی امتحان</span></button></div></section>`;
    }
    if (["lesen", "hoeren", "schreiben", "sprechen"].includes(P.part) && !done)
      h += `<div class="ls-ctrl"><button class="btn primary" id="prSubmit">${P.part === "schreiben" ? "Fertig – Musterlösung zeigen" : P.part === "sprechen" ? "Fertig – Musterantworten zeigen" : "Abgeben und auswerten"} · <span class="fa">${P.part === "schreiben" || P.part === "sprechen" ? "تمام شد، پاسخ نمونه را نشان بده" : "تحویل و تصحیح"}</span></button></div>`;
    app.innerHTML = h;
    bindCommon(app);
    app.querySelectorAll("[data-part]").forEach(b => b.onclick = () => { stopPlay(); P.part = b.dataset.part; P.plays = 0; renderPruefung(); scrollTo(0, 0); });
    app.querySelectorAll("[data-a]").forEach(b => b.onclick = () => {
      const v = b.dataset.num ? +b.dataset.v : b.dataset.bool ? b.dataset.v === "true" : b.dataset.v;
      X.ans[b.dataset.a] = v; persist();
      b.parentElement.querySelectorAll("[data-a]").forEach(x => x.classList.toggle(x.classList.contains("chip") ? "on" : "sel", x === b));
    });
    const ta = $("#prText"); if (ta) ta.oninput = () => { X.text = ta.value; persist(); $("#prWc").textContent = (ta.value.trim().match(/\S+/g) || []).length + " Wörter"; };
    app.querySelectorAll("[data-chk]").forEach(c => c.onchange = () => { X.checks.schreiben = X.checks.schreiben || {}; X.checks.schreiben[c.dataset.chk] = c.checked; persist(); });
    const sb = $("#prSubmit"); if (sb) sb.onclick = () => {
      stopPlay(); X.done[P.part] = true;
      if (X.done.lesen && X.done.hoeren && (P.part === "lesen" || P.part === "hoeren")) { const S2 = scoreParts(E, X); X.history.push({ d: new Date().toLocaleDateString("de-DE"), l: `${S2.lesen[0]}/${S2.lesen[1]}`, h: `${S2.hoeren[0]}/${S2.hoeren[1]}` }); }
      persist(); renderPruefung();
    };
    const pp = $("#prPlay"); if (pp) pp.onclick = async () => {
      if (state.play.playing) { stopPlay(); state.play.playing = false; renderPruefung(); return; }
      stopPlay(); const tok = state.play.token; state.play.playing = true; P.plays++; renderPruefung();
      for (const x of E.hoeren.s) { if (tok !== state.play.token) return; await utter(x); await wait(400 / store.rate); }
      if (tok === state.play.token) { state.play.playing = false; renderPruefung(); }
    };
    app.querySelectorAll("[data-speak]").forEach(b => b.onclick = () => prSpeak(E, X, +b.dataset.speak));
    const rs = $("#prReset"); if (rs) rs.onclick = () => { const hist = X.history; store.exam[L.id] = { ans: {}, done: {}, text: "", checks: {}, said: {}, history: hist }; P.part = "lesen"; persist(); renderPruefung(); };
  }
  function prSpeak(E, X, i) {
    const t = E.sprechen[i], el = $("#prT" + i); if (!el) return;
    clearInterval(state.pr.timer); try { state.pr.rec && state.pr.rec.stop(); } catch (e) {}
    let left = t.prep, phase = "prep";
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const tick = () => {
      el.innerHTML = phase === "prep" ? `⏳ Vorbereitung · <span class="fa">آماده‌سازی</span>: <b>${left}</b> s` : `🎤 Sprechen Sie jetzt! · <span class="fa">الان صحبت کنید</span>: <b>${left}</b> s`;
      if (left-- > 0) return;
      if (phase === "prep") {
        phase = "speak"; left = t.time;
        if (SR) { try { const r = new SR(); r.lang = "de-DE"; r.continuous = true; r.interimResults = false; let txt = "";
          r.onresult = ev => { for (let k = ev.resultIndex; k < ev.results.length; k++) if (ev.results[k].isFinal) txt += ev.results[k][0].transcript + " "; X.said[i] = txt.trim(); persist(); };
          r.start(); state.pr.rec = r; } catch (e) {} }
      } else {
        clearInterval(state.pr.timer); try { state.pr.rec && state.pr.rec.stop(); } catch (e) {}
        el.innerHTML = `✓ Zeit ist um · <span class="fa">وقت تمام شد</span>`;
        setTimeout(() => { if (state.mode === "pruefung") renderPruefung(); }, 1200);
      }
    };
    tick(); state.pr.timer = setInterval(tick, 1000);
  }

  // ---------- shared bindings ----------
  function bindCommon(root) {
    root.querySelectorAll("[data-say]").forEach(b => b.onclick = e => { e.stopPropagation(); speak(b.dataset.say); });
    root.querySelectorAll("[data-goto]").forEach(b => b.onclick = () => setMode(b.dataset.goto));
    root.querySelectorAll("[data-star]").forEach(b => b.onclick = e => {
      e.stopPropagation();
      const id = b.dataset.star;
      store.starred[id] ? delete store.starred[id] : (store.starred[id] = true);
      persist();
      document.querySelectorAll(`[data-star="${id}"]`).forEach(x => x.classList.toggle("on", !!store.starred[id]));
      updateStats();
    });
  }

  document.addEventListener("keydown", e => {
    if (e.target.matches("input, select, textarea")) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (state.mode === "listen" && e.key === " ") { e.preventDefault(); togglePlay(); return; }
    if (state.mode === "cards" && state.i < state.deck.length) {
      const c = state.deck[state.i];
      if (e.key === " " || e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); flip(); }
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "1") judge(false);
      else if (e.key === "2") judge(true);
      else if (e.key.toLowerCase() === "s") { const b = $(`[data-star="${c.id}"]`); if (b) b.click(); }
      else if (e.key.toLowerCase() === "a") speak(sayWord(c.w));
      else if (e.key.toLowerCase() === "b") speak(c.de);
    } else if (state.mode === "learn" && state.learn) {
      if (/^[1-4]$/.test(e.key) && !state.learn.answered) { const b = app.querySelectorAll(".choice")[+e.key - 1]; if (b) b.click(); }
    } else if (state.mode === "grammar" && state.gview === "quiz" && state.gquiz && !state.gquiz.done) {
      if (/^[1-4]$/.test(e.key)) { const b = app.querySelectorAll(".gchoices .choice")[+e.key - 1]; if (b) b.click(); }
    }
  });


  function renderBuch() {
    const B = buchL();
    if (!B) { app.innerHTML = `<div class="panel empty">Für dieses Kapitel gibt es noch keine Buchinhalte.<br><span class="fa">برای این درس هنوز محتوای کتاب نیست.</span></div>`; return; }
    const R = state.bu = (state.bu && state.bu.lesson === lesson().id) ? state.bu : { lesson: lesson().id, tab: "t0", ans: {}, fa: false, cur: -1, show: {} };
    const T = B.texte || [], U = B.uebungen || [];
    const tabs = T.map((t, i) => [`t${i}`, `📄 ${t.title}`]).concat(U.map((u, i) => [`u${i}`, `✏️ ${u.title}`]));
    if (!tabs.some(t => t[0] === R.tab)) R.tab = tabs.length ? tabs[0][0] : "";
    const kind = R.tab[0], idx = +R.tab.slice(1);
    let body = "";
    if (kind === "t") {
      const X = T[idx];
      body = `<div class="panel hr"><h2 class="mtitle" style="margin:2px 0">${esc(X.title)}</h2>
        <div class="ls-ctrl"><button class="btn primary ls-play" id="buPlay">${R.playing ? "⏸ Pause" : "▶ Text anhören"}</button></div>
        <div class="ls-opts"><div class="chips" id="buRates">${RATES.map(r => `<button class="chip ${store.rate === r ? "on" : ""}" data-rate="${r}">${r}×</button>`).join("")}</div>
        <label class="toggle"><input type="checkbox" id="buFa" ${R.fa ? "checked" : ""}><span>Übersetzung · <span class="fa">ترجمه</span></span></label></div>
        <ol class="hr-text">${X.s.map((x, i) => `<li class="${i === R.cur ? "cur" : ""}" data-si="${i}"><span class="hr-de">${sent(x.de)}</span> ${sayBtn(x.de)}
          ${R.fa ? `<div class="fa hr-sfa">${esc(x.fa)}</div>` : ""}</li>`).join("")}</ol></div>`;
    } else if (kind === "u") {
      const X = U[idx], A = R.ans;
      const norm = t => String(t).toLowerCase().replace(/[.,!?;:„“"']/g, "").replace(/\s+/g, " ").trim();
      const done = X.items.filter((_, k) => A[`${idx}-${k}`] != null).length;
      const right = X.items.filter((it, k) => { const a = A[`${idx}-${k}`]; return a != null && (it.type === "mc" ? a === it.a : it.type === "gap" ? it.a.some(x => norm(x) === norm(a)) : false); }).length;
      body = `<div class="panel bu-ex"><h2 class="mtitle" style="margin:2px 0">${esc(X.title)}</h2>
        <p>${esc(X.de)}</p><p class="fa">${esc(X.fa)}</p>
        <div class="muted small">${done ? `${right} / ${X.items.filter(i => i.type !== "frei").length} richtig` : ""}</div>
        ${X.items.map((it, k) => {
          const key = `${idx}-${k}`, a = A[key];
          if (it.type === "mc") return `<div class="hr-q"><div class="hr-qq">${k + 1}. ${sent(it.q)}</div><div class="hr-opts">${it.opts.map((o, j) =>
            `<button class="choice ${a != null ? (j === it.a ? "right" : j === a ? "wrong" : "") : ""}" data-k="${key}" data-o="${j}" ${a != null ? "disabled" : ""}>${esc(o)}</button>`).join("")}</div>
            ${a != null ? `<div class="fa hr-expl">${esc(it.fa)}</div>` : ""}</div>`;
          if (it.type === "gap") {
            const ok = a != null && it.a.some(x => norm(x) === norm(a));
            const parts = it.q.split("___"), gaps = parts.length - 1;
            const sol = gaps > 1 ? it.a[0].split(/\s*\/\s*/) : [it.a[0]];
            const mine = a != null ? (gaps > 1 ? String(a).split(" / ") : [a]) : [];
            const qHtml = parts.map((p, g) => esc(p) + (g < gaps ? (a != null
              ? `<b class="${ok ? "g" : "b"}">${esc(mine[g] || "—")}</b>${ok ? "" : ` <span class="g">→ ${esc(sol[g] || it.a[0])}</span>`}`
              : `<input class="bu-in" data-k="${key}" data-g="${g}" autocomplete="off" autocapitalize="off" spellcheck="false">`) : "")).join("");
            const full = parts.map((p, g) => p + (g < gaps ? (sol[g] || "") : "")).join("");
            return `<div class="hr-q bu-gap"><div class="hr-qq">${k + 1}. ${qHtml}</div>
              ${a != null ? `<div class="fa hr-expl">${esc(it.fa)} ${sayBtn(full)}</div>` : ""}</div>`;
          }
          return `<div class="hr-q"><div class="hr-qq">${k + 1}. ${esc(it.q)}</div><div class="fa">${esc(it.fa)}</div>
            ${R.show[key] ? `<div class="ex bu-model">${sent(it.a[0])} ${sayBtn(it.a[0])}</div>` : `<button class="btn" data-show="${key}">Musterlösung · <span class="fa">نمونه پاسخ</span></button>`}</div>`;
        }).join("")}
        <div class="bu-actions"><button class="btn primary" id="buCheck">Prüfen · <span class="fa">بررسی</span></button>
        <button class="btn" id="buReset">Noch einmal · <span class="fa">دوباره</span></button></div></div>`;
    }
    app.innerHTML = `<div class="chips hr-tabs">${tabs.map(([id, t]) => `<button class="chip ${id === R.tab ? "on" : ""}" data-tab="${id}">${esc(t)}</button>`).join("")}</div>${body}`;
    bindCommon(app);
    app.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => { stopPlay(); R.playing = false; R.cur = -1; R.tab = b.dataset.tab; renderBuch(); });
    if (kind === "t") {
      $("#buPlay").onclick = () => R.playing ? (stopPlay(), R.playing = false, renderBuch()) : buPlay(Math.max(0, R.cur));
      $("#buFa").onchange = e => { R.fa = e.target.checked; renderBuch(); };
      app.querySelectorAll("#buRates [data-rate]").forEach(b => b.onclick = () => { store.rate = +b.dataset.rate; persist(); renderBuch(); });
      app.querySelectorAll(".hr-text li").forEach(li => li.ondblclick = () => buPlay(+li.dataset.si));
    } else if (kind === "u") {
      app.querySelectorAll(".hr-opts .choice").forEach(b => b.onclick = () => { R.ans[b.dataset.k] = +b.dataset.o; renderBuch(); });
      app.querySelectorAll("[data-show]").forEach(b => b.onclick = () => { R.show[b.dataset.show] = 1; renderBuch(); });
      const ins = [...app.querySelectorAll(".bu-in")];
      ins.forEach((el, i) => el.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); (ins[i + 1] || $("#buCheck")).focus(); } });
      $("#buCheck").onclick = () => { const v = {}; ins.forEach(el => { (v[el.dataset.k] = v[el.dataset.k] || [])[+el.dataset.g] = el.value.trim(); });
        Object.entries(v).forEach(([k, xs]) => { R.ans[k] = xs.join(" / "); }); renderBuch(); };
      $("#buReset").onclick = () => { Object.keys(R.ans).forEach(k => { if (k.startsWith(idx + "-")) delete R.ans[k]; }); renderBuch(); };
    }
  }
  async function buPlay(from) {
    const R = state.bu, X = (buchL().texte || [])[+R.tab.slice(1)]; if (!X) return;
    stopPlay(); const tok = state.play.token;
    R.playing = true; R.cur = from; renderBuch();
    const alive = () => tok === state.play.token && state.mode === "buch" && R.playing;
    for (let i = from; i < X.s.length; i++) {
      R.cur = i; app.querySelectorAll(".hr-text li").forEach(li => li.classList.toggle("cur", +li.dataset.si === i));
      const cur = app.querySelector(".hr-text li.cur"); if (cur && cur.getBoundingClientRect().bottom > innerHeight) cur.scrollIntoView({ block: "center", behavior: "smooth" });
      await utter(X.s[i].de); if (!alive()) return;
      await wait(350 / store.rate); if (!alive()) return;
    }
    R.playing = false; renderBuch();
  }
  async function loadBuch() {
    try {
      const m = location.hash.match(/buch=([A-Za-z0-9_-]{20,})/);
      if (m) { localStorage.setItem("buch-key", m[1]); history.replaceState(null, "", location.pathname + location.search); }
      const k = localStorage.getItem("buch-key"), E = window.BUCH_ENC;
      if (!k || !E || !crypto.subtle) return;
      const b = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
      const key = await crypto.subtle.importKey("raw", b(k), "AES-GCM", false, ["decrypt"]);
      const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b(E.iv) }, key, b(E.ct));
      window.BUCH = JSON.parse(new TextDecoder().decode(pt));
      const after = document.querySelector('.modes [data-mode="pruefung"]');
      if (after && !document.querySelector('.modes [data-mode="buch"]')) {
        const btn = document.createElement("button"); btn.dataset.mode = "buch"; btn.setAttribute("role", "tab");
        btn.innerHTML = `📖 Buch <span class="fa">متن و تمرین کتاب</span>`;
        after.after(btn); btn.onclick = () => setMode("buch");
      }
    } catch (e) { console.warn("Buch:", e); }
  }

  function allTexts() {
    const de = new Set(), fa = new Set();
    const add = (set, t) => { t = t && studioKey(t); if (t) set.add(t); };
    for (const L of LESSONS) {
      for (const c of L.cards) {
        add(de, sayWord(c.w)); add(de, cleanWord(c.w));
        const vf = verbForms(c); if (vf) { add(de, "er " + vf.prt); add(de, "er " + vf.perf); } add(de, sayText(c.syn)); add(de, c.de); add(fa, c.fa);
        for (const [d] of c.c || []) add(de, sayText(d));
        const n = parseNoun(c.w); if (n && n.noun) add(de, n.arts[0] + " " + n.noun);
      }
      for (const t of L.grammar || []) {
        for (const r of t.rules || []) for (const [d] of r.ex || []) add(de, d.replace(/…/g, " ").replace(/→/g, ". "));
        for (const r of t.table || []) add(de, String(r[2]).replace(/…/g, " ").replace(/→/g, ". "));
        for (const x of t.alltag || []) add(de, x.de);
      }
      for (const q of L.quiz || []) add(de, fullSentence(q));
    }
    for (const d of window.TAEGLICH || []) for (const x of d.s) add(de, x.de);
    for (const L of LESSONS) for (const T of (window.HOEREN || {})[L.id] || []) { T.s.forEach(x => add(de, x.de)); T.q.forEach(q => add(de, q.q)); }
    for (const L of LESSONS) { const E = (window.PRUEFUNG || {})[L.id]; if (!E) continue;
      E.hoeren.s.forEach(x => add(de, x)); E.sprechen.forEach(t => add(de, t.model)); add(de, E.schreiben.model); }
    for (const [, g] of Object.entries(window.GLOSSAR || {})) add(de, g[0]);
    try { for (const { v } of getVerbs()) { add(de, verbLabel(v)); add(de, window.Konjugation.conjugate(v).summary.replace(/ – /g, ", ")); } } catch (e) {}
    ["Guten Tag! Ich lese dir die Wörter und Sätze vor.", "Das ist mein Tempo."].forEach(t => add(de, t));
    return { de: [...de], fa: [...fa] };
  }
  window.KompassDebug = { fullSentence, sayWord, allTexts, cyrb53, studioKey };   // used by automated tests
  if (!LESSONS.length) { app.innerHTML = `<div class="panel empty">Die Inhalte werden gerade erstellt – bitte später noch einmal vorbeischauen.<br><span class="fa">محتوای این بخش در حال آماده‌سازی است.</span></div>`; return; }
  (async () => {
  await loadBuch();
  initChrome();
  loadView(); renderChips();
  const startBtn = document.querySelector(`.modes [data-mode="${store.mode}"]`);
  if (store.mode !== "cards" && startBtn && !startBtn.hidden) setMode(store.mode);
  else restart();
  })();
})();
