/* ==========================================================================
   KINO+ FRAMED.WTF-APP – HAUPTLOGIK (v0.1.0)
   ========================================================================== */

(function () {
  "use strict";

  // Punktestaffelung für die 6 Versuche (Screenshots 1 bis 6)
  const MAIN_POINTS = [1000, 700, 500, 250, 150, 50];
  const STORAGE_KEY = "kino_plus_framed_state_v1";
  const DYNAMIC_ARCHIVE_KEY = "kino_plus_framed_dynamic_archive_v1";

  // Archiv-Daten laden (Basis-Archiv + ggf. automatisch nachgeladene Updates aus localStorage)
  const ARCHIVE = Array.isArray(window.FRAMED_CLASSIC_ARCHIVE) && window.FRAMED_CLASSIC_ARCHIVE.length > 0
    ? window.FRAMED_CLASSIC_ARCHIVE.slice()
    : [{ day: 1, id: 1, title: "The Shawshank Redemption" }];

  // Startdatum von Framed.wtf Classic: 12. März 2022 = Archiv #1
  function getCalendarDayNumber() {
    const startMs = new Date(2022, 2, 12, 0, 0, 0).getTime();
    const todayMs = new Date().setHours(12, 0, 0, 0);
    return Math.max(1, Math.round((todayMs - startMs) / 86400000) + 1);
  }

  function getActiveMaxDay() {
    return Math.min(ARCHIVE.length, getCalendarDayNumber());
  }

  let MAX_DAY = getActiveMaxDay();
  const PRELOADED_META = window.FRAMED_PRELOADED_META || {};
  const GERMAN_MAP = window.GERMAN_MOVIE_MAP || {};

  // App-Zustand
  let appState = {
    currentScreen: "intro",
    currentDay: MAX_DAY,       // Startet immer beim neuesten Archiv (höchste Nummer)
    currentFrameIndex: 0,      // Aktuell angezeigtes Bild (0..5)
    maxUnlockedFrame: 0,       // Höchstes freigeschaltetes Bild (0..5)
    guesses: [],               // Array aus { text, skipped }
    roundState: "playing",     // "playing" | "won" | "gave_up" | "lost"
    bonusSubmitted: false,
    mainScoreEarned: 0,
    imdbBonusEarned: 0,
    yearBonusEarned: 0,
    previousAttemptScore: null, // Merkt sich bei "Wiederholen" das vorherige Ergebnis dieses Films
    currentMovieMeta: null,    // { enTitle, deTitle, origTitle, year, rating, poster }
    savedProgress: {},         // day -> { status, mainScore, imdbBonus, yearBonus, totalScore }
    totalHighscore: 0
  };

  // Alle suchbaren Filme (aus Archiv + Deutsch-Wörterbuch) aufbauen
  const SEARCH_INDEX = [];
  const seenTitles = new Set();

  function normalizeStr(str) {
    if (!str) return "";
    return String(str)
      .toLowerCase()
      .replace(/ä/g, "ae")
      .replace(/ö/g, "oe")
      .replace(/ü/g, "ue")
      .replace(/ß/g, "ss")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function cleanYearSuffix(title) {
    return String(title || "").replace(/\s*\(\d{4}\)\s*$/, "").trim();
  }

  function getKnownGermanAndOrig(enTitle) {
    const clean = cleanYearSuffix(enTitle);
    const pre = PRELOADED_META[enTitle] || PRELOADED_META[clean];
    const gMap = GERMAN_MAP[enTitle] || GERMAN_MAP[clean];

    let de = (gMap && gMap.de) || (pre && pre.deTitle) || clean;
    let orig = (gMap && gMap.orig) || (pre && pre.origTitle) || clean;
    return { de, orig };
  }

  function buildSearchIndex() {
    ARCHIVE.forEach((item) => {
      if (seenTitles.has(item.title)) return;
      seenTitles.add(item.title);
      const { de, orig } = getKnownGermanAndOrig(item.title);
      SEARCH_INDEX.push({
        enTitle: item.title,
        deTitle: de,
        origTitle: orig,
        normEn: normalizeStr(item.title),
        normDe: normalizeStr(de),
        normOrig: normalizeStr(orig),
        rawLower: (item.title + " " + de + " " + orig).toLowerCase()
      });
    });

    Object.keys(GERMAN_MAP).forEach((enTitle) => {
      if (seenTitles.has(enTitle)) return;
      seenTitles.add(enTitle);
      const { de, orig } = getKnownGermanAndOrig(enTitle);
      SEARCH_INDEX.push({
        enTitle: enTitle,
        deTitle: de,
        origTitle: orig,
        normEn: normalizeStr(enTitle),
        normDe: normalizeStr(de),
        normOrig: normalizeStr(orig),
        rawLower: (enTitle + " " + de + " " + orig).toLowerCase()
      });
    });
  }

  function mergeNewArchiveItems(newItems) {
    if (!Array.isArray(newItems) || newItems.length === 0) return false;
    let addedCount = 0;
    const existingDays = new Set(ARCHIVE.map((a) => a.day));

    newItems.forEach((item) => {
      if (item && typeof item.day === "number" && item.title && !existingDays.has(item.day)) {
        ARCHIVE.push({ day: item.day, id: item.id, title: item.title });
        existingDays.add(item.day);
        addedCount++;
      }
    });

    if (addedCount > 0) {
      ARCHIVE.sort((a, b) => a.day - b.day);
      MAX_DAY = getActiveMaxDay();
      buildSearchIndex();
      const maxArchEl = document.getElementById("mode-max-archive");
      if (maxArchEl) maxArchEl.textContent = String(MAX_DAY);
      return true;
    }
    return false;
  }

  function loadCachedDynamicArchive() {
    try {
      const raw = localStorage.getItem(DYNAMIC_ARCHIVE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        mergeNewArchiveItems(parsed);
      }
    } catch (_) {}
  }

  async function syncArchiveInBackground() {
    // 1. Lokaler Server-Sync (/api/sync-archive), falls über node server.js gestartet
    try {
      const res = await fetch("/api/sync-archive");
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.items) && data.items.length > ARCHIVE.length) {
          const extra = data.items.filter((x) => x.day > 1710);
          try {
            localStorage.setItem(DYNAMIC_ARCHIVE_KEY, JSON.stringify(extra));
          } catch (_) {}
          mergeNewArchiveItems(data.items);
          return;
        }
      }
    } catch (_) {}

    // 2. Fallback im reinen Browser-Modus über CORS-Proxy, falls Kalenderdatum > lokales Archiv
    if (getCalendarDayNumber() <= ARCHIVE.length) return;
    try {
      const proxyBase = "https://api.allorigins.win/raw?url=";
      const htmlRes = await fetch(proxyBase + encodeURIComponent("https://framed.wtf/"));
      if (!htmlRes.ok) return;
      const html = await htmlRes.text();
      const m = html.match(/\/_next\/static\/chunks\/pages\/_app-[a-zA-Z0-9]+\.js/);
      if (!m) return;

      const jsRes = await fetch(proxyBase + encodeURIComponent("https://framed.wtf" + m[0]));
      if (!jsRes.ok) return;
      const jsText = await jsRes.text();

      const startMarker = '[{title:"The Shawshank Redemption",id:1}';
      const modStart = jsText.indexOf(startMarker);
      if (modStart === -1) return;
      const modEnd = jsText.indexOf("]}", modStart);
      const slice = modEnd > modStart ? jsText.substring(modStart, modEnd + 1) : jsText.substring(modStart);
      const re = /\{title:"((?:[^"\\]|\\.)*)",id:(\d+)(?:,occurrence:\d+)?\}/g;
      const parsed = [];
      let match;
      let dayNum = 1;
      while ((match = re.exec(slice)) !== null) {
        const cleanTitle = match[1]
          .replace(/\\x([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
          .replace(/\\"/g, '"');
        parsed.push({
          day: dayNum++,
          id: parseInt(match[2], 10),
          title: cleanTitle
        });
      }
      if (parsed.length > ARCHIVE.length) {
        const baseLen = Array.isArray(window.FRAMED_CLASSIC_ARCHIVE) ? window.FRAMED_CLASSIC_ARCHIVE.length : 1710;
        const extra = parsed.filter((x) => x.day > baseLen);
        try {
          localStorage.setItem(DYNAMIC_ARCHIVE_KEY, JSON.stringify(extra));
        } catch (_) {}
        mergeNewArchiveItems(parsed);
      }
    } catch (_) {}
  }

  // Persistenz laden & speichern
  function loadSavedState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          appState.savedProgress = parsed.savedProgress || {};
        }
      }
    } catch (e) {
      console.warn("Konnte Spielstand nicht laden:", e);
    }
    recalculateTotalScore();
  }

  function saveProgressToStorage() {
    recalculateTotalScore();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        savedProgress: appState.savedProgress
      }));
    } catch (e) {
      console.warn("Konnte Spielstand nicht speichern:", e);
    }
    updateScoreDisplays();
  }

  function recalculateTotalScore() {
    let sum = 0;
    let solvedCount = 0;
    Object.values(appState.savedProgress).forEach((entry) => {
      if (entry && typeof entry.totalScore === "number") {
        sum += entry.totalScore;
      }
      if (entry && entry.status === "won") {
        solvedCount++;
      }
    });
    appState.totalHighscore = sum;
    const solvedEl = document.getElementById("home-solved-count");
    if (solvedEl) solvedEl.textContent = String(solvedCount);
  }

  function updateScoreDisplays() {
    const formatted = appState.totalHighscore.toLocaleString("de-DE");
    ["home-total-score", "mode-total-score", "game-total-score"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = formatted;
    });
  }

  // ==========================================================================
  // 1. INTRO-SEQUENZ (Rocket Beans -> Kino+ -> Startbildschirm)
  // ==========================================================================
  let introTimer1 = null;
  let introTimer2 = null;

  function startIntroSequence() {
    clearTimeout(introTimer1);
    clearTimeout(introTimer2);

    showScreen("intro-screen");
    const phaseRbtv = document.getElementById("intro-phase-rbtv");
    const phaseKino = document.getElementById("intro-phase-kino");

    phaseRbtv.classList.remove("fade-out");
    phaseRbtv.classList.add("visible");
    phaseKino.classList.remove("visible", "fade-out");

    // Nach 2,2 Sekunden Wechsel von Rocket Beans Logo zu Kino+ Logo
    introTimer1 = setTimeout(() => {
      phaseRbtv.classList.remove("visible");
      phaseRbtv.classList.add("fade-out");
      phaseKino.classList.add("visible");
    }, 2200);

    // Nach 4,6 Sekunden automatisch auf den Startbildschirm
    introTimer2 = setTimeout(() => {
      skipIntroToHome();
    }, 4600);
  }

  function skipIntroToHome() {
    clearTimeout(introTimer1);
    clearTimeout(introTimer2);
    showScreen("home-screen");
  }

  // ==========================================================================
  // SCREEN NAVIGATION
  // ==========================================================================
  function showScreen(screenId) {
    document.querySelectorAll(".screen").forEach((sec) => {
      sec.classList.toggle("active", sec.id === screenId);
    });
    appState.currentScreen = screenId;
    updateScoreDisplays();
  }

  // ==========================================================================
  // 4. FRAMED CLASSIC SPIEL-LOGIK
  // ==========================================================================
  function getArchiveEntry(dayNum) {
    const clamped = Math.max(1, Math.min(MAX_DAY, dayNum));
    return ARCHIVE[clamped - 1];
  }

  function getFrameImageUrl(entryId, frameIndex) {
    const ext = entryId < 33 ? "jpg" : "jpeg";
    const num = String(frameIndex + 1).padStart(3, "0");
    return `https://framed.wtf/images/${entryId}/${num}.${ext}`;
  }

  let victoryHintTimer = null;
  let victoryCloseTimer = null;

  function resetVictoryPosterOverlay() {
    clearTimeout(victoryHintTimer);
    clearTimeout(victoryCloseTimer);
    const overlay = document.getElementById("victory-poster-overlay");
    const hint = document.getElementById("victory-tap-hint");
    if (overlay) {
      overlay.classList.add("hidden");
      overlay.classList.remove("closing");
    }
    if (hint) {
      hint.classList.remove("visible");
    }
  }

  // Hilfsfunktionen zum Ausblenden bereits erledigter/aufgelöster Filme
  function isDayCompleted(dayNum) {
    return Boolean(appState.savedProgress[dayNum]);
  }

  function getLatestAvailableDay() {
    for (let d = MAX_DAY; d >= 1; d--) {
      if (!isDayCompleted(d)) return d;
    }
    return null;
  }

  function findPrevAvailableDay(fromDay) {
    for (let d = fromDay - 1; d >= 1; d--) {
      if (!isDayCompleted(d)) return d;
    }
    return null;
  }

  function findNextAvailableDay(fromDay) {
    for (let d = fromDay + 1; d <= MAX_DAY; d++) {
      if (!isDayCompleted(d)) return d;
    }
    return null;
  }

  function openVictoryPosterOverlay() {
    const overlay = document.getElementById("victory-poster-overlay");
    const hint = document.getElementById("victory-tap-hint");
    const subEl = document.getElementById("victory-congrats-sub");
    const ptsEl = document.getElementById("victory-points-pill");
    if (!overlay) return;

    clearTimeout(victoryHintTimer);
    clearTimeout(victoryCloseTimer);

    if (subEl) {
      subEl.textContent = `Richtig erraten bei Bild ${appState.maxUnlockedFrame + 1} / 6`;
    }
    if (ptsEl) {
      ptsEl.textContent = `Bisher erreicht: +${appState.mainScoreEarned.toLocaleString("de-DE")} Pkt.`;
    }
    if (hint) {
      hint.classList.remove("visible");
    }

    updateResolutionCardUI();
    overlay.classList.remove("closing", "hidden");

    // Nach 3 Sekunden dezenten Hinweis zum Antippen/Fortfahren einblenden
    victoryHintTimer = setTimeout(() => {
      if (hint) hint.classList.add("visible");
    }, 3000);
  }

  function dismissVictoryPosterOverlay() {
    const overlay = document.getElementById("victory-poster-overlay");
    if (!overlay || overlay.classList.contains("hidden") || overlay.classList.contains("closing")) return;

    clearTimeout(victoryHintTimer);
    overlay.classList.add("closing");
    victoryCloseTimer = setTimeout(() => {
      overlay.classList.add("hidden");
      overlay.classList.remove("closing");
    }, 270);
  }

  function loadArchiveDay(dayNum) {
    resetVictoryPosterOverlay();
    let targetDay = Math.max(1, Math.min(MAX_DAY, dayNum));

    // Bereits erledigte/aufgelöste Filme automatisch überspringen
    if (isDayCompleted(targetDay)) {
      const fallbackDay = findPrevAvailableDay(targetDay) ?? findNextAvailableDay(targetDay);
      if (fallbackDay === null) {
        showScreen("home-screen");
        showToast("Alle verfügbaren Filme wurden bereits aufgelöst! Nutze „Alles zurücksetzen“ für einen Neustart.");
        return;
      }
      targetDay = fallbackDay;
    }

    appState.currentDay = targetDay;
    appState.currentFrameIndex = 0;
    appState.guesses = [];

    const entry = getArchiveEntry(targetDay);
    const { de, orig } = getKnownGermanAndOrig(entry.title);
    const pre = PRELOADED_META[entry.title] || PRELOADED_META[cleanYearSuffix(entry.title)] || {};

    appState.currentMovieMeta = {
      enTitle: entry.title,
      deTitle: pre.deTitle || de,
      origTitle: pre.origTitle || orig,
      year: pre.year || 2000,
      rating: pre.rating || 7.5,
      poster: pre.poster || "",
      imdbId: pre.imdbId || "",
      loadedLive: Boolean(pre.poster && pre.year && pre.rating)
    };

    const searchInput = document.getElementById("movie-search-input");
    if (searchInput) searchInput.value = "";
    hideAutocomplete();

    // Standardwerte für Bonus-Slider zurücksetzen
    const sliderImdb = document.getElementById("slider-imdb");
    const sliderYear = document.getElementById("slider-year");
    if (sliderImdb) sliderImdb.value = "7.5";
    if (sliderYear) sliderYear.value = "2000";
    updateBonusSliderDisplays();

    appState.maxUnlockedFrame = 0;
    appState.roundState = "playing";
    appState.bonusSubmitted = false;
    appState.mainScoreEarned = 0;
    appState.imdbBonusEarned = 0;
    appState.yearBonusEarned = 0;
    appState.previousAttemptScore = null;

    // Im Hintergrund Live-Metadaten nachladen
    ensureMovieMetadataLoaded(entry.title);

    document.getElementById("guessing-panel").classList.remove("hidden");
    document.getElementById("active-round-subbar").classList.remove("hidden");
    document.getElementById("btn-give-up").classList.remove("hidden");
    document.getElementById("resolution-panel").classList.add("hidden");
    document.getElementById("bonus-guess-section").classList.remove("hidden");
    document.getElementById("final-score-section").classList.add("hidden");

    const replayHintEl = document.getElementById("replay-prev-hint");
    if (replayHintEl) {
      replayHintEl.textContent = "";
      replayHintEl.classList.add("hidden");
    }

    renderClassicUI();
  }

  function ensureMovieMetadataLoaded(enTitle) {
    const clean = cleanYearSuffix(enTitle);
    const meta = appState.currentMovieMeta;
    if (!meta || meta.enTitle !== enTitle || meta.loadedLive) return Promise.resolve();
    if (meta.loadingPromise) return meta.loadingPromise;

    meta.loadingPromise = (async () => {
      // 1. Versuch über lokalen Helper-Endpunkt (/api/meta), falls über node server.js gestartet
      try {
        const localRes = await fetch(`/api/meta?title=${encodeURIComponent(enTitle)}`);
        if (localRes.ok) {
          const data = await localRes.json();
          if (data && data.year) {
            Object.assign(meta, data, { loadedLive: true });
            PRELOADED_META[enTitle] = Object.assign({}, meta);
            if (appState.roundState !== "playing") updateResolutionCardUI();
            return;
          }
        }
      } catch (_) {}

      // 2. Direkt im Browser über OMDb + Wikidata abrufen
      try {
        const yearMatch = enTitle.match(/\((\d{4})\)/);
        const yQuery = yearMatch ? `&y=${yearMatch[1]}` : "";
        const omdbRes = await fetch(`https://www.omdbapi.com/?t=${encodeURIComponent(clean)}${yQuery}&apikey=trilogy`);
        if (omdbRes.ok) {
          const omdb = await omdbRes.json();
          if (omdb && omdb.Response === "True") {
            const parsedYear = parseInt(String(omdb.Year).replace(/[^0-9].*$/, ""), 10);
            const parsedRating = parseFloat(omdb.imdbRating);
            if (!isNaN(parsedYear)) meta.year = parsedYear;
            if (!isNaN(parsedRating)) meta.rating = parsedRating;
            if (omdb.Poster && omdb.Poster !== "N/A") meta.poster = omdb.Poster;
            if (omdb.imdbID) meta.imdbId = omdb.imdbID;
            meta.loadedLive = true;
          }
        }

        if (meta.imdbId && (!GERMAN_MAP[enTitle] && !GERMAN_MAP[clean])) {
          const sparql = `SELECT ?deLabel ?origTitle WHERE { ?item wdt:P345 "${meta.imdbId}". OPTIONAL { ?item rdfs:label ?deLabel FILTER(LANG(?deLabel)="de") } OPTIONAL { ?item wdt:P1476 ?origTitle } } LIMIT 1`;
          const wdRes = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`);
          if (wdRes.ok) {
            const wdData = await wdRes.json();
            const b = wdData?.results?.bindings?.[0];
            if (b?.deLabel?.value) meta.deTitle = b.deLabel.value;
            if (b?.origTitle?.value) meta.origTitle = b.origTitle.value;
          }
        }

        PRELOADED_META[enTitle] = Object.assign({}, meta);
        if (appState.roundState !== "playing") updateResolutionCardUI();
      } catch (e) {
        console.warn("Metadaten-Abruf Hinweis:", e);
      }
    })();

    return meta.loadingPromise;
  }

  function renderClassicUI() {
    const entry = getArchiveEntry(appState.currentDay);

    // 1. Obere Archiv-Leiste aktualisieren (springt nur noch zwischen offenen Filmen)
    document.getElementById("current-archive-num").textContent = `#${appState.currentDay}`;
    document.getElementById("btn-archive-prev").disabled = findPrevAvailableDay(appState.currentDay) === null;
    document.getElementById("btn-archive-next").disabled = findNextAvailableDay(appState.currentDay) === null;

    const doneCheck = document.getElementById("archive-done-check");
    if (doneCheck) {
      doneCheck.classList.add("hidden");
    }

    // 2. Szenenbild laden (100% frei ohne Overlays)
    const imgEl = document.getElementById("classic-frame-img");
    const spinner = document.getElementById("frame-loading-spinner");
    const frameUrl = getFrameImageUrl(entry.id, appState.currentFrameIndex);

    if (imgEl.dataset.currentSrc !== frameUrl) {
      spinner.classList.remove("hidden");
      imgEl.dataset.currentSrc = frameUrl;
      imgEl.onload = () => spinner.classList.add("hidden");
      imgEl.onerror = () => spinner.classList.add("hidden");
      imgEl.src = frameUrl;
    }

    // 3. Kompakte Bild-Steuerung unter dem Szenenbild: [◀ Bild]  1 / 6  [Bild ▶]
    const stepInd = document.getElementById("frame-step-indicator");
    if (stepInd) {
      stepInd.textContent = `${appState.currentFrameIndex + 1} / 6`;
    }

    const prevFrameBtn = document.getElementById("btn-prev-frame");
    prevFrameBtn.classList.toggle("invisible-placeholder", appState.currentFrameIndex < 1);

    const nextFrameBtn = document.getElementById("btn-next-frame");
    nextFrameBtn.textContent = "Bild ▶";
    nextFrameBtn.disabled = appState.currentFrameIndex >= 5;

    // 4. Bisherige Fehlversuche rendern
    renderGuessesHistory();
  }

  function renderGuessesHistory() {
    const container = document.getElementById("guesses-history");
    container.innerHTML = "";
    appState.guesses.forEach((g, idx) => {
      const row = document.createElement("div");
      row.className = "guess-history-item" + (g.skipped ? " skipped" : "");
      row.innerHTML = `
        <span><strong>Versuch ${idx + 1}:</strong> ${escapeHtml(g.text)}</span>
        <span>${g.skipped ? "⏭️ Übersprungen" : "❌ Falsch"}</span>
      `;
      container.appendChild(row);
    });
  }

  // Klick auf "Vorheriges Bild" (ab Bild 2 sichtbar)
  function handlePrevFrame() {
    if (appState.currentFrameIndex > 0) {
      appState.currentFrameIndex--;
      renderClassicUI();
    }
  }

  // Klick auf "Nächstes Bild"
  function handleNextFrame() {
    if (appState.roundState !== "playing") {
      if (appState.currentFrameIndex < 5) {
        appState.currentFrameIndex++;
        renderClassicUI();
      }
      return;
    }

    // Falls wir gerade ein älteres, bereits freigeschaltetes Bild anschauen -> kostenlos vorblättern
    if (appState.currentFrameIndex < appState.maxUnlockedFrame) {
      appState.currentFrameIndex++;
      renderClassicUI();
      return;
    }

    // Sonst: Aktuellen Versuch überspringen & nächstes Bild aufdecken
    appState.guesses.push({ text: "Bild weitergeklickt", skipped: true });
    if (appState.maxUnlockedFrame < 5) {
      appState.maxUnlockedFrame++;
      appState.currentFrameIndex = appState.maxUnlockedFrame;
      renderClassicUI();
    } else {
      // Alle 6 Bilder verbraucht -> Auflösen mit 0 Punkten, aber Bonus-Runde spielbar
      finishMainRound("lost", 0);
    }
  }

  // Klick auf "Aufgeben / Auflösen" (schon ab Bild 1 verfügbar)
  function handleGiveUp() {
    if (appState.roundState !== "playing") return;
    finishMainRound("gave_up", 0);
  }

  // Prüfen, ob der eingegebene Filmtitel (Deutsch, Englisch oder Original) stimmt
  function isCorrectMovieGuess(userGuessRaw, targetEnTitle) {
    const guessNorm = normalizeStr(userGuessRaw);
    if (!guessNorm) return false;

    const targetClean = cleanYearSuffix(targetEnTitle);
    const { de, orig } = getKnownGermanAndOrig(targetEnTitle);
    const meta = appState.currentMovieMeta || {};

    const validCandidates = [
      targetEnTitle,
      targetClean,
      de,
      cleanYearSuffix(de),
      orig,
      cleanYearSuffix(orig),
      meta.deTitle || "",
      meta.origTitle || ""
    ];

    for (const cand of validCandidates) {
      const cNorm = normalizeStr(cand);
      if (cNorm && cNorm === guessNorm) return true;
    }

    // Falls der Nutzer z. B. "Die Verurteilten (The Shawshank Redemption)" aus der Vorschlagsliste gewählt hat
    if (selectedSuggestionEnTitle && normalizeStr(selectedSuggestionEnTitle) === normalizeStr(targetEnTitle)) {
      return true;
    }

    return false;
  }

  let selectedSuggestionEnTitle = null;

  function handleSubmitGuess() {
    if (appState.roundState !== "playing") return;
    const input = document.getElementById("movie-search-input");
    const rawText = (input.value || "").trim();

    if (!rawText) {
      showToast("Bitte gib zuerst einen Filmtitel ein (oder klicke auf 'Nächstes Bild').");
      return;
    }

    const entry = getArchiveEntry(appState.currentDay);
    const isCorrect = isCorrectMovieGuess(rawText, entry.title);

    input.value = "";
    document.getElementById("btn-clear-search").classList.add("hidden");
    hideAutocomplete();

    if (isCorrect) {
      const earned = MAIN_POINTS[appState.maxUnlockedFrame] || 50;
      selectedSuggestionEnTitle = null;
      finishMainRound("won", earned);
    } else {
      selectedSuggestionEnTitle = null;
      appState.guesses.push({ text: rawText, skipped: false });

      // Nach falscher Eingabe automatisch zum nächsten Bild schalten!
      if (appState.maxUnlockedFrame < 5) {
        appState.maxUnlockedFrame++;
        appState.currentFrameIndex = appState.maxUnlockedFrame;
        renderClassicUI();
      } else {
        renderClassicUI();
        finishMainRound("lost", 0);
      }
    }
  }

  function finishMainRound(status, mainPoints) {
    appState.roundState = status;
    appState.mainScoreEarned = mainPoints;

    // Sofort als aufgelöst/gespielt speichern, damit der Film auch beim Verlassen vor der Bonusrunde aus dem Pool entfernt ist
    appState.savedProgress[appState.currentDay] = {
      completed: true,
      status: status === "won" ? "won" : "played",
      roundState: status,
      solvedAtFrame: status === "won" ? (appState.maxUnlockedFrame + 1) : null,
      mainScore: mainPoints,
      imdbBonus: 0,
      yearBonus: 0,
      totalScore: mainPoints,
      skippedBonus: true
    };
    saveProgressToStorage();

    // Alle 6 Bilder zum Durchschauen freischalten
    document.getElementById("guessing-panel").classList.add("hidden");
    document.getElementById("active-round-subbar").classList.add("hidden");
    document.getElementById("resolution-panel").classList.remove("hidden");

    const banner = document.getElementById("resolution-status-banner");
    if (status === "won") {
      banner.className = "resolution-banner won";
      banner.textContent = `🎉 Richtig erraten (Bild ${appState.maxUnlockedFrame + 1} / 6) • Bisher: +${mainPoints.toLocaleString("de-DE")} Pkt.`;
      updateResolutionCardUI();
      openVictoryPosterOverlay();
      launchConfetti(180);
    } else if (status === "gave_up") {
      banner.className = "resolution-banner lost";
      banner.textContent = "Film aufgelöst • Bisher: 0 Pkt.";
      updateResolutionCardUI();
    } else {
      banner.className = "resolution-banner lost";
      banner.textContent = "Leider nicht erraten • Bisher: 0 Pkt.";
      updateResolutionCardUI();
    }

    renderClassicUI();
  }

  function formatOriginalAndGermanTitle(meta) {
    const orig = cleanYearSuffix(meta.origTitle || meta.enTitle);
    const de = cleanYearSuffix(meta.deTitle || meta.enTitle);
    const en = cleanYearSuffix(meta.enTitle);

    if (normalizeStr(orig) === normalizeStr(de)) {
      return `${orig} (${de})`;
    }
    if (normalizeStr(orig) !== normalizeStr(en) && normalizeStr(en) !== normalizeStr(de)) {
      return `${orig} (${de} / EN: ${en})`;
    }
    return `${orig} (${de})`;
  }

  function updateResolutionCardUI() {
    const meta = appState.currentMovieMeta || {};
    const entry = getArchiveEntry(appState.currentDay);
    const formattedTitle = formatOriginalAndGermanTitle(meta);
    const fallbackFrame = getFrameImageUrl(entry.id, 0);
    const posterSrc = meta.poster || fallbackFrame;

    // Originaltitel + in Klammern der Deutsche Titel
    const titleEl = document.getElementById("reveal-full-title");
    if (titleEl) titleEl.textContent = formattedTitle;

    // Kleines Filmposter in der Auflösungskarte
    const posterEl = document.getElementById("reveal-poster-img");
    if (posterEl) {
      posterEl.src = posterSrc;
      posterEl.onerror = () => {
        posterEl.src = fallbackFrame;
      };
    }

    // Großes 9:16 Vollbild-Siegerposter + Hintergrund-Aura aktualisieren
    const victoryTitleEl = document.getElementById("victory-movie-title");
    if (victoryTitleEl) victoryTitleEl.textContent = formattedTitle;

    const victoryPosterEl = document.getElementById("victory-poster-img");
    if (victoryPosterEl) {
      victoryPosterEl.src = posterSrc;
      victoryPosterEl.onerror = () => {
        victoryPosterEl.src = fallbackFrame;
      };
    }

    const victoryBackdropEl = document.getElementById("victory-poster-backdrop");
    if (victoryBackdropEl) {
      victoryBackdropEl.style.backgroundImage = `url("${posterSrc}")`;
    }
  }

  // ==========================================================================
  // BONUS-RUNDE (IMDb-Bewertung & Erscheinungsjahr schätzen + Bestätigen-Button)
  // ==========================================================================
  function updateBonusSliderDisplays() {
    const imdbVal = parseFloat(document.getElementById("slider-imdb").value || "7.5");
    const yearVal = parseInt(document.getElementById("slider-year").value || "2000", 10);

    document.getElementById("display-imdb-guess").textContent = imdbVal.toFixed(1).replace(".", ",");
    document.getElementById("display-year-guess").textContent = String(yearVal);
  }

  function adjustImdbSlider(delta) {
    const slider = document.getElementById("slider-imdb");
    let val = Math.round((parseFloat(slider.value) + delta) * 10) / 10;
    val = Math.max(1.0, Math.min(10.0, val));
    slider.value = val.toFixed(1);
    updateBonusSliderDisplays();
  }

  function adjustYearSlider(delta) {
    const slider = document.getElementById("slider-year");
    let val = parseInt(slider.value, 10) + delta;
    val = Math.max(1925, Math.min(2026, val));
    slider.value = String(val);
    updateBonusSliderDisplays();
  }

  function renderFinalScoreDetails(savedRecord) {
    const meta = appState.currentMovieMeta || {};
    const realImdb = Math.round((Number(meta.rating) || 7.5) * 10) / 10;
    const realYear = Number(meta.year) || 2000;

    const mainScore = savedRecord?.mainScore ?? appState.mainScoreEarned ?? 0;
    const imdbBonus = savedRecord?.imdbBonus ?? appState.imdbBonusEarned ?? 0;
    const yearBonus = savedRecord?.yearBonus ?? appState.yearBonusEarned ?? 0;
    const roundTotal = savedRecord?.totalScore ?? (mainScore + imdbBonus + yearBonus);

    document.getElementById("real-imdb-val").textContent = `⭐ ${realImdb.toFixed(1).replace(".", ",")} / 10`;
    document.getElementById("real-year-val").textContent = `📅 ${realYear}`;

    if (savedRecord?.skippedBonus) {
      document.getElementById("guess-imdb-diff").textContent = "Aufgelöst (0 Pkt.)";
      document.getElementById("guess-year-diff").textContent = "Aufgelöst (0 Pkt.)";
    } else if (typeof savedRecord?.guessedImdb === "number" && typeof savedRecord?.guessedYear === "number") {
      const imdbTenthsDiff = Math.round(Math.abs(savedRecord.guessedImdb - realImdb) * 10);
      const yearDiff = Math.abs(savedRecord.guessedYear - realYear);

      document.getElementById("guess-imdb-diff").textContent =
        imdbTenthsDiff === 0
          ? `🎯 Volltreffer (${savedRecord.guessedImdb.toFixed(1).replace(".", ",")})!`
          : `Tipp: ${savedRecord.guessedImdb.toFixed(1).replace(".", ",")} (Abw.: ${(imdbTenthsDiff / 10).toFixed(1).replace(".", ",")})`;

      document.getElementById("guess-year-diff").textContent =
        yearDiff === 0
          ? `🎯 Volltreffer (${savedRecord.guessedYear})!`
          : `Tipp: ${savedRecord.guessedYear} (${yearDiff} ${yearDiff === 1 ? "Jahr" : "Jahre"} daneben)`;
    } else {
      document.getElementById("guess-imdb-diff").textContent = `Bonus: +${imdbBonus.toLocaleString("de-DE")} Pkt.`;
      document.getElementById("guess-year-diff").textContent = `Bonus: +${yearBonus.toLocaleString("de-DE")} Pkt.`;
    }

    document.getElementById("score-main-val").textContent = `+${mainScore.toLocaleString("de-DE")} Pkt.`;
    document.getElementById("score-imdb-val").textContent = `+${imdbBonus.toLocaleString("de-DE")} Pkt.`;
    document.getElementById("score-year-val").textContent = `+${yearBonus.toLocaleString("de-DE")} Pkt.`;
    document.getElementById("score-round-total").textContent = `${roundTotal.toLocaleString("de-DE")} / 2.000 Pkt.`;

    const prevSummaryEl = document.getElementById("prev-attempt-summary");
    if (prevSummaryEl) {
      prevSummaryEl.textContent = "";
      prevSummaryEl.classList.add("hidden");
    }
  }

  async function finalizeBonusAndShowFacts(skippedBonus) {
    if (appState.bonusSubmitted) return;
    appState.bonusSubmitted = true;

    const entry = getArchiveEntry(appState.currentDay);
    await ensureMovieMetadataLoaded(entry.title);
    updateResolutionCardUI();

    const meta = appState.currentMovieMeta || {};
    const realImdb = Math.round((Number(meta.rating) || 7.5) * 10) / 10;
    const realYear = Number(meta.year) || 2000;

    let imdbBonus = 0;
    let yearBonus = 0;
    let guessedImdb = null;
    let guessedYear = null;

    if (!skippedBonus) {
      guessedImdb = Math.round(parseFloat(document.getElementById("slider-imdb").value) * 10) / 10;
      guessedYear = parseInt(document.getElementById("slider-year").value, 10);

      // IMDb: 500 für exakt, -100 je 0,1 Abweichung
      const imdbTenthsDiff = Math.round(Math.abs(guessedImdb - realImdb) * 10);
      imdbBonus = Math.max(0, 500 - imdbTenthsDiff * 100);

      // Jahr: 500 für exakt, -100 je 1 Jahr Abweichung
      const yearDiff = Math.abs(guessedYear - realYear);
      yearBonus = Math.max(0, 500 - yearDiff * 100);
    }

    appState.imdbBonusEarned = imdbBonus;
    appState.yearBonusEarned = yearBonus;

    const roundTotal = appState.mainScoreEarned + imdbBonus + yearBonus;

    // Ergebnis für diesen Film speichern (bei "Wiederholen" wird das alte Ergebnis überschrieben + vorheriger Wert gemerkt)
    const prevScoreToKeep = appState.previousAttemptScore !== null
      ? appState.previousAttemptScore
      : null;

    const newRecord = {
      completed: true,
      status: appState.roundState === "won" ? "won" : "played",
      roundState: appState.roundState,
      solvedAtFrame: appState.roundState === "won" ? (appState.maxUnlockedFrame + 1) : null,
      mainScore: appState.mainScoreEarned,
      imdbBonus: imdbBonus,
      yearBonus: yearBonus,
      totalScore: roundTotal,
      skippedBonus: Boolean(skippedBonus),
      guessedImdb: guessedImdb,
      guessedYear: guessedYear,
      previousTotalScore: prevScoreToKeep
    };

    appState.savedProgress[appState.currentDay] = newRecord;
    saveProgressToStorage();

    // UI umschalten auf Endergebnis & echte Werte
    document.getElementById("bonus-guess-section").classList.add("hidden");
    document.getElementById("final-score-section").classList.remove("hidden");

    renderFinalScoreDetails(newRecord);
    renderClassicUI();

    if (!skippedBonus && (imdbBonus > 0 || yearBonus > 0)) {
      launchConfetti(65);
    }
  }

  function handleConfirmBonusGuess() {
    finalizeBonusAndShowFacts(false);
  }

  function handleSkipBonusGuess() {
    finalizeBonusAndShowFacts(true);
  }

  // ==========================================================================
  // GOOGLE-ÄHNLICHE AUTOVERVOLLSTÄNDIGUNG (DEUTSCH / ENGLISCH / ORIGINALTITEL)
  // ==========================================================================
  let liveSearchDebounce = null;

  function updateAutocompleteSuggestions(queryRaw) {
    const clearBtn = document.getElementById("btn-clear-search");
    clearBtn.classList.toggle("hidden", !queryRaw);

    const qNorm = normalizeStr(queryRaw);
    if (qNorm.length < 2) {
      hideAutocomplete();
      return;
    }

    // 1. Lokale Sofort-Suche über Deutsch, Englisch & Originaltitel
    const matches = [];
    for (let i = 0; i < SEARCH_INDEX.length; i++) {
      const item = SEARCH_INDEX[i];
      let score = 0;
      if (item.normDe.startsWith(qNorm) || item.normEn.startsWith(qNorm) || item.normOrig.startsWith(qNorm)) {
        score = 100;
      } else if (item.normDe.includes(qNorm) || item.normEn.includes(qNorm) || item.normOrig.includes(qNorm)) {
        score = 50;
      }
      if (score > 0) {
        matches.push({ item, score });
      }
    }

    matches.sort((a, b) => b.score - a.score || a.item.deTitle.localeCompare(b.item.deTitle));
    const topMatches = matches.slice(0, 8).map((m) => m.item);

    renderAutocompleteItems(topMatches);

    // 2. Falls der Nutzer einen deutschen Titel tippt, der noch nicht im lokalen Wörterbuch verknüpft ist:
    // Live-Ergänzung über Wikidata (DE -> EN Abgleich)
    clearTimeout(liveSearchDebounce);
    liveSearchDebounce = setTimeout(() => {
      fetchLiveGermanSuggestions(queryRaw, topMatches);
    }, 240);
  }

  async function fetchLiveGermanSuggestions(queryRaw, existingItems) {
    try {
      const url = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(queryRaw)}&language=de&uselang=de&type=item&limit=5&format=json&origin=*`;
      const res = await fetch(url);
      if (!res.ok) return;
      const data = await res.json();
      if (!data.search || !data.search.length) return;

      const ids = data.search.map((s) => s.id).join("|");
      const entUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(ids)}&props=labels&languages=de|en&format=json&origin=*`;
      const entRes = await fetch(entUrl);
      if (!entRes.ok) return;
      const entData = await entRes.json();

      let added = false;
      Object.values(entData.entities || {}).forEach((ent) => {
        const deLbl = ent?.labels?.de?.value;
        const enLbl = ent?.labels?.en?.value;
        if (deLbl && enLbl) {
          const enNorm = normalizeStr(enLbl);
          const foundInArchive = SEARCH_INDEX.find((it) => it.normEn === enNorm || normalizeStr(cleanYearSuffix(it.enTitle)) === enNorm);
          if (foundInArchive) {
            foundInArchive.deTitle = deLbl;
            foundInArchive.normDe = normalizeStr(deLbl);
            GERMAN_MAP[foundInArchive.enTitle] = { de: deLbl, orig: foundInArchive.origTitle };
            if (!existingItems.includes(foundInArchive)) {
              existingItems.unshift(foundInArchive);
              added = true;
            }
          }
        }
      });

      if (added) {
        renderAutocompleteItems(existingItems.slice(0, 8));
      }
    } catch (_) {}
  }

  function renderAutocompleteItems(items) {
    const listEl = document.getElementById("autocomplete-list");
    listEl.innerHTML = "";
    if (!items || items.length === 0) {
      listEl.classList.add("hidden");
      return;
    }

    items.forEach((item) => {
      const li = document.createElement("li");
      li.className = "autocomplete-item";
      li.setAttribute("role", "option");

      const cleanEn = cleanYearSuffix(item.enTitle);
      const cleanDe = cleanYearSuffix(item.deTitle);
      const sameTitle = normalizeStr(cleanEn) === normalizeStr(cleanDe);

      const mainLabel = sameTitle ? item.enTitle : `${cleanDe} (${item.enTitle})`;
      const subLabel = sameTitle
        ? `Original / Englisch: ${item.origTitle}`
        : `DE: ${cleanDe} • Original: ${item.origTitle}`;

      li.innerHTML = `
        <span class="ac-main-title">${escapeHtml(mainLabel)}</span>
        <span class="ac-sub-title">${escapeHtml(subLabel)}</span>
      `;

      li.addEventListener("click", () => {
        const input = document.getElementById("movie-search-input");
        input.value = mainLabel;
        selectedSuggestionEnTitle = item.enTitle;
        hideAutocomplete();
      });

      listEl.appendChild(li);
    });

    listEl.classList.remove("hidden");
  }

  function hideAutocomplete() {
    const listEl = document.getElementById("autocomplete-list");
    if (listEl) listEl.classList.add("hidden");
  }

  // ==========================================================================
  // 5. VOLLBILD-LIGHTBOX MIT GOOGLE-FOTOS-ZOOM (Pinch, Doppeltipp, X & Zurück-Taste)
  // ==========================================================================
  let lbScale = 1;
  let lbTranslateX = 0;
  let lbTranslateY = 0;
  let isDraggingLb = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let initialPinchDistance = null;
  let initialPinchScale = 1;
  let lastTapTime = 0;
  let lightboxHistoryPushed = false;

  function openLightbox() {
    const entry = getArchiveEntry(appState.currentDay);
    const frameUrl = getFrameImageUrl(entry.id, appState.currentFrameIndex);

    const modal = document.getElementById("lightbox-modal");
    const lbImg = document.getElementById("lightbox-img");
    const lbLabel = document.getElementById("lightbox-frame-label");

    lbImg.src = frameUrl;
    lbLabel.textContent = `Archiv #${appState.currentDay} • Bild ${appState.currentFrameIndex + 1} / 6`;

    resetLightboxTransform();
    modal.classList.remove("hidden");

    // History-Eintrag setzen, damit die Android-Zurück-Taste das Vollbild schließt!
    if (!lightboxHistoryPushed) {
      history.pushState({ kinoLightbox: true }, "");
      lightboxHistoryPushed = true;
    }
  }

  function closeLightbox(fromPopState) {
    const modal = document.getElementById("lightbox-modal");
    if (modal.classList.contains("hidden")) return;

    modal.classList.add("hidden");
    if (lightboxHistoryPushed && !fromPopState) {
      lightboxHistoryPushed = false;
      history.back();
    } else {
      lightboxHistoryPushed = false;
    }
  }

  function resetLightboxTransform() {
    lbScale = 1;
    lbTranslateX = 0;
    lbTranslateY = 0;
    applyLightboxTransform();
  }

  function applyLightboxTransform() {
    const lbImg = document.getElementById("lightbox-img");
    const resetBtn = document.getElementById("btn-zoom-reset");
    if (lbScale <= 1.02) {
      lbScale = 1;
      lbTranslateX = 0;
      lbTranslateY = 0;
    }
    lbImg.style.transform = `translate(${lbTranslateX}px, ${lbTranslateY}px) scale(${lbScale})`;
    if (resetBtn) resetBtn.textContent = `${Math.round(lbScale * 100)}%`;
  }

  function setupLightboxGestures() {
    const viewport = document.getElementById("lightbox-viewport");

    // Mausrad-Zoom am PC
    viewport.addEventListener("wheel", (e) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.3 : -0.3;
      lbScale = Math.max(1, Math.min(5, lbScale + delta));
      applyLightboxTransform();
    }, { passive: false });

    // Maus-Ziehen (Panning)
    viewport.addEventListener("mousedown", (e) => {
      if (lbScale <= 1) return;
      isDraggingLb = true;
      dragStartX = e.clientX - lbTranslateX;
      dragStartY = e.clientY - lbTranslateY;
    });

    window.addEventListener("mousemove", (e) => {
      if (!isDraggingLb) return;
      lbTranslateX = e.clientX - dragStartX;
      lbTranslateY = e.clientY - dragStartY;
      applyLightboxTransform();
    });

    window.addEventListener("mouseup", () => {
      isDraggingLb = false;
    });

    // Touch-Gesten (2-Finger Pinch-to-Zoom & 1-Finger Verschieben & Doppeltipp wie Google Fotos)
    viewport.addEventListener("touchstart", (e) => {
      if (e.touches.length === 2) {
        isDraggingLb = false;
        initialPinchDistance = getTouchDistance(e.touches[0], e.touches[1]);
        initialPinchScale = lbScale;
      } else if (e.touches.length === 1) {
        const now = Date.now();
        if (now - lastTapTime < 280) {
          // Doppeltipp zum schnellen Rein-/Rauszoomen
          lbScale = lbScale > 1.2 ? 1 : 2.6;
          lbTranslateX = 0;
          lbTranslateY = 0;
          applyLightboxTransform();
          lastTapTime = 0;
          return;
        }
        lastTapTime = now;

        if (lbScale > 1) {
          isDraggingLb = true;
          dragStartX = e.touches[0].clientX - lbTranslateX;
          dragStartY = e.touches[0].clientY - lbTranslateY;
        }
      }
    }, { passive: true });

    viewport.addEventListener("touchmove", (e) => {
      if (e.touches.length === 2 && initialPinchDistance) {
        e.preventDefault();
        const dist = getTouchDistance(e.touches[0], e.touches[1]);
        const ratio = dist / initialPinchDistance;
        lbScale = Math.max(1, Math.min(5, initialPinchScale * ratio));
        applyLightboxTransform();
      } else if (e.touches.length === 1 && isDraggingLb && lbScale > 1) {
        e.preventDefault();
        lbTranslateX = e.touches[0].clientX - dragStartX;
        lbTranslateY = e.touches[0].clientY - dragStartY;
        applyLightboxTransform();
      }
    }, { passive: false });

    viewport.addEventListener("touchend", () => {
      isDraggingLb = false;
      initialPinchDistance = null;
    });

    // Doppelklick am PC
    viewport.addEventListener("dblclick", () => {
      lbScale = lbScale > 1.2 ? 1 : 2.5;
      lbTranslateX = 0;
      lbTranslateY = 0;
      applyLightboxTransform();
    });

    // Android Hardware/Gesten Zurück-Taste schließt das Vollbild!
    window.addEventListener("popstate", () => {
      const modal = document.getElementById("lightbox-modal");
      if (modal && !modal.classList.contains("hidden")) {
        closeLightbox(true);
      }
    });
  }

  function getTouchDistance(t1, t2) {
    const dx = t1.clientX - t2.clientX;
    const dy = t1.clientY - t2.clientY;
    return Math.hypot(dx, dy);
  }

  // ==========================================================================
  // ARCHIV-AUSWAHL MODAL
  // ==========================================================================
  function openArchivePicker() {
    const modal = document.getElementById("archive-picker-modal");
    const grid = document.getElementById("archive-grid-list");
    const input = document.getElementById("input-jump-archive");
    const latestBtn = document.getElementById("btn-jump-latest");
    input.value = String(appState.currentDay);
    input.max = String(MAX_DAY);
    input.placeholder = `Offene Nr. (1 - ${MAX_DAY})`;
    grid.innerHTML = "";

    const latestOpen = getLatestAvailableDay();
    if (latestBtn) {
      latestBtn.disabled = latestOpen === null;
      latestBtn.textContent = latestOpen ? `Neuestes (#${latestOpen})` : "Alle erledigt";
    }

    // Zeige ausschließlich noch OFFENE (nicht aufgelöste) Filme: neueste 120 offene + älteste 20 offene Klassiker
    const quickDays = [];
    for (let d = MAX_DAY; d >= 1 && quickDays.length < 120; d--) {
      if (!isDayCompleted(d)) quickDays.push(d);
    }
    for (let d = 20; d >= 1; d--) {
      if (!isDayCompleted(d) && !quickDays.includes(d)) quickDays.push(d);
    }

    if (quickDays.length === 0) {
      const emptyMsg = document.createElement("p");
      emptyMsg.style.gridColumn = "1 / -1";
      emptyMsg.style.textAlign = "center";
      emptyMsg.style.color = "var(--text-secondary)";
      emptyMsg.style.padding = "18px 8px";
      emptyMsg.textContent = "Alle verfügbaren Filme wurden bereits aufgelöst!";
      grid.appendChild(emptyMsg);
    } else {
      quickDays.forEach((d) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "archive-grid-btn";
        if (d === appState.currentDay) btn.classList.add("current");
        btn.textContent = `#${d}`;
        btn.addEventListener("click", () => {
          modal.classList.add("hidden");
          loadArchiveDay(d);
        });
        grid.appendChild(btn);
      });
    }

    modal.classList.remove("hidden");
  }

  // ==========================================================================
  // KONFETTI-ANIMATION
  // ==========================================================================
  function launchConfetti(particleCount) {
    const canvas = document.getElementById("confetti-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const colors = ["#e30613", "#f5c518", "#1db954", "#ffffff", "#ff4d58", "#00d2ff"];
    const particles = [];

    const count = particleCount || 90;
    const spreadY = count >= 150 ? 520 : 160;
    const maxFrames = count >= 150 ? 360 : 220;

    for (let i = 0; i < count; i++) {
      particles.push({
        x: Math.random() * canvas.width,
        y: -20 - Math.random() * spreadY,
        w: 7 + Math.random() * 8,
        h: 10 + Math.random() * 11,
        color: colors[Math.floor(Math.random() * colors.length)],
        vx: -3 + Math.random() * 6,
        vy: 3 + Math.random() * 5.5,
        rot: Math.random() * Math.PI * 2,
        vRot: -0.15 + Math.random() * 0.3
      });
    }

    let frame = 0;
    function animateConfetti() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      let active = false;
      particles.forEach((p) => {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.055;
        p.rot += p.vRot;
        if (p.y < canvas.height + 30) active = true;

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      });
      frame++;
      if (active && frame < maxFrames) {
        requestAnimationFrame(animateConfetti);
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    }
    requestAnimationFrame(animateConfetti);
  }

  // ==========================================================================
  // HILFSFUNKTIONEN & EVENT-LISTENER
  // ==========================================================================
  let toastTimeout = null;
  function showToast(msg) {
    const el = document.getElementById("toast-msg");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => {
      el.classList.add("hidden");
    }, 3000);
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function tryLockPortraitOrientation() {
    try {
      if (screen.orientation && typeof screen.orientation.lock === "function") {
        screen.orientation.lock("portrait-primary").catch(() => {});
      }
    } catch (_) {}
  }

  function initApp() {
    tryLockPortraitOrientation();
    document.addEventListener("touchstart", tryLockPortraitOrientation, { once: true, passive: true });
    document.addEventListener("click", tryLockPortraitOrientation, { once: true });

    loadCachedDynamicArchive();
    MAX_DAY = getActiveMaxDay();
    buildSearchIndex();
    loadSavedState();
    updateScoreDisplays();

    // Vollbild-Siegerposter durch Antippen schließen -> zeigt kleine Poster-Karte + IMDb/Jahr darunter
    const victoryOverlay = document.getElementById("victory-poster-overlay");
    if (victoryOverlay) {
      victoryOverlay.addEventListener("click", dismissVictoryPosterOverlay);
      victoryOverlay.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " " || e.key === "Escape") {
          e.preventDefault();
          dismissVictoryPosterOverlay();
        }
      });
    }

    const maxArchEl = document.getElementById("mode-max-archive");
    if (maxArchEl) maxArchEl.textContent = String(MAX_DAY);

    // Zoom der App-Oberfläche (Pinch/Gesture/2-Finger) außerhalb der geöffneten Bild-Lightbox blockieren
    document.addEventListener("touchmove", (e) => {
      if (e.touches && e.touches.length > 1 && !e.target.closest("#lightbox-modal")) {
        e.preventDefault();
      }
    }, { passive: false });
    document.addEventListener("gesturestart", (e) => {
      if (!e.target.closest("#lightbox-modal")) e.preventDefault();
    }, { passive: false });
    document.addEventListener("gesturechange", (e) => {
      if (!e.target.closest("#lightbox-modal")) e.preventDefault();
    }, { passive: false });

    // Im Hintergrund beim Start, bei Rückkehr in die App & im 30-Min-Intervall auf neue Filme prüfen
    syncArchiveInBackground();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        MAX_DAY = getActiveMaxDay();
        syncArchiveInBackground();
      }
    });
    setInterval(() => {
      MAX_DAY = getActiveMaxDay();
      syncArchiveInBackground();
    }, 30 * 60 * 1000);

    // 1. Intro-Skip durch Klick aufs Display
    const introScreen = document.getElementById("intro-screen");
    introScreen.addEventListener("click", skipIntroToHome);
    introScreen.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") skipIntroToHome();
    });

    const btnReplayIntro = document.getElementById("btn-replay-intro");
    if (btnReplayIntro) btnReplayIntro.addEventListener("click", startIntroSequence);

    // 2. Cleaner FRAMED.WTF Startbildschirm -> Direkt in neuesten offenen Classic-Film starten + Alles zurücksetzen
    const btnStartClassic = document.getElementById("btn-start-classic");
    if (btnStartClassic) {
      btnStartClassic.addEventListener("click", () => {
        const nextOpen = getLatestAvailableDay();
        if (nextOpen === null) {
          showToast("Alle verfügbaren Filme wurden bereits aufgelöst! Nutze „Alles zurücksetzen“ für einen Neustart.");
          return;
        }
        showScreen("classic-screen");
        loadArchiveDay(nextOpen);
      });
    }

    const resetModal = document.getElementById("reset-confirm-modal");
    const btnResetAll = document.getElementById("btn-reset-all");
    const btnCancelReset = document.getElementById("btn-cancel-reset");
    const btnConfirmReset = document.getElementById("btn-confirm-reset");

    if (btnResetAll && resetModal) {
      btnResetAll.addEventListener("click", () => {
        resetModal.classList.remove("hidden");
      });
    }
    if (btnCancelReset && resetModal) {
      btnCancelReset.addEventListener("click", () => {
        resetModal.classList.add("hidden");
      });
    }
    if (btnConfirmReset && resetModal) {
      btnConfirmReset.addEventListener("click", () => {
        appState.savedProgress = {};
        saveProgressToStorage();
        resetModal.classList.add("hidden");
        showToast("Alles zurückgesetzt – alle Filme sind wieder verfügbar!");
      });
    }

    // (Vorbereitet für späteren Ausbau: Spiele- & Modus-Auswahl)
    const btnOpenFramed = document.getElementById("btn-open-framed");
    if (btnOpenFramed) {
      btnOpenFramed.addEventListener("click", () => showScreen("mode-screen"));
    }

    document.querySelectorAll(".upcoming-game-card").forEach((btn) => {
      btn.addEventListener("click", () => {
        showToast(`${btn.dataset.upcoming || "Dieses Spiel"} folgt in einer späteren Version!`);
      });
    });

    const btnBackToHome = document.getElementById("btn-back-to-home");
    if (btnBackToHome) {
      btnBackToHome.addEventListener("click", () => showScreen("home-screen"));
    }

    const btnModeClassic = document.getElementById("btn-mode-classic");
    if (btnModeClassic) {
      btnModeClassic.addEventListener("click", () => {
        const nextOpen = getLatestAvailableDay();
        if (nextOpen === null) {
          showToast("Alle verfügbaren Filme wurden bereits aufgelöst!");
          return;
        }
        showScreen("classic-screen");
        loadArchiveDay(nextOpen);
      });
    }

    document.querySelectorAll(".mode-upcoming").forEach((btn) => {
      btn.addEventListener("click", () => {
        showToast(`Modus „${btn.dataset.modeName}“ besprechen & aktivieren wir im nächsten Schritt!`);
      });
    });

    // 4. Classic Topbar & Archiv-Steuerung (blättert ausschließlich durch offene Filme)
    document.getElementById("btn-back-to-modes").addEventListener("click", () => {
      showScreen("home-screen");
    });

    document.getElementById("btn-archive-prev").addEventListener("click", () => {
      const prevOpen = findPrevAvailableDay(appState.currentDay);
      if (prevOpen !== null) loadArchiveDay(prevOpen);
    });

    document.getElementById("btn-archive-next").addEventListener("click", () => {
      const nextOpen = findNextAvailableDay(appState.currentDay);
      if (nextOpen !== null) loadArchiveDay(nextOpen);
    });

    document.getElementById("btn-archive-selector").addEventListener("click", openArchivePicker);
    document.getElementById("btn-close-picker").addEventListener("click", () => {
      document.getElementById("archive-picker-modal").classList.add("hidden");
    });
    document.getElementById("btn-jump-go").addEventListener("click", () => {
      const val = parseInt(document.getElementById("input-jump-archive").value, 10);
      if (!isNaN(val)) {
        const clampedVal = Math.max(1, Math.min(MAX_DAY, val));
        if (isDayCompleted(clampedVal)) {
          showToast(`Archiv #${clampedVal} wurde bereits aufgelöst.`);
          return;
        }
        document.getElementById("archive-picker-modal").classList.add("hidden");
        loadArchiveDay(clampedVal);
      }
    });
    document.getElementById("btn-jump-latest").addEventListener("click", () => {
      const latestOpen = getLatestAvailableDay();
      if (latestOpen !== null) {
        document.getElementById("archive-picker-modal").classList.add("hidden");
        loadArchiveDay(latestOpen);
      }
    });

    // 5. Bild-Steuerung (Vorheriges Bild ab Bild 2 | Nächstes Bild | Aufgeben)
    document.getElementById("btn-prev-frame").addEventListener("click", handlePrevFrame);
    document.getElementById("btn-next-frame").addEventListener("click", handleNextFrame);
    document.getElementById("btn-give-up").addEventListener("click", handleGiveUp);

    // 6. Vollbild-Lightbox öffnen & schließen
    document.getElementById("frame-click-area").addEventListener("click", openLightbox);
    document.getElementById("btn-close-lightbox").addEventListener("click", () => closeLightbox(false));
    document.getElementById("btn-zoom-in").addEventListener("click", () => {
      lbScale = Math.min(5, lbScale + 0.5);
      applyLightboxTransform();
    });
    document.getElementById("btn-zoom-out").addEventListener("click", () => {
      lbScale = Math.max(1, lbScale - 0.5);
      applyLightboxTransform();
    });
    document.getElementById("btn-zoom-reset").addEventListener("click", resetLightboxTransform);
    setupLightboxGestures();

    // 7. Suchfeld & Autocomplete
    const searchInput = document.getElementById("movie-search-input");
    searchInput.addEventListener("input", (e) => {
      selectedSuggestionEnTitle = null;
      updateAutocompleteSuggestions(e.target.value);
    });
    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        handleSubmitGuess();
      }
    });

    document.getElementById("btn-clear-search").addEventListener("click", () => {
      searchInput.value = "";
      selectedSuggestionEnTitle = null;
      document.getElementById("btn-clear-search").classList.add("hidden");
      hideAutocomplete();
      searchInput.focus();
    });

    document.getElementById("btn-submit-guess").addEventListener("click", handleSubmitGuess);

    document.addEventListener("click", (e) => {
      if (!e.target.closest(".autocomplete-container")) {
        hideAutocomplete();
      }
    });

    // 8. Bonus-Runde Schieberegler + Feinjustierung (-0,1 / +0,1 & -1 / +1) + Bestätigen-Button
    document.getElementById("slider-imdb").addEventListener("input", updateBonusSliderDisplays);
    document.getElementById("slider-year").addEventListener("input", updateBonusSliderDisplays);
    document.getElementById("btn-imdb-minus").addEventListener("click", () => adjustImdbSlider(-0.1));
    document.getElementById("btn-imdb-plus").addEventListener("click", () => adjustImdbSlider(0.1));
    document.getElementById("btn-year-minus").addEventListener("click", () => adjustYearSlider(-1));
    document.getElementById("btn-year-plus").addEventListener("click", () => adjustYearSlider(1));
    document.getElementById("btn-confirm-bonus").addEventListener("click", handleConfirmBonusGuess);
    const btnSkipBonus = document.getElementById("btn-skip-bonus");
    if (btnSkipBonus) btnSkipBonus.addEventListener("click", handleSkipBonusGuess);

    // 9. Nach Abschluss einer Runde direkt zum nächsten offenen Film weiterblättern
    const btnPlayNext = document.getElementById("btn-play-next-archive");
    if (btnPlayNext) {
      btnPlayNext.addEventListener("click", () => {
        const nextOpen = findPrevAvailableDay(appState.currentDay) ?? findNextAvailableDay(appState.currentDay);
        if (nextOpen !== null) {
          loadArchiveDay(nextOpen);
        } else {
          showScreen("home-screen");
          showToast("Alle verfügbaren Filme geschafft! 🎉");
        }
      });
    }

    // Service Worker registrieren für PWA-Homescreen-Installation
    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }

    // Intro starten
    startIntroSequence();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initApp);
  } else {
    initApp();
  }
})();
