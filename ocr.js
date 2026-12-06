"use strict";
/* =====================================================================
   Alte, handgeschriebene UNO-Tabellen per Foto einlesen (OCR),
   in einer Tabellenansicht prüfen/korrigieren und als Spiel speichern.
   - KI-Erkennung: Claude (eigener API-Schlüssel, liest Handschrift gut)
   - Offline-Erkennung: Tesseract.js (kostenlos, Handschrift eher schwach)
   - oder ohne Erkennung neben dem Foto abtippen
   Fotos und angefangene Importe liegen in IndexedDB (nicht im Backup).
   ===================================================================== */

const OCR_KEY = "unokasse.ocr";
const SDK_URL = "https://esm.sh/@anthropic-ai/sdk@1.17.0";
const TESS_URL = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
const OCR_MODELS = [
  { id: "claude-opus-5-5", label: "Opus 5.5 – beste Erkennung" },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5 – günstiger" },
  { id: "claude-haiku-5-5", label: "Haiku 5.5 – am günstigsten" },
];

/* ---------------------------- Einstellungen ---------------------------- */
function ocrCfg() {
  const def = { engine: "claude", model: OCR_MODELS[0].id, apiKey: "" };
  try { return { ...def, ...JSON.parse(localStorage.getItem(OCR_KEY) || "{}") }; } catch { return def; }
}
function setOcrCfg(patch) { localStorage.setItem(OCR_KEY, JSON.stringify({ ...ocrCfg(), ...patch })); }

function ocrSettingsCard() {
  const c = ocrCfg();
  return `
    <h3>📷 Texterkennung für alte Zettel</h3>
    <div class="card">
      <p class="small" style="color:#6b6585;margin-top:0">Für „Alte Tabelle einlesen“. Die KI-Erkennung (Claude) liest Handschrift sehr gut,
        braucht aber einen eigenen API-Schlüssel von <b>console.anthropic.com</b> und kostet ein paar Cent pro Foto.
        Das Foto wird dafür an Anthropic geschickt. Der Schlüssel bleibt nur auf diesem Handy und ist nicht im Backup.</p>
      <div class="field"><label for="ocrKey">API-Schlüssel</label>
        <input id="ocrKey" type="password" autocomplete="off" placeholder="sk-ant-…" value="${esc(c.apiKey)}" data-ocr-set="apiKey"></div>
      <div class="field"><label for="ocrModel">Modell</label>
        <select id="ocrModel" data-ocr-set="model">${OCR_MODELS.map((m) => `<option value="${m.id}" ${m.id === c.model ? "selected" : ""}>${m.label}</option>`).join("")}</select></div>
      ${c.apiKey ? `<button class="btn sm" data-act="ocrForgetKey">🗑️ Schlüssel entfernen</button>` : ""}
    </div>`;
}

/* ---------------------------- IndexedDB (Fotos, Entwurf) ---------------------------- */
const idb = (() => {
  let dbp;
  const open = () => (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open("unokasse", 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("photos"); r.result.createObjectStore("kv"); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const run = async (store, mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => res(req?.result);
      t.onerror = () => rej(t.error);
    });
  };
  return {
    get: (s, k) => run(s, "readonly", (st) => st.get(k)),
    set: (s, k, v) => run(s, "readwrite", (st) => st.put(v, k)),
    del: (s, k) => run(s, "readwrite", (st) => st.delete(k)),
    keys: (s) => run(s, "readonly", (st) => st.getAllKeys()),
  };
})();
const photoIds = new Set();
let draftInfo = null; // { savedAt } wenn ein angefangener Import existiert
function ocrInit() {
  idb.keys("photos").then((k) => { k.forEach((id) => photoIds.add(id)); if (ui.gameId && photoIds.has(ui.gameId)) render(); }).catch(() => {});
  idb.get("kv", "draft").then((d) => { draftInfo = d ? { savedAt: d.savedAt } : null; }).catch(() => {});
}
function ocrOnGameDeleted(id) { if (photoIds.delete(id)) idb.del("photos", id).catch(() => {}); }

let draftTimer = null;
function saveDraftSoon() {
  const cur = imp;
  if (!cur || cur.mode !== "new" || (!cur.image && !cur.review)) return;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    if (imp && imp !== cur) return;
    const { abort, cancel, error, ...rest } = cur;
    const d = { ...rest, stage: cur.stage === "busy" ? "photo" : cur.stage, savedAt: Date.now() };
    idb.set("kv", "draft", d).then(() => (draftInfo = { savedAt: d.savedAt })).catch(console.warn);
  }, 400);
}
function dropDraft() { clearTimeout(draftTimer); draftInfo = null; return idb.del("kv", "draft").catch(() => {}); }

/* ---------------------------- Bildverarbeitung ---------------------------- */
const loadImg = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
// Größe, die Claude ohne weiteres Verkleinern verarbeitet (lange Kante ≤ 2576 px, ≤ ~4700 Bild-Tokens à 28×28 px)
function fitDims(w, h, maxEdge = 2576, maxTok = 4700) {
  let s = Math.min(1, maxEdge / Math.max(w, h));
  while (Math.ceil((w * s) / 28) * Math.ceil((h * s) / 28) > maxTok) s *= 0.97;
  return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))];
}
async function fileToDataURL(file) {
  let src = null;
  try { src = await createImageBitmap(file, { imageOrientation: "from-image" }); } catch {}
  if (!src) { const u = URL.createObjectURL(file); try { src = await loadImg(u); } finally { setTimeout(() => URL.revokeObjectURL(u), 1000); } }
  const [w, h] = fitDims(src.width, src.height);
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const x = c.getContext("2d");
  x.fillStyle = "#fff"; x.fillRect(0, 0, w, h);
  x.drawImage(src, 0, 0, w, h);
  return c.toDataURL("image/jpeg", 0.88);
}
async function rotateDataURL(url, dir) {
  const img = await loadImg(url);
  const c = document.createElement("canvas");
  c.width = img.height; c.height = img.width;
  const x = c.getContext("2d");
  x.translate(c.width / 2, c.height / 2); x.rotate((dir * Math.PI) / 2);
  x.drawImage(img, -img.width / 2, -img.height / 2);
  return c.toDataURL("image/jpeg", 0.9);
}
// Für Tesseract: Graustufen + mehr Kontrast
async function preprocessForTess(url) {
  const img = await loadImg(url);
  const c = document.createElement("canvas");
  c.width = img.width; c.height = img.height;
  const x = c.getContext("2d");
  x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height), p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    const v = Math.max(0, Math.min(255, (0.3 * p[i] + 0.59 * p[i + 1] + 0.11 * p[i + 2] - 128) * 1.7 + 150));
    p[i] = p[i + 1] = p[i + 2] = v;
  }
  x.putImageData(d, 0, 0);
  return c;
}
const loadScript = (src) => new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("NETWORK")); document.head.appendChild(s); });

/* ---------------------------- Erkennung: Claude ---------------------------- */
const nullableInt = { anyOf: [{ type: "integer" }, { type: "null" }] };
const OCR_SCHEMA = {
  type: "object", additionalProperties: false, required: ["tables"],
  properties: {
    tables: {
      type: "array",
      items: {
        type: "object", additionalProperties: false,
        required: ["date", "players", "rows", "writtenTotals", "paidEuros", "cumulative", "notes"],
        properties: {
          date: { type: "string" },
          players: { type: "array", items: { type: "string" } },
          rows: {
            type: "array",
            items: {
              type: "object", additionalProperties: false, required: ["cells", "winner"],
              properties: {
                cells: {
                  type: "array",
                  items: { type: "object", additionalProperties: false, required: ["value", "unsure"], properties: { value: nullableInt, unsure: { type: "boolean" } } },
                },
                winner: nullableInt,
              },
            },
          },
          writtenTotals: { type: "array", items: nullableInt },
          paidEuros: { type: "array", items: { anyOf: [{ type: "number" }, { type: "null" }] } },
          cumulative: { type: "boolean" },
          notes: { type: "string" },
        },
      },
    },
  },
};

function ocrPrompt() {
  const names = S.players.map((p) => p.name).join(", ");
  return `This photo shows a handwritten score sheet from UNO card games played by a German family. Usually each column is one player and each row is one round; the cells hold the penalty points a player still had in hand at the end of the round (0 = that player went out / won the round). Transcribe the sheet exactly into the JSON format.

Rules:
- players: the column headers from left to right exactly as written (names, nicknames or initials). If a column has no header, use "".
- rows: one entry per round from top to bottom. cells: one per player column, in the same order as players. value = the integer as written; null if the cell is empty or unreadable. If a number is crossed out and corrected, use the corrected value.
- unsure: true whenever you are not fully confident about a digit (sloppy handwriting, smudges, ambiguous 1/7, 4/9, 5/6, 0/6 …). Be honest – the user will double-check the flagged cells.
- Skip columns that only number the rounds, and skip lines that are not rounds (headers, separators, scribbles).
- If there is a final total/sum line (often underlined, double-lined or labelled Σ, Summe, Gesamt, Total), do not put it into rows; put it into writtenTotals (one value per player column, null where missing). Use an empty array if there is no sum line.
- paidEuros: if money amounts per player are noted (the euros actually paid into the holiday fund, often rounded up, e.g. "1,70 €" or "2€" below a column), give them as numbers in euros (1.7, 2), one per player column, null where none. Empty array if no money amounts are written.
- cumulative: true if the numbers are running totals (each row's values are the previous row's plus the new points, so every column only grows); false if every row holds the points of that round only. Transcribe the numbers as written either way – do not convert.
- winner: 0-based index of the player column that is explicitly marked as round winner in that row (circled, starred, ticked, written "UNO"); otherwise null. Do not infer it from zeros.
- date: if a date for the game is written on the sheet, as YYYY-MM-DD (only when day, month and year are all readable), else "".
- If the photo contains several separate games/tables, return each one as its own entry in tables, in reading order. If there is no score table at all, return an empty tables array.
- notes: short remarks in German about anything the user should know (e.g. "Spalte 3 am Rand abgeschnitten", "Euro-Beträge unter der Tabelle notiert"). Empty string if nothing.
${names ? `\nKnown players in this family (headers may be nicknames or abbreviations of these): ${names}.` : ""}`;
}

async function ocrClaude(dataURL, signal, onProgress) {
  const cfg = ocrCfg();
  if (!cfg.apiKey) throw new Error("NOKEY");
  let Anthropic;
  try { ({ default: Anthropic } = await import(SDK_URL)); } catch { throw new Error("NETWORK"); }
  const client = new Anthropic({ apiKey: cfg.apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
  const params = {
    model: cfg.model,
    max_tokens: 32000,
    output_config: { effort: "high", format: { type: "json_schema", schema: OCR_SCHEMA } },
    messages: [{
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: dataURL.split(",")[1] } },
        { type: "text", text: ocrPrompt() },
      ],
    }],
  };
  // Server-seitiger Fallback bei (seltenen) Fehl-Ablehnungen der Sicherheitsfilter; Haiku hat keinen.
  const withFallback = cfg.model !== "claude-haiku-5-5";
  let stream;
  try {
    stream = withFallback
      ? client.beta.messages.stream({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }, { signal })
      : client.messages.stream(params, { signal });
    let chars = 0;
    stream.on("text", (t) => { chars += t.length; onProgress?.(chars); });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === "refusal") throw new Error("REFUSAL");
    if (msg.stop_reason === "max_tokens") throw new Error("TOOLONG");
    const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    return JSON.parse(text).tables || [];
  } catch (e) {
    if (signal?.aborted) throw new Error("ABORT");
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new Error("BADKEY");
    if (e instanceof Anthropic.RateLimitError) throw new Error("RATELIMIT");
    if (e instanceof Anthropic.BadRequestError) throw new Error("API: " + (e.error?.error?.message || e.message));
    if (e instanceof Anthropic.APIConnectionError) throw new Error("NETWORK");
    if (e instanceof Anthropic.APIError) throw new Error("API: " + e.message);
    throw e;
  }
}

/* ---------------------------- Erkennung: Tesseract (offline) ---------------------------- */
async function ocrTesseract(dataURL, onProgress, setWorker) {
  if (!window.Tesseract) await loadScript(TESS_URL);
  const worker = await Tesseract.createWorker("deu", 1, {
    logger: (m) => { if (m.status === "recognizing text") onProgress?.(m.progress); },
  });
  setWorker?.(worker);
  try {
    await worker.setParameters({ tessedit_pageseg_mode: "6", preserve_interword_spaces: "1" });
    const { data } = await worker.recognize(await preprocessForTess(dataURL));
    return [parseTessLines(data.lines || [])];
  } finally { worker.terminate().catch(() => {}); }
}
function parseTessLines(lines) {
  const toNum = (w) => {
    const raw = w.text.trim();
    const mapped = raw.replace(/[oOD]/g, "0").replace(/[lI|!\]]/g, "1").replace(/[sS]/g, "5").replace(/[zZ]/g, "2").replace(/[bG]/g, "6").replace(/[B]/g, "8").replace(/[gq]/g, "9");
    const digits = mapped.replace(/[^\d]/g, "");
    if (!digits || digits.length > 3 || digits.length < mapped.replace(/[.,:;'"`_\-–—]/g, "").length * 0.6) return null;
    return { value: +digits, unsure: w.confidence < 80 || mapped !== raw };
  };
  let header = null;
  const rows = [];
  for (const ln of lines) {
    const words = (ln.words || []).filter((w) => w.text.trim());
    const nums = words.map(toNum).filter(Boolean);
    const named = words.filter((w) => /[A-Za-zÄÖÜäöüß]{2,}/.test(w.text) && !toNum(w));
    if (!rows.length && !header && named.length >= 2 && nums.length <= 1) { header = named.map((w) => w.text.replace(/[^A-Za-zÄÖÜäöüß.\- ]/g, "")); continue; }
    if (nums.length >= 2) rows.push(nums);
  }
  // Spaltenanzahl: Kopfzeile oder häufigste Zeilenlänge
  const freq = {};
  rows.forEach((r) => (freq[r.length] = (freq[r.length] || 0) + 1));
  const mode = +(Object.entries(freq).sort((a, b) => b[1] - a[1])[0]?.[0] || 0);
  let n = header && header.length >= 2 ? header.length : mode;
  // Rundennummern-Spalte vorne (1, 2, 3 …) entfernen
  const numbered = rows.length >= 3 && rows.filter((r, i) => r[0].value === i + 1).length >= rows.length * 0.6 && mode === n + (header ? 1 : 0);
  if (numbered) { rows.forEach((r) => r.shift()); if (!header) n--; }
  const out = rows.map((r) => {
    const cells = r.slice(0, n);
    while (cells.length < n) cells.push({ value: null, unsure: true });
    if (r.length !== n) cells.forEach((c) => (c.unsure = true));
    return { cells, winner: null };
  });
  // Laufende Summen erkennen: alle Spalten wachsen nur
  const cum = out.length >= 3 && [...Array(n).keys()].every((c) => out.every((r, i) => !i || r.cells[c].value == null || out[i - 1].cells[c].value == null || r.cells[c].value >= out[i - 1].cells[c].value))
    && out[out.length - 1].cells.some((x) => x.value > 150);
  return { date: "", players: header || [], rows: out, writtenTotals: [], paidEuros: [], cumulative: cum, notes: "Offline erkannt – Handschrift wird dabei oft falsch gelesen. Bitte alles mit dem Foto vergleichen." };
}

/* ---------------------------- Zustand ---------------------------- */
let imp = null;
/* imp = { mode: "new"|"edit", gameId?, stage: "photo"|"busy"|"review", image, engine, error,
           tables, ti, review: { date, dateFound, cpp, note, cumulative, cols:[{label,pid,newName}],
           rows:[{v:[str], u:[bool], winner}], written:[num|null]|null, notes }, photoH, zoom } */

function ocrHint(t) {
  const msgs = {
    NOKEY: "Für die KI-Erkennung fehlt noch der API-Schlüssel (siehe unten oder unter Spieler → Einstellungen).",
    BADKEY: "Der API-Schlüssel wurde abgelehnt. Bitte prüfen (Spieler → Einstellungen).",
    RATELIMIT: "Zu viele Anfragen oder kein Guthaben mehr – kurz warten oder Guthaben in der Anthropic-Console prüfen.",
    NETWORK: "Keine Internetverbindung? Für die Erkennung braucht die App kurz Netz.",
    REFUSAL: "Die KI hat das Bild nicht verarbeitet. Versuch es mit einem anderen Ausschnitt oder tippe die Tabelle selbst ab.",
    TOOLONG: "Die Antwort war zu lang – bitte das Foto auf eine Tabelle zuschneiden.",
    EMPTY: "Auf dem Foto wurde keine Tabelle gefunden. Ganze Tabelle gerade und hell fotografieren – oder selbst abtippen.",
  };
  return msgs[t] || (t.startsWith("API: ") ? "Fehler der KI-Schnittstelle: " + esc(t.slice(5)) : "Erkennung fehlgeschlagen: " + esc(t));
}

/* ---------------------------- Öffnen ---------------------------- */
async function openImport() {
  imp = { mode: "new", stage: "photo", image: null, engine: ocrCfg().engine, error: null, tables: [], ti: 0, review: null, photoH: 1, zoom: 1 };
  renderImport();
  if (!draftInfo) {
    try { const d = await idb.get("kv", "draft"); draftInfo = d ? { savedAt: d.savedAt } : null; if (d && imp?.stage === "photo" && !imp.image) renderImport(); } catch {}
  }
}
async function resumeDraft() {
  const d = await idb.get("kv", "draft").catch(() => null);
  if (!d) { draftInfo = null; renderImport(); return; }
  imp = { ...d, mode: "new", error: null };
  renderImport();
}
async function openGameAsTable(gid) {
  const g = game(gid);
  if (!g || g.mode !== "rounds") return;
  const image = photoIds.has(gid) ? await idb.get("photos", gid).catch(() => null) : null;
  imp = {
    mode: "edit", gameId: gid, stage: "review", image, tables: [], ti: 0, photoH: image ? 1 : 0, zoom: 1,
    review: {
      date: g.date, dateFound: true, cpp: g.centsPerPoint, note: g.note || "", cumulative: false, notes: "",
      cols: g.playerIds.map((id) => ({ label: player(id).name, pid: id, newName: "" })),
      rows: g.rounds.map((r) => ({ v: g.playerIds.map((id) => String(+(r.scores[id] ?? 0))), u: g.playerIds.map(() => false), winner: r.winner ? g.playerIds.indexOf(r.winner) : null })),
      written: null,
      paid: g.playerIds.map((id) => (hasPaid(g, id) ? euroInput(g.paid[id]) : "")),
    },
  };
  renderImport();
}
async function openPhotoViewer(gid) {
  const url = await idb.get("photos", gid).catch(() => null);
  if (!url) { toast("Kein Foto gespeichert"); return; }
  openOverlay(`<div class="sheet-head"><button class="icon-btn" data-act="close">✕</button><b>Originalfoto</b><span style="width:44px"></span></div>
    <p class="small muted center" style="margin:0 0 8px">Antippen zum Vergrößern</p>
    <div class="photo-view"><img src="${url}" alt="Foto der Spieltabelle" data-act="photoZoom"></div>`, { full: true });
}

/* ---------------------------- Rendering ---------------------------- */
function renderImport(keepScroll = false) {
  if (!imp) return;
  const prev = keepScroll ? $("#overlayRoot .imp-body")?.scrollTop : 0;
  const head = (title) => `<div class="sheet-head"><button class="icon-btn" data-act="impClose" aria-label="Schließen">✕</button><b>${title}</b><span style="width:44px"></span></div>`;
  let html;
  if (imp.stage === "photo") html = head("Alte Tabelle einlesen") + `<div class="imp-body">${impPhotoHTML()}</div>`;
  else if (imp.stage === "busy") html = head("Tabelle wird gelesen…") + impBusyHTML();
  else html = head(imp.mode === "edit" ? "Als Tabelle bearbeiten" : "Tabelle prüfen") + impReviewHTML();
  const root = $("#overlayRoot");
  if (root.querySelector(".sheet.imp")) root.querySelector(".sheet.imp").innerHTML = html;
  else { openOverlay(html, { full: true }); root.querySelector(".sheet").classList.add("imp"); }
  if (keepScroll && prev) { const b = $("#overlayRoot .imp-body"); if (b) b.scrollTop = prev; }
  if (imp.stage === "review") impUpdateDerived();
}

function impPhotoHTML() {
  const cfg = ocrCfg();
  const resume = imp.mode === "new" && !imp.image && draftInfo ? `
    <div class="card" style="margin-bottom:14px"><b>📝 Angefangener Import</b>
      <p class="small" style="color:#6b6585;margin:4px 0 10px">Gespeichert ${new Date(draftInfo.savedAt).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" })}</p>
      <div class="row"><button class="btn sm green" style="flex:1" data-act="impResume">Fortsetzen</button><button class="btn sm" style="flex:1" data-act="impDropDraft">Verwerfen</button></div></div>` : "";
  const err = imp.error ? `<div class="card imp-err">⚠️ ${ocrHint(imp.error)}</div>` : "";
  const pick = `
    <input type="file" id="impCam" accept="image/*" capture="environment" hidden>
    <input type="file" id="impFile" accept="image/*" hidden>`;
  if (!imp.image) {
    return `${resume}${err}${pick}
      <div class="imp-drop">
        <div class="imp-sheet-art"><i></i><i></i><i></i><i></i></div>
        <p style="margin:8px 0 14px;font-weight:600">Fotografiere einen alten Punktezettel – die App liest die Tabelle aus und du prüfst sie danach in Ruhe.</p>
        <div class="btn-col">
          <button class="btn big yellow" data-act="impPick" data-src="impCam">📷 Foto aufnehmen</button>
          <button class="btn" data-act="impPick" data-src="impFile">🖼️ Aus Galerie wählen</button>
        </div>
      </div>
      <ul class="tips small muted">
        <li>Zettel flach hinlegen, von oben und bei gutem Licht fotografieren.</li>
        <li>Die ganze Tabelle samt Namen ins Bild – möglichst wenig drumherum.</li>
        <li>Pro Foto am besten ein Spiel (mehrere Tabellen gehen auch).</li>
      </ul>
      <button class="btn ghost" style="width:100%;margin-top:6px" data-act="impManual">✍️ Ohne Foto direkt abtippen</button>`;
  }
  const eng = imp.engine;
  return `${err}${pick}
    <div class="imp-preview"><img src="${imp.image}" alt="Gewähltes Foto"></div>
    <div class="row" style="justify-content:center;margin:10px 0 14px">
      <button class="btn sm" data-act="impRotate" data-d="-1" aria-label="Nach links drehen">⟲ Drehen</button>
      <button class="btn sm" data-act="impRotate" data-d="1" aria-label="Nach rechts drehen">Drehen ⟳</button>
      <button class="btn sm" data-act="impPick" data-src="impFile">🖼️ Anderes</button>
    </div>
    <div class="field"><label>Erkennung</label><div class="seg" style="width:100%;grid-auto-columns:1fr">
      <button class="${eng === "claude" ? "on" : ""}" data-act="impEngine" data-e="claude">🤖 KI (Claude)</button>
      <button class="${eng === "tess" ? "on" : ""}" data-act="impEngine" data-e="tess">📴 Offline</button></div></div>
    ${eng === "claude" ? (cfg.apiKey ? `<p class="small muted" style="margin-top:0">Liest auch krakelige Handschrift. Kostet ein paar Cent pro Foto (${esc(OCR_MODELS.find((m) => m.id === cfg.model)?.label || cfg.model)}).</p>` : `
      <div class="field"><label for="impKey">API-Schlüssel von console.anthropic.com</label>
        <input id="impKey" type="password" autocomplete="off" placeholder="sk-ant-…" data-ocr-set="apiKey">
        <span class="small muted">Wird nur auf diesem Handy gespeichert. Das Foto wird zur Erkennung an Anthropic geschickt.</span></div>`)
      : `<p class="small muted" style="margin-top:0">Kostenlos und ohne KI (Tesseract). Handschrift wird dabei aber oft falsch gelesen – danach gut prüfen. Lädt beim ersten Mal ca. 5 MB.</p>`}
    <button class="btn big green" data-act="impRun">🔍 Tabelle erkennen</button>
    <button class="btn ghost" style="width:100%;margin-top:10px" data-act="impManual">✍️ Selbst abtippen (Foto bleibt daneben)</button>`;
}

function impBusyHTML() {
  return `<div class="imp-body"><div class="imp-busy">
    <div class="imp-scan"><img src="${imp.image}" alt=""><div class="beam"></div></div>
    <p style="font-weight:700;font-size:20px;margin:16px 0 4px" id="impBusyMsg">${imp.engine === "claude" ? "Die KI entziffert die Handschrift…" : "Texterkennung läuft…"}</p>
    <p class="small muted" id="impBusySub">${imp.engine === "claude" ? "Dauert meist 20–60 Sekunden." : "Wird vorbereitet…"}</p>
    <button class="btn ghost" data-act="impCancel" style="margin-top:14px">Abbrechen</button>
  </div></div>`;
}

const colPlayerId = (c) => (c.pid && c.pid !== "new" && c.pid !== "skip" ? c.pid : null);
function colTitle(c) {
  if (c.pid === "skip") return `<s>${esc(c.label || "–")}</s>`;
  if (c.pid === "new") return `🆕 ${esc(c.newName || c.label || "?")}`;
  const id = colPlayerId(c);
  if (id) { const p = player(id); return `${p.emoji} ${esc(p.name)}`; }
  return `❓ ${esc(c.label || "?")}`;
}

function impReviewHTML() {
  const r = imp.review, n = r.cols.length, edit = imp.mode === "edit";
  const tabs = imp.tables.length > 1 ? `<div class="seg" style="margin-bottom:10px">${imp.tables.map((_, i) => `<button class="${i === imp.ti ? "on" : ""}" data-act="impTable" data-i="${i}">Tabelle ${i + 1}</button>`).join("")}</div>` : "";
  const photo = imp.image ? `
    <div class="imp-photo-bar row">
      <span class="small" style="font-weight:600">📷 Foto</span>
      <div class="seg mini">${["aus", "klein", "groß"].map((l, i) => `<button class="${imp.photoH === i ? "on" : ""}" data-act="impPhotoH" data-h="${i}">${l}</button>`).join("")}</div>
      <span class="spacer"></span>
      ${imp.photoH ? `<button class="icon-btn sm" data-act="impZoom" data-z="-1" aria-label="Verkleinern">－</button><button class="icon-btn sm" data-act="impZoom" data-z="1" aria-label="Vergrößern">＋</button>` : ""}
    </div>
    ${imp.photoH ? `<div class="imp-photo" style="height:${imp.photoH === 1 ? 26 : 48}vh"><img src="${imp.image}" alt="Foto der Spieltabelle" style="width:${imp.zoom * 100}%"></div>` : ""}` : "";

  const opts = (c) => {
    const used = new Set(r.cols.filter((x) => x !== c).map(colPlayerId).filter(Boolean));
    const ps = [...S.players].sort((a, b) => (a.archived - b.archived) || a.name.localeCompare(b.name));
    return `<option value="" ${!c.pid ? "selected" : ""}>– Spieler wählen –</option>
      ${ps.map((p) => `<option value="${p.id}" ${c.pid === p.id ? "selected" : ""} ${used.has(p.id) ? "disabled" : ""}>${p.emoji} ${esc(p.name)}${p.archived ? " (archiviert)" : ""}</option>`).join("")}
      <option value="new" ${c.pid === "new" ? "selected" : ""}>➕ Neuer Spieler${c.label ? ": " + esc(c.label) : ""}</option>
      <option value="skip" ${c.pid === "skip" ? "selected" : ""}>🚫 Spalte ignorieren</option>`;
  };
  const mapping = r.cols.map((c, i) => `
    <div class="map-line ${!c.pid ? "todo" : ""}">
      <span class="map-ocr">${c.label ? `„${esc(c.label)}“` : `Spalte ${i + 1}`}</span><span class="arrow">→</span>
      <select data-imap="${i}" ${edit ? "disabled" : ""}>${opts(c)}</select>
      ${c.pid === "new" ? `<input data-iname="${i}" value="${esc(c.newName)}" maxlength="20" placeholder="Name">` : ""}
    </div>`).join("");

  const head = r.cols.map((c, i) => `<th class="${c.pid === "skip" ? "skip" : ""}">${colTitle(c)}</th>`).join("");
  const body = r.rows.map((row, ri) => `<tr>
      <td class="rn"><button data-act="impRow" data-r="${ri}" id="rn-${ri}">${ri + 1}</button></td>
      ${r.cols.map((c, ci) => `<td class="${c.pid === "skip" ? "skip" : ""}" id="td-${ri}-${ci}"><input class="cell ${row.u[ci] ? "unsure" : ""}" data-ic data-r="${ri}" data-c="${ci}"
        value="${esc(row.v[ci])}" inputmode="numeric" enterkeyhint="next" autocomplete="off" aria-label="Runde ${ri + 1}, Spalte ${ci + 1}">${r.cumulative ? `<small class="d" id="d-${ri}-${ci}"></small>` : ""}</td>`).join("")}
    </tr>`).join("");

  return `${photo}<div class="imp-body">
    ${tabs}
    ${r.notes ? `<div class="card imp-note">💬 ${esc(r.notes)}</div>` : ""}
    <div class="row">
      <div class="field" style="flex:1.4"><label for="impDate">Datum${r.dateFound ? "" : ' <span class="warn-dot">nicht erkannt</span>'}</label><input type="date" id="impDate" value="${r.date}" data-ifield="date"></div>
      <div class="field" style="flex:1"><label for="impCpp">Cent/Punkt</label><input id="impCpp" type="number" inputmode="decimal" step="0.1" value="${r.cpp}" data-ifield="cpp"></div>
    </div>
    ${edit ? "" : `<h3 style="margin-top:4px">Wer ist welche Spalte?</h3><div class="map-list">${mapping}</div>
    <button class="btn sm ghost" style="margin-top:8px" data-act="impAddCol">➕ Fehlende Spalte</button>`}
    <h3>Was steht in den Feldern?</h3>
    <div class="seg" style="width:100%;grid-auto-columns:1fr">
      <button class="${!r.cumulative ? "on" : ""}" data-act="impCum" data-v="0">Punkte je Runde</button>
      <button class="${r.cumulative ? "on" : ""}" data-act="impCum" data-v="1">Laufende Summe</button></div>
    <h3>Runden <span class="small muted">(Zahl links antippen: Sieger, einfügen, löschen)</span></h3>
    <div class="legend-imp small"><span class="lg unsure"></span> unsicher erkannt <span class="lg win"></span> UNO-Sieger</div>
    <div class="table-wrap"><table class="rounds imp-grid"><thead><tr><th>#</th>${head}</tr></thead>
      <tbody>${body}</tbody><tfoot id="impFoot"></tfoot></table></div>
    <div class="row wrap" style="margin-top:12px">
      <button class="btn sm" data-act="impAddRow">➕ Runde</button>
      <button class="btn sm" data-act="impZeros">Leere Felder = 0</button>
      <button class="btn sm" data-act="impOkAll">✓ Alle als geprüft</button>
    </div>
    <h3>💶 Tatsächlich eingezahlt <span class="small muted">(optional, z. B. aufgerundet)</span></h3>
    <div class="paid-list">${r.cols.map((c, ci) => (c.pid === "skip" ? "" : `<div class="paid-line imp">
      <div class="nm"><b>${colTitle(c)}</b><span class="small">berechnet <span id="ipo-${ci}"></span></span></div>
      <input class="money-in sm" inputmode="decimal" autocomplete="off" placeholder="wie berechnet" data-ipaid="${ci}" value="${esc((r.paid || [])[ci] || "")}"></div>`)).join("")}</div>
    <div class="field" style="margin-top:16px"><label for="impNote">Notiz</label><input id="impNote" value="${esc(r.note)}" data-ifield="note" placeholder="z. B. Sommerurlaub 2019"></div>
    <div id="impIssues"></div>
    <button class="btn big green" data-act="impSave" id="impSaveBtn">💾 Speichern</button>
    ${edit ? "" : `<button class="btn ghost" style="width:100%;margin-top:10px" data-act="impBackToPhoto">🔁 Foto neu erkennen</button>`}
  </div>`;
}

/* ---------------------------- Auswertung der Tabelle ---------------------------- */
function impCalc() {
  const r = imp.review, n = r.cols.length;
  const active = r.cols.map((c) => c.pid !== "skip");
  const raw = r.rows.map((row) => row.v.map((s) => (s === "" ? null : +s)));
  const pts = raw.map((vals, ri) => vals.map((v, ci) => {
    if (v == null) return null;
    if (!r.cumulative) return v;
    let k = ri - 1;
    while (k >= 0 && raw[k][ci] == null) k--;
    return v - (k >= 0 ? raw[k][ci] : 0);
  }));
  const sums = [...Array(n).keys()].map((ci) => pts.reduce((s, row) => s + (row[ci] || 0), 0));
  const autoWin = pts.map((row) => {
    const z = row.map((v, ci) => (active[ci] && v === 0 ? ci : -1)).filter((ci) => ci >= 0);
    return z.length === 1 ? z[0] : null;
  });
  const winner = r.rows.map((row, ri) => (row.winner != null && active[row.winner] ? row.winner : autoWin[ri]));
  let unsure = 0, empty = 0, neg = 0, bad = 0;
  r.rows.forEach((row, ri) => row.v.forEach((s, ci) => {
    if (!active[ci]) return;
    if (row.u[ci]) unsure++;
    if (s === "") empty++;
    else if (!/^\d{1,4}$/.test(s)) bad++;
    else if (pts[ri][ci] < 0) neg++;
  }));
  const mismatch = r.written ? r.written.map((w, ci) => active[ci] && w != null && w !== sums[ci]) : [];
  const ids = r.cols.map(colPlayerId).filter(Boolean);
  const unassigned = r.cols.filter((c) => !c.pid).length;
  const dup = ids.length !== new Set(ids).size;
  const newNames = r.cols.filter((c) => c.pid === "new").map((c) => (c.newName || "").trim());
  const nameMissing = newNames.some((x) => !x);
  const nameClash = newNames.some((x) => x && S.players.some((p) => p.name.toLowerCase() === x.toLowerCase())) || new Set(newNames.map((x) => x.toLowerCase())).size !== newNames.length;
  const nActive = active.filter(Boolean).length;
  const blockers = [];
  if (nActive < 2) blockers.push("Mindestens 2 Spalten müssen Spielern zugeordnet sein.");
  if (unassigned) blockers.push(`${unassigned} Spalte${unassigned > 1 ? "n" : ""} noch keinem Spieler zugeordnet.`);
  if (dup) blockers.push("Ein Spieler ist mehreren Spalten zugeordnet.");
  if (nameMissing) blockers.push("Neuem Spieler fehlt ein Name.");
  if (nameClash) blockers.push("Den Namen eines neuen Spielers gibt es schon – bitte den vorhandenen Spieler wählen.");
  if (!r.rows.length) blockers.push("Keine Runden in der Tabelle.");
  if (empty) blockers.push(`${empty} leere${empty > 1 ? "" : "s"} Feld${empty > 1 ? "er" : ""} – ausfüllen oder „Leere Felder = 0“.`);
  if (bad) blockers.push(`${bad} Feld${bad > 1 ? "er" : ""} mit ungültiger Zahl.`);
  if (neg) blockers.push(`${neg} Feld${neg > 1 ? "er" : ""} kleiner als in der Runde davor – passt nicht zu „Laufende Summe“.`);
  if (!r.date) blockers.push("Bitte ein Datum setzen.");
  const badPaid = r.cols.filter((c, ci) => active[ci] && (r.paid || [])[ci] && parseEuro(r.paid[ci]) == null).length;
  if (badPaid) blockers.push(`${badPaid} ungültige${badPaid > 1 ? "" : "r"} Euro-Betrag bei „Tatsächlich eingezahlt“.`);
  const warns = [];
  if (unsure) warns.push(`${unsure} gelb markierte${unsure > 1 ? "" : "s"} Feld${unsure > 1 ? "er" : ""} bitte mit dem Foto vergleichen.`);
  if (mismatch.some(Boolean)) warns.push(`Summe passt nicht zum Zettel bei: ${r.cols.filter((c, ci) => mismatch[ci]).map((c) => colTitle(c)).join(", ")}.`);
  const noWin = winner.filter((w, ri) => w == null).length;
  if (noWin) warns.push(`${noWin} Runde${noWin > 1 ? "n" : ""} ohne UNO-Sieger.`);
  if (!r.dateFound && imp.mode === "new") warns.push("Datum stand nicht auf dem Zettel – bitte prüfen.");
  return { raw, pts, sums, winner, autoWin, active, mismatch, blockers, warns, nActive };
}

function impUpdateDerived() {
  if (!imp || imp.stage !== "review") return;
  const r = imp.review, k = impCalc();
  r.rows.forEach((row, ri) => {
    const rn = $("#rn-" + ri);
    if (rn) rn.innerHTML = `${ri + 1}${k.winner[ri] != null ? `<i>${r.rows[ri].winner != null ? "🏆" : "🏆"}</i>` : ""}`;
    r.cols.forEach((c, ci) => {
      const td = $(`#td-${ri}-${ci}`);
      if (!td) return;
      td.classList.toggle("win", k.winner[ri] === ci);
      const inp = td.querySelector("input");
      const p = k.pts[ri][ci];
      inp.classList.toggle("neg", p != null && p < 0);
      inp.classList.toggle("bad", row.v[ci] !== "" && !/^\d{1,4}$/.test(row.v[ci]));
      const d = $(`#d-${ri}-${ci}`);
      if (d) d.textContent = p == null ? "" : (p >= 0 ? "+" : "") + p;
    });
  });
  const cpp = +r.cpp || 0;
  r.cols.forEach((c, ci) => { const el = $("#ipo-" + ci); if (el) el.textContent = fmtEUR(k.sums[ci] * cpp); const pi = $(`[data-ipaid="${ci}"]`); if (pi) pi.classList.toggle("bad", !!(r.paid || [])[ci] && parseEuro(r.paid[ci]) == null); });
  $("#impFoot").innerHTML = `
    <tr><td>Σ</td>${r.cols.map((c, ci) => `<td class="${c.pid === "skip" ? "skip" : ""} ${k.mismatch[ci] ? "mism" : ""}">${k.sums[ci]}</td>`).join("")}</tr>
    ${r.written ? `<tr class="written"><td title="Summe auf dem Zettel">✍️</td>${r.cols.map((c, ci) => `<td class="${c.pid === "skip" ? "skip" : ""} ${k.mismatch[ci] ? "mism" : ""}">${r.written[ci] ?? "–"}${k.mismatch[ci] ? " ⚠️" : ""}</td>`).join("")}</tr>` : ""}
    <tr class="eur"><td>€</td>${r.cols.map((c, ci) => `<td class="${c.pid === "skip" ? "skip" : ""}">${fmtEUR(k.sums[ci] * cpp)}</td>`).join("")}</tr>`;
  const total = r.cols.reduce((s, c, ci) => s + (k.active[ci] ? k.sums[ci] : 0), 0) * cpp;
  $("#impIssues").innerHTML = (k.blockers.length || k.warns.length) ? `<div class="card imp-issues">
      ${k.blockers.map((b) => `<div class="blk">⛔ ${b}</div>`).join("")}
      ${k.warns.map((w) => `<div>⚠️ ${w}</div>`).join("")}</div>` : `<div class="card imp-issues ok">✅ Sieht vollständig aus.</div>`;
  const btn = $("#impSaveBtn");
  btn.disabled = k.blockers.length > 0;
  btn.innerHTML = `💾 ${imp.mode === "edit" ? "Änderungen speichern" : "Spiel speichern"} · ${r.rows.length} Rd. · ${fmtEUR(total)}`;
}

/* ---------------------------- Übernahme des Erkennungsergebnisses ---------------------------- */
const normName = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9ß]/g, "");
function lev(a, b) {
  const d = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return d[b.length];
}
function matchPlayer(label, used) {
  const l = normName(label);
  if (!l) return null;
  const cand = S.players.filter((p) => !used.has(p.id));
  const by = (f) => { const m = cand.filter(f); return m.length === 1 ? m[0].id : null; };
  return by((p) => normName(p.name) === l)
    || by((p) => normName(p.name).startsWith(l) || l.startsWith(normName(p.name)))
    || (l.length >= 3 ? by((p) => lev(normName(p.name), l) <= (l.length >= 6 ? 2 : 1)) : null)
    // Spitznamen wie „Lenchen“ → Lena: gleiche ersten 3 Buchstaben, nur wenn eindeutig
    || (l.length >= 3 ? by((p) => normName(p.name).slice(0, 3) === l.slice(0, 3)) : null);
}
function tableToReview(t) {
  const players = (t.players || []).map((s) => String(s || "").trim());
  const rows0 = (t.rows || []).filter((r) => (r.cells || []).some((c) => c && c.value != null));
  const n = Math.max(players.length, ...rows0.map((r) => r.cells.length), 2);
  const used = new Set();
  const cols = [...Array(n).keys()].map((i) => {
    const label = players[i] || "";
    const pid = matchPlayer(label, used);
    if (pid) used.add(pid);
    return { label, pid: pid || (label && /[a-zäöüß]/i.test(label) ? "new" : ""), newName: label.slice(0, 20) };
  });
  const rows = rows0.map((r) => ({
    v: [...Array(n).keys()].map((i) => (r.cells[i]?.value == null ? "" : String(Math.abs(Math.round(r.cells[i].value))))),
    u: [...Array(n).keys()].map((i) => !!(r.cells[i]?.unsure || r.cells[i]?.value == null)),
    winner: Number.isInteger(r.winner) && r.winner >= 0 && r.winner < n ? r.winner : null,
  }));
  const w = Array.isArray(t.writtenTotals) && t.writtenTotals.some((x) => x != null) ? [...Array(n).keys()].map((i) => (t.writtenTotals[i] == null ? null : +t.writtenTotals[i])) : null;
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(t.date || "") && !isNaN(new Date(t.date + "T12:00:00"));
  return { date: dateOk ? t.date : todayISO(), dateFound: dateOk, cpp: S.settings.centsPerPoint, note: "", cumulative: !!t.cumulative, notes: t.notes || "", cols, rows, written: w,
    paid: [...Array(n).keys()].map((i) => (typeof t.paidEuros?.[i] === "number" ? euroInput(Math.round(t.paidEuros[i] * 100)) : "")) };
}
function blankReview() {
  const act = S.players.filter((p) => !p.archived);
  const cols = (act.length >= 2 ? act : [{}, {}]).map((p) => ({ label: p.name || "", pid: p.id || "", newName: p.name || "" }));
  const n = cols.length;
  const rows = [...Array(S.settings.roundsPerGame).keys()].map(() => ({ v: Array(n).fill(""), u: Array(n).fill(false), winner: null }));
  return { date: todayISO(), dateFound: true, cpp: S.settings.centsPerPoint, note: "", cumulative: false, notes: "", cols, rows, written: null, paid: Array(n).fill("") };
}

/* ---------------------------- Ablauf ---------------------------- */
async function impRun() {
  const cfg = ocrCfg();
  if (imp.engine === "claude" && !cfg.apiKey) { imp.error = "NOKEY"; renderImport(); return; }
  setOcrCfg({ engine: imp.engine });
  imp.error = null; imp.stage = "busy";
  const ctl = new AbortController();
  imp.abort = ctl;
  let worker = null;
  imp.cancel = () => { ctl.abort(); worker?.terminate().catch(() => {}); };
  renderImport();
  const sub = (t) => { const e = $("#impBusySub"); if (e && imp?.abort === ctl) e.textContent = t; };
  try {
    const tables = imp.engine === "claude"
      ? await ocrClaude(imp.image, ctl.signal, (ch) => sub(`Schreibt die Tabelle ab… (${ch} Zeichen)`))
      : await ocrTesseract(imp.image, (p) => sub(`Erkenne Text… ${Math.round(p * 100)} %`), (w) => (worker = w));
    if (ctl.signal.aborted || imp?.abort !== ctl) return;
    const usable = tables.filter((t) => (t.rows || []).some((r) => (r.cells || []).some((c) => c && c.value != null)));
    if (!usable.length) throw new Error("EMPTY");
    imp.tables = usable; imp.ti = 0;
    imp.review = tableToReview(usable[0]);
    imp.stage = "review"; imp.abort = null; imp.photoH = 1;
    renderImport(); saveDraftSoon(); buzz([20, 30, 20]); beep(880, 0.08, "triangle");
  } catch (e) {
    if (imp?.abort !== ctl) return;
    imp.abort = null;
    if (ctl.signal.aborted || e.message === "ABORT") { imp.stage = "photo"; renderImport(); return; }
    console.error(e);
    imp.stage = "photo"; imp.error = e.message || String(e); renderImport();
  }
}

async function impSave() {
  const r = imp.review, k = impCalc();
  if (k.blockers.length) { toast(k.blockers[0]); return; }
  if (k.warns.some((w) => w.includes("gelb")) && !(await confirmBox("Noch unsichere Felder", "Es gibt noch gelb markierte Felder. Trotzdem speichern?", "Speichern"))) return;
  if (k.mismatch.some(Boolean) && !(await confirmBox("Summe weicht ab", "Die berechnete Summe passt bei mindestens einem Spieler nicht zur Summe auf dem Zettel. Trotzdem speichern?", "Speichern"))) return;

  // Doppelt nachgetragen? (nur möglich, wenn keine neuen Spieler dabei sind)
  if (imp.mode === "new" && !r.cols.some((c) => c.pid === "new")) {
    const ids = r.cols.map(colPlayerId).filter(Boolean);
    const total = r.cols.reduce((s, c, ci) => s + (k.active[ci] ? k.sums[ci] : 0), 0);
    const twin = S.games.find((x) => x.date === r.date && x.playerIds.length === ids.length && ids.every((id) => x.playerIds.includes(id))
      && Object.values(totals(x)).reduce((a, b) => a + b, 0) === total);
    if (twin && !(await confirmBox("Schon vorhanden?", `Am ${fmtDate(r.date)} gibt es schon ein Spiel mit denselben Spielern und derselben Punktzahl. Trotzdem nochmal speichern?`, "Speichern"))) return;
  }

  const usedEmojis = new Set(S.players.map((p) => p.emoji));
  const pidOf = r.cols.map((c) => {
    if (c.pid === "skip") return null;
    if (c.pid !== "new") return c.pid;
    const np = { id: uid(), createdAt: Date.now(), name: c.newName.trim(), emoji: EMOJIS.find((e) => !usedEmojis.has(e)) || "🦊", color: COLORS[S.players.length % COLORS.length], archived: false };
    usedEmojis.add(np.emoji); S.players.push(np);
    return np.id;
  });
  const cols = pidOf.map((id, ci) => ({ id, ci })).filter((x) => x.id);
  const rounds = r.rows.map((row, ri) => {
    const scores = {};
    cols.forEach(({ id, ci }) => (scores[id] = Math.max(0, k.pts[ri][ci] || 0)));
    const w = k.winner[ri];
    return { scores, winner: w != null && pidOf[w] ? pidOf[w] : null, at: Date.now() };
  });
  const cpp = Math.max(0, +String(r.cpp).replace(",", ".") || 0) || S.settings.centsPerPoint;

  let g;
  if (imp.mode === "edit") {
    g = game(imp.gameId);
    const keepAt = g.rounds;
    g.rounds = rounds.map((x, i) => ({ ...x, at: keepAt[i]?.at || x.at }));
    g.date = r.date; g.centsPerPoint = cpp; g.note = r.note.trim();
    g.plannedRounds = Math.max(g.plannedRounds || 0, rounds.length);
  } else {
    const ids = cols.map((x) => x.id);
    g = { id: uid(), createdAt: Date.now(), date: r.date, playerIds: ids, status: "done", retro: true, source: "photo",
      mode: "rounds", centsPerPoint: cpp, plannedRounds: rounds.length, rounds, note: r.note.trim() };
    S.games.push(g);
    if (imp.image) { idb.set("photos", g.id, imp.image).then(() => { photoIds.add(g.id); if (ui.gameId === g.id) render(); }).catch(console.warn); }
  }
  // Tatsächlich eingezahlt: angegebene Beträge übernehmen, sonst wie berechnet
  const given = cols.filter(({ ci }) => (r.paid || [])[ci] && parseEuro(r.paid[ci]) != null);
  if (given.length) {
    g.paid = {};
    cols.forEach(({ id, ci }) => (g.paid[id] = (r.paid || [])[ci] && parseEuro(r.paid[ci]) != null ? parseEuro(r.paid[ci]) : Math.round(owedCents(g, id))));
    if (g.playerIds.every((id) => Math.abs(g.paid[id] - owedCents(g, id)) < 0.5)) delete g.paid;
  } else delete g.paid;
  save();

  const more = imp.mode === "new" && imp.tables.length > 1;
  if (more) {
    imp.tables.splice(imp.ti, 1);
    imp.ti = Math.min(imp.ti, imp.tables.length - 1);
  }
  const isEdit = imp.mode === "edit";
  ui.tab = "history"; ui.gameId = g.id;
  if (more) {
    imp.review = tableToReview(imp.tables[imp.ti]);
    saveDraftSoon(); render(); renderImport();
    toast(`Spiel gespeichert · <b>${fmtEUR(gameCents(g))}</b> – jetzt die nächste Tabelle 📄`);
    return;
  }
  if (!isEdit) dropDraft();
  imp = null; closeOverlay(); render(); scrollTo(0, 0);
  if (isEdit) toast("Tabelle gespeichert ✅");
  else { toast(`Spiel vom ${fmtDate(g.date)} nachgetragen · <b>${fmtEUR(gameCents(g))}</b> 🐷`); coinRain(12); updateKasse(true); }
}

function impRowMenu(ri) {
  const r = imp.review, k = impCalc();
  const box = document.createElement("div");
  box.className = "overlay";
  box.style.zIndex = 400;
  const chips = r.cols.map((c, ci) => (k.active[ci] ? `<button class="chip ${k.winner[ri] === ci ? "on" : ""}" data-w="${ci}">${colTitle(c)}${k.pts[ri][ci] === 0 ? " · 0" : ""}</button>` : "")).join("");
  box.innerHTML = `<div class="sheet" style="margin:auto 16px;border-radius:24px;border:4px solid var(--ink)">
    <h2 style="margin-top:0">Runde ${ri + 1}</h2>
    <p class="small muted" style="margin:0 0 8px">🏆 Wer hat UNO gemacht?</p>
    <div class="row wrap">${chips}<button class="chip ${r.rows[ri].winner == null ? "" : ""}" data-w="auto">🤖 automatisch (die 0)</button></div>
    <div class="btn-col" style="margin-top:16px">
      <div class="row"><button class="btn sm" style="flex:1" data-m="above">⬆️ Zeile davor</button><button class="btn sm" style="flex:1" data-m="below">⬇️ Zeile danach</button></div>
      <button class="btn sm red" data-m="del">🗑️ Runde löschen</button>
      <button class="btn ghost" data-m="x">Fertig</button></div></div>`;
  box.addEventListener("click", (e) => {
    const b = e.target.closest("[data-w],[data-m]");
    if (!b && e.target !== box) return;
    const n = r.cols.length, blank = () => ({ v: Array(n).fill(""), u: Array(n).fill(false), winner: null });
    if (b?.dataset.w) r.rows[ri].winner = b.dataset.w === "auto" ? null : +b.dataset.w;
    else if (b?.dataset.m === "above") r.rows.splice(ri, 0, blank());
    else if (b?.dataset.m === "below") r.rows.splice(ri + 1, 0, blank());
    else if (b?.dataset.m === "del") r.rows.splice(ri, 1);
    box.remove();
    if (b?.dataset.w) impUpdateDerived(); else if (b?.dataset.m && b.dataset.m !== "x") renderImport(true);
    saveDraftSoon();
  });
  document.body.appendChild(box);
}

async function impClose() {
  if (!imp) return closeOverlay();
  if (imp.stage === "busy") imp.cancel?.();
  if (imp.mode === "edit") {
    if (!(await confirmBox("Bearbeiten beenden?", "Nicht gespeicherte Änderungen gehen verloren.", "Beenden", true))) return;
  } else if (imp.image || imp.review) { saveDraftSoon(); toast("Entwurf gemerkt – später einfach fortsetzen 📝"); }
  imp = null; closeOverlay();
}

/* ---------------------------- Aktionen & Events ---------------------------- */
Object.assign(A, {
  openImport: () => openImport(),
  impClose: () => impClose(),
  impResume: () => resumeDraft(),
  impDropDraft: async () => { if (await confirmBox("Entwurf verwerfen?", "Der angefangene Import wird gelöscht.", "Verwerfen", true)) { await dropDraft(); renderImport(); } },
  impPick: (d) => $("#" + d.src)?.click(),
  impRotate: async (d) => { imp.image = await rotateDataURL(imp.image, +d.d); renderImport(); saveDraftSoon(); },
  impEngine: (d) => { imp.engine = d.e; imp.error = null; renderImport(); },
  impRun: () => impRun(),
  impCancel: () => { imp.cancel?.(); imp.abort = null; imp.stage = "photo"; renderImport(); },
  impManual: () => { imp.review = blankReview(); imp.tables = []; imp.stage = "review"; renderImport(); saveDraftSoon(); },
  impBackToPhoto: async () => { if (await confirmBox("Neu erkennen?", "Deine Korrekturen in der Tabelle gehen dabei verloren.", "Neu erkennen", true)) { imp.stage = "photo"; imp.review = null; renderImport(); saveDraftSoon(); } },
  impTable: async (d) => {
    if (+d.i === imp.ti) return;
    if (!(await confirmBox("Andere Tabelle?", "Korrekturen an dieser Tabelle gehen verloren, wenn du sie nicht vorher speicherst.", "Wechseln"))) return;
    imp.ti = +d.i; imp.review = tableToReview(imp.tables[imp.ti]); renderImport(); saveDraftSoon();
  },
  impPhotoH: (d) => { imp.photoH = +d.h; renderImport(true); },
  impZoom: (d) => { imp.zoom = Math.min(4, Math.max(1, imp.zoom + +d.z * 0.5)); const img = $(".imp-photo img"); if (img) img.style.width = imp.zoom * 100 + "%"; },
  impCum: (d) => { imp.review.cumulative = d.v === "1"; renderImport(true); saveDraftSoon(); },
  impRow: (d) => impRowMenu(+d.r),
  impAddRow: () => { const n = imp.review.cols.length; imp.review.rows.push({ v: Array(n).fill(""), u: Array(n).fill(false), winner: null }); renderImport(true); saveDraftSoon(); setTimeout(() => { const ins = document.querySelectorAll(".imp-grid tbody tr:last-child input"); ins[0]?.focus(); }, 50); },
  impAddCol: () => { const r = imp.review; r.cols.push({ label: "", pid: "", newName: "" }); r.rows.forEach((row) => { row.v.push(""); row.u.push(false); }); if (r.written) r.written.push(null); (r.paid ||= []).push(""); renderImport(true); saveDraftSoon(); },
  impZeros: () => { imp.review.rows.forEach((row) => row.v.forEach((s, ci) => { if (s === "") row.v[ci] = "0"; })); renderImport(true); saveDraftSoon(); },
  impOkAll: () => { imp.review.rows.forEach((row) => row.u.fill(false)); document.querySelectorAll(".imp-grid input.unsure").forEach((i) => i.classList.remove("unsure")); impUpdateDerived(); saveDraftSoon(); },
  impSave: () => impSave(),
  ocrForgetKey: () => { setOcrCfg({ apiKey: "" }); render(); toast("Schlüssel entfernt"); },
  openGameAsTable: (d) => openGameAsTable(d.game),
  showPhoto: (d) => openPhotoViewer(d.game),
  photoZoom: (d, el) => el.classList.toggle("zoomed"),
});

document.addEventListener("input", (e) => {
  const el = e.target;
  if (!imp || imp.stage !== "review") return;
  const r = imp.review;
  if (el.matches("[data-ic]")) {
    const ri = +el.dataset.r, ci = +el.dataset.c;
    const v = el.value.replace(/[^\d]/g, "").slice(0, 4);
    if (v !== el.value) el.value = v;
    r.rows[ri].v[ci] = v;
    r.rows[ri].u[ci] = false;
    el.classList.remove("unsure");
  } else if (el.dataset.ipaid != null) {
    (r.paid ||= [])[+el.dataset.ipaid] = el.value.trim();
  } else if (el.dataset.ifield) {
    r[el.dataset.ifield] = el.value;
    if (el.dataset.ifield === "date") r.dateFound = true;
  } else if (el.dataset.iname != null) {
    r.cols[+el.dataset.iname].newName = el.value;
    const th = document.querySelectorAll(".imp-grid thead th")[+el.dataset.iname + 1];
    if (th) th.innerHTML = colTitle(r.cols[+el.dataset.iname]);
  } else return;
  impUpdateDerived(); saveDraftSoon();
});
document.addEventListener("change", async (e) => {
  const el = e.target;
  if ((el.id === "impCam" || el.id === "impFile") && el.files[0] && imp) {
    const f = el.files[0]; el.value = "";
    try { imp.image = await fileToDataURL(f); imp.error = null; renderImport(); saveDraftSoon(); }
    catch (err) { console.error(err); toast("Das Bild konnte nicht geladen werden 😕"); }
    return;
  }
  if (el.dataset.imap != null && imp) {
    const c = imp.review.cols[+el.dataset.imap];
    c.pid = el.value;
    if (c.pid === "new" && !c.newName) c.newName = c.label;
    renderImport(true); saveDraftSoon();
    return;
  }
  if (el.dataset.ocrSet) {
    setOcrCfg({ [el.dataset.ocrSet]: el.value.trim() });
    if (el.id === "impKey") { if (imp) renderImport(); }
    else { toast("Gespeichert ✅"); if (el.dataset.ocrSet === "apiKey") render(); }
  }
});
// Enter in einem Feld: zum Feld darunter springen (Spalte für Spalte prüfen)
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || !e.target.matches?.("[data-ic]")) return;
  e.preventDefault();
  const ri = +e.target.dataset.r, ci = +e.target.dataset.c;
  const next = $(`[data-ic][data-r="${ri + 1}"][data-c="${ci}"]`) || $(`[data-ic][data-r="0"][data-c="${ci + 1}"]`);
  if (next) { next.focus(); next.select(); } else e.target.blur();
});
// Fokus in ein Feld: Inhalt markieren, damit man direkt überschreiben kann
document.addEventListener("focusin", (e) => { if (e.target.matches?.("[data-ic]")) setTimeout(() => e.target.select?.(), 0); });

ocrInit();
