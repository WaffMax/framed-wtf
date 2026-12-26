// Synchronisiert automatisch alle Classic-Archive von https://framed.wtf
// und reichert die neuesten Filme mit Poster, Erscheinungsjahr, IMDb-Wertung & deutschem Titel an.
const https = require("https");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const TARGET_JS = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.resolve(__dirname, "..", "js", "framed-data.js");

function fetchText(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { "User-Agent": "Mozilla/5.0 KinoPlusFramedUpdater/1.0" } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        const nextUrl = res.headers.location.startsWith("http")
          ? res.headers.location
          : new URL(res.headers.location, url).toString();
        return fetchText(nextUrl).then(resolve).catch(reject);
      }
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve(body));
    }).on("error", reject);
  });
}

async function fetchJson(url) {
  const txt = await fetchText(url);
  return JSON.parse(txt);
}

function loadExistingMeta(filePath) {
  if (!fs.existsSync(filePath)) return {};
  try {
    const code = fs.readFileSync(filePath, "utf8");
    const sandbox = { window: {} };
    vm.runInNewContext(code, sandbox);
    return sandbox.window.FRAMED_PRELOADED_META || {};
  } catch (_) {
    return {};
  }
}

async function fetchMovieMeta(rawTitle) {
  const clean = String(rawTitle || "").replace(/\s*\(\d{4}\)\s*$/, "").trim();
  const slug = clean.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  if (!slug) return null;

  const meta = {
    imdbId: "",
    year: 0,
    rating: 0,
    deTitle: clean,
    poster: "",
    origTitle: clean
  };

  try {
    const sugUrl = `https://v3.sg.media-imdb.com/suggestion/${slug[0]}/${slug}.json`;
    const sug = await fetchJson(sugUrl);
    const list = (sug && sug.d) || [];
    const hit = list.find((x) => x.qid === "movie" || x.q === "feature") || list[0];
    if (hit && hit.id) {
      meta.imdbId = hit.id;
      if (hit.y) meta.year = Number(hit.y);
      if (hit.i && hit.i.imageUrl) meta.poster = hit.i.imageUrl;

      try {
        const omdb = await fetchJson(`https://www.omdbapi.com/?i=${hit.id}&apikey=trilogy`);
        if (omdb && omdb.imdbRating && omdb.imdbRating !== "N/A") {
          const parsedR = parseFloat(omdb.imdbRating);
          if (!isNaN(parsedR)) meta.rating = parsedR;
        }
        if (!meta.poster && omdb && omdb.Poster && omdb.Poster !== "N/A") {
          meta.poster = omdb.Poster;
        }
      } catch (_) {}

      try {
        const sparql = `SELECT ?deLabel ?origTitle WHERE { ?item wdt:P345 "${hit.id}". OPTIONAL { ?item rdfs:label ?deLabel FILTER(LANG(?deLabel)="de") } OPTIONAL { ?item wdt:P1476 ?origTitle } } LIMIT 1`;
        const wd = await fetchJson(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`);
        const b = wd && wd.results && wd.results.bindings && wd.results.bindings[0];
        if (b && b.deLabel && b.deLabel.value) meta.deTitle = b.deLabel.value;
        if (b && b.origTitle && b.origTitle.value) meta.origTitle = b.origTitle.value;
      } catch (_) {}
    }
  } catch (_) {}

  if (!meta.year || !meta.rating) return null;
  return meta;
}

async function main() {
  console.log("Lade aktuelle Classic-Archive von https://framed.wtf ...");
  const html = await fetchText("https://framed.wtf");
  const match = html.match(/src="(\/_next\/static\/chunks\/pages\/_app-[^"]+\.js)"/);
  if (!match) throw new Error("_app.js Chunk auf framed.wtf nicht gefunden");

  const appJs = await fetchText("https://framed.wtf" + match[1]);
  const startMarker = '[{title:"The Shawshank Redemption",id:1}';
  const idxStart = appJs.indexOf(startMarker);
  if (idxStart < 0) throw new Error("Classic-Archiv-Array (The Shawshank Redemption) nicht gefunden");

  const idxEnd = appJs.indexOf("]}", idxStart);
  if (idxEnd < 0) throw new Error("Ende des Classic-Archiv-Arrays nicht gefunden");

  const sec = appJs.substring(idxStart, idxEnd + 1);
  const regex = /\{title:"((?:[^"\\]|\\.)*)",id:(\d+)(?:,occurrence:(\d+))?\}/g;
  const entries = [];
  let m;
  let day = 1;
  while ((m = regex.exec(sec)) !== null) {
    const rawTitle = m[1]
      .replace(/\\x([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\"/g, '"');
    entries.push({
      day: day++,
      id: parseInt(m[2], 10),
      title: rawTitle
    });
  }

  if (entries.length < 1000) {
    throw new Error(`Unerwartet wenige Eintraege gefunden (${entries.length}) – Abbruch.`);
  }

  console.log(`Gefunden: ${entries.length} Classic-Archive.`);
  const existingMeta = loadExistingMeta(TARGET_JS);

  // Neueste 30 Filme automatisch mit Poster, IMDb, Jahr & DE-Titel anreichern, falls noch nicht vorhanden
  const newestSlice = entries.slice(-30);
  let enrichedCount = 0;
  for (const item of newestSlice) {
    if (existingMeta[item.title] && existingMeta[item.title].poster && existingMeta[item.title].rating) {
      continue;
    }
    const meta = await fetchMovieMeta(item.title);
    if (meta) {
      existingMeta[item.title] = meta;
      enrichedCount++;
    }
  }

  console.log(`Neu angereicherte Filme: ${enrichedCount} (Gesamt im Meta-Cache: ${Object.keys(existingMeta).length})`);

  const outContent =
    "// Automatisch generierte Archiv- und Film-Metadaten fuer framed.wtf-App (Kino+ Edition)\n" +
    "window.FRAMED_CLASSIC_ARCHIVE = " + JSON.stringify(entries) + ";\n\n" +
    "window.FRAMED_PRELOADED_META = " + JSON.stringify(existingMeta) + ";\n";

  fs.writeFileSync(TARGET_JS, outContent, "utf8");
  console.log(`Gespeichert nach: ${TARGET_JS}`);
}

main().catch((err) => {
  console.error("Update-Fehler:", err.message || err);
  process.exit(1);
});
