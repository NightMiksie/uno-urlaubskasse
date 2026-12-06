"use strict";
/* =====================================================================
   UNO Urlaubskasse – Punkte zählen, in Euro umrechnen, Statistiken.
   Alle Daten liegen lokal im Browser (localStorage) – Backup per Export.
   ===================================================================== */

const STORE_KEY = "unokasse.v1";
const EMOJIS = ["🦊","🐻","🐼","🐸","🐯","🦁","🐵","🐷","🐙","🦄","🐝","🐢","🦖","🐳","🦉","🐧","👑","😎","🤠","👻","🤖","👽","🎃","🍕","🌮","🍩","⚡","🔥","🌈","⭐","🍀","🎸"];
const COLORS = ["#e8322f","#ffcd1e","#1fa95a","#1d6fe0","#ff8a3d","#b05cf0","#ff6fb5","#2ec4c4","#8bd346","#a0785a"];
const MONTHS = ["Jan","Feb","Mär","Apr","Mai","Jun","Jul","Aug","Sep","Okt","Nov","Dez"];

/* ---------------------------- Store ---------------------------- */
const defaultState = () => ({
  version: 1,
  players: [],
  games: [],
  ledger: [], // Kassenbuch: Monatsbeiträge, Einzahlungen, Entnahmen (kasse.js)
  activeGameId: null,
  settings: { centsPerPoint: 1, roundsPerGame: 30, sound: true, vibrate: true },
});

let S = load();
function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return defaultState();
    const d = JSON.parse(raw);
    const base = defaultState();
    return { ...base, ...d, settings: { ...base.settings, ...(d.settings || {}) } };
  } catch (e) {
    console.error(e);
    return defaultState();
  }
}
function save() { localStorage.setItem(STORE_KEY, JSON.stringify(S)); updateKasse(); }

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = (sel, root = document) => root.querySelector(sel);
const todayISO = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const fmtEUR = (cents) => (cents / 100).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
const fmtNum = (n, d = 1) => n.toLocaleString("de-DE", { maximumFractionDigits: d, minimumFractionDigits: 0 });
const fmtDate = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" });
const player = (id) => S.players.find((p) => p.id === id) || { id, name: "?", emoji: "❓", color: "#999" };
const game = (id) => S.games.find((g) => g.id === id);
const activeGame = () => (S.activeGameId ? game(S.activeGameId) : null);

/* ---------------------------- Game math ---------------------------- */
function roundCount(g) { return g.mode === "totals" ? (g.roundCount || 0) : g.rounds.length; }
function totals(g) {
  const t = {};
  g.playerIds.forEach((id) => (t[id] = 0));
  if (g.mode === "totals") g.playerIds.forEach((id) => (t[id] = +(g.totals?.[id] || 0)));
  else g.rounds.forEach((r) => g.playerIds.forEach((id) => (t[id] += +(r.scores[id] || 0))));
  return t;
}
function unoCounts(g) {
  const u = {};
  g.playerIds.forEach((id) => (u[id] = 0));
  if (g.mode === "totals") g.playerIds.forEach((id) => (u[id] = +(g.unos?.[id] || 0)));
  else g.rounds.forEach((r) => { if (r.winner && r.winner in u) u[r.winner]++; });
  return u;
}
const cents = (points, g) => points * (g ? g.centsPerPoint : S.settings.centsPerPoint);
function gameCents(g) { const t = totals(g); return Object.values(t).reduce((a, b) => a + b, 0) * g.centsPerPoint; }
// Tatsächlich eingezahlt (meist aufgerundet). g.paid = { spielerId: Cent } – fehlt ein Eintrag, gilt der berechnete Betrag.
const owedCents = (g, id) => cents(totals(g)[id] || 0, g);
const hasPaid = (g, id) => g.paid != null && g.paid[id] != null;
const paidCents = (g, id) => (hasPaid(g, id) ? g.paid[id] : owedCents(g, id));
const gamePaidCents = (g) => g.playerIds.reduce((s, id) => s + paidCents(g, id), 0);
function ranking(g) {
  const t = totals(g);
  return [...g.playerIds].sort((a, b) => t[a] - t[b]);
}
function sortedGames() {
  return [...S.games].sort((a, b) => (a.date === b.date ? a.createdAt - b.createdAt : a.date < b.date ? -1 : 1));
}
function kasseTotal() {
  const games = S.games.reduce((s, g) => s + gamePaidCents(g), 0);
  return (S.ledger || []).reduce((s, e) => s + (e.kind === "withdraw" ? -e.cents : e.cents), games);
}

/* ---------------------------- FX: sound, vibration, confetti ---------------------------- */
let audioCtx;
function beep(freq = 600, dur = 0.06, type = "sine", vol = 0.08, delay = 0) {
  if (!S.settings.sound) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime + delay;
    const o = audioCtx.createOscillator(), gn = audioCtx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    gn.gain.setValueAtTime(vol, t); gn.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(gn).connect(audioCtx.destination); o.start(t); o.stop(t + dur + 0.02);
  } catch {}
}
const fanfare = () => [523, 659, 784, 1047].forEach((f, i) => beep(f, 0.18, "triangle", 0.1, i * 0.11));
const sadTrombone = () => [392, 370, 349, 330].forEach((f, i) => beep(f, i === 3 ? 0.5 : 0.25, "sawtooth", 0.05, i * 0.28));
const coinSound = () => { beep(988, 0.08, "square", 0.04); beep(1319, 0.25, "square", 0.04, 0.08); };
const buzz = (p) => { if (S.settings.vibrate && navigator.vibrate) navigator.vibrate(p); };

const fx = { parts: [], running: false };
function confetti(n = 140) {
  const cv = $("#fx"), ctx = cv.getContext("2d");
  cv.width = innerWidth * devicePixelRatio; cv.height = innerHeight * devicePixelRatio;
  const cols = ["#e8322f", "#ffcd1e", "#1fa95a", "#1d6fe0", "#ffffff"];
  for (let i = 0; i < n; i++) {
    fx.parts.push({
      x: innerWidth / 2 + (Math.random() - 0.5) * 80, y: innerHeight * 0.45,
      vx: (Math.random() - 0.5) * 16, vy: -Math.random() * 16 - 6,
      w: 6 + Math.random() * 8, h: 10 + Math.random() * 10, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
      c: cols[(Math.random() * cols.length) | 0], life: 0,
    });
  }
  if (fx.running) return;
  fx.running = true;
  const tick = () => {
    ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    fx.parts = fx.parts.filter((p) => p.y < innerHeight + 40 && p.life < 400);
    for (const p of fx.parts) {
      p.vy += 0.45; p.vx *= 0.985; p.x += p.vx; p.y += p.vy; p.r += p.vr; p.life++;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.life / 6))); ctx.restore();
    }
    if (fx.parts.length) requestAnimationFrame(tick);
    else { fx.running = false; ctx.clearRect(0, 0, innerWidth, innerHeight); }
  };
  requestAnimationFrame(tick);
}
function coinRain(count) {
  count = Math.min(Math.max(count, 3), 28);
  for (let i = 0; i < count; i++) {
    const c = document.createElement("div");
    c.className = "coin";
    c.textContent = Math.random() < 0.8 ? "🪙" : "💶";
    c.style.left = Math.random() * 92 + "vw";
    c.style.animationDuration = 1.2 + Math.random() * 1.2 + "s";
    c.style.animationDelay = Math.random() * 0.6 + "s";
    document.body.appendChild(c);
    setTimeout(() => c.remove(), 3200);
  }
  coinSound();
}
function splash(html, ms = 1500) {
  const d = document.createElement("div");
  d.className = "splash";
  d.innerHTML = `<div class="uno-burst">${html}</div>`;
  document.body.appendChild(d);
  setTimeout(() => d.remove(), ms);
}
function toast(msg) {
  document.querySelectorAll(".toast").forEach((t) => t.remove());
  const t = document.createElement("div");
  t.className = "toast";
  t.innerHTML = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2900);
}
function updateKasse(bump = false) {
  $("#kasseAmount").textContent = fmtEUR(kasseTotal());
  if (bump) { const p = $("#kassePill"); p.classList.remove("bump"); void p.offsetWidth; p.classList.add("bump"); }
}

/* ---------------------------- Quips ---------------------------- */
function quip(points) {
  const pick = (a) => a[(points * 7 + a.length) % a.length];
  if (points === 0) return pick(["Blitzsauber! ✨", "Nichts auf der Hand – Respekt! 😇", "Null. Nada. Niente. 🧘"]);
  if (points < 10) return pick(["Fast nichts – Glück gehabt 🍀", "Kleingeld! 🪙", "Das tut kaum weh 😌"]);
  if (points < 30) return pick(["Geht noch 😅", "Solide Spende 🙂", "Ein Eis für den Urlaub 🍦"]);
  if (points < 60) return pick(["Autsch! 🤕", "Die Kasse freut sich 🐷", "Das ist ein Cocktail am Strand 🍹"]);
  if (points < 100) return pick(["Uiuiui… 😬", "Kartensammler unterwegs 🃏", "Sponsor der Runde! 💸"]);
  return pick(["Heilige Kartenhand! 😱", "Das finanziert den Mietwagen 🚗", "Rekordverdächtig 🏆💀"]);
}

/* ---------------------------- Modal helpers ---------------------------- */
function openOverlay(html, { full = false, onClose } = {}) {
  const root = $("#overlayRoot");
  root.innerHTML = `<div class="overlay" data-act="overlayBg"><div class="sheet ${full ? "full" : ""}" data-stop>${html}</div></div>`;
  root._onClose = onClose;
}
function closeOverlay() {
  const root = $("#overlayRoot");
  const cb = root._onClose;
  root.innerHTML = ""; root._onClose = null;
  wiz = null;
  if (imp) { if (imp.stage === "busy") imp.cancel?.(); saveDraftSoon(); imp = null; } // Foto-Import: Entwurf merken
  if (cb) cb();
}
function confirmBox(title, text, okLabel = "Ja", danger = false) {
  return new Promise((resolve) => {
    const box = document.createElement("div");
    box.className = "overlay";
    box.style.zIndex = 400;
    box.innerHTML = `<div class="sheet" style="margin:auto 16px;border-radius:24px;border:4px solid var(--ink)">
      <h2 style="margin-top:0">${title}</h2><p class="muted">${text}</p>
      <div class="row" style="margin-top:16px"><button class="btn ghost" style="flex:1" data-r="0">Abbrechen</button>
      <button class="btn ${danger ? "red" : "yellow"}" style="flex:1" data-r="1">${okLabel}</button></div></div>`;
    box.addEventListener("click", (e) => {
      const b = e.target.closest("[data-r]");
      if (b || e.target === box) { box.remove(); resolve(b?.dataset.r === "1"); }
    });
    document.body.appendChild(box);
  });
}

/* ---------------------------- UI state & router ---------------------------- */
const ui = { tab: "game", gameId: null, statsYear: "all", chartMode: "game", selected: null };
let wiz = null;

function render() {
  document.querySelectorAll("#tabbar button").forEach((b) => b.classList.toggle("active", b.dataset.tab === ui.tab));
  const v = $("#view");
  const views = { game: viewGame, history: viewHistory, kasse: viewKasse, stats: viewStats, players: viewPlayers };
  v.innerHTML = `<div class="view">${views[ui.tab]()}</div>`;
  updateKasse();
}

/* ---------------------------- View: Spiel ---------------------------- */
function viewGame() {
  const g = activeGame();
  if (!g) return viewNewGame();
  const rc = g.rounds.length, planned = g.plannedRounds;
  const t = totals(g), u = unoCounts(g), order = ranking(g);
  const done = rc >= planned;
  const lastPts = rc ? g.rounds[rc - 1].scores : null;
  const rows = order.map((id, i) => {
    const p = player(id);
    const leader = rc && i === 0, loser = rc && i === order.length - 1 && order.length > 1;
    const unoDots = u[id] ? `<span class="uno-dots">${"🏆".repeat(Math.min(u[id], 5))}${u[id] > 5 ? "+" + (u[id] - 5) : ""}</span>` : "";
    return `<div class="score-row ${leader ? "leader" : ""} ${loser ? "loser" : ""}">
      <div class="place">${leader ? "👑" : loser ? "💸" : i + 1}</div>
      <div class="avatar" style="background:${p.color}">${p.emoji}</div>
      <div><div class="name">${esc(p.name)}${unoDots}</div>
        <div class="sub">${t[id]} Punkte${lastPts ? ` · letzte Runde ${lastPts[id] ?? 0}` : ""}</div></div>
      <div class="money">${fmtEUR(cents(t[id], g))}</div></div>`;
  }).join("");
  return `
    <div class="game-head">
      <div><div class="round-badge">${fmtDate(g.date)}</div>
        <div class="round-big">Runde ${Math.min(rc + (done ? 0 : 1), Math.max(planned, rc))}<small> / ${planned}</small></div></div>
      <div style="text-align:right"><div class="round-badge">Topf dieses Spiel</div>
        <div style="font-size:24px;font-weight:700;color:var(--yellow)">${fmtEUR(gameCents(g))}</div></div>
    </div>
    <div class="progress"><div style="width:${Math.min(100, (rc / planned) * 100)}%"></div></div>
    ${done ? `
      <div class="card wait-card"><div class="dealer">🏁</div><h3 style="margin:6px 0">Alle ${planned} Runden gespielt!</h3>
      <p class="small" style="color:#6b6585">Zeit abzurechnen – oder spielt einfach weiter.</p>
      <div class="btn-col"><button class="btn big green" data-act="finishGame">🏆 Spiel abschließen</button>
      <button class="btn" data-act="newRound">➕ Trotzdem noch eine Runde</button></div></div>` : `
      <div class="card wait-card">
        <div class="dealer">${rc ? "🤲🃏" : "🃏"}</div>
        <p style="margin:6px 0 14px;font-weight:600">${rc ? "Viel Glück! Ich warte, bis ihr fertig seid…" : "Karten mischen, austeilen, los geht's!"}</p>
        <button class="btn big red pulse" data-act="newRound">Runde ${rc + 1} vorbei – Punkte eintragen</button>
      </div>`}
    <h3>Zwischenstand</h3>
    <div class="scoreboard">${rows}</div>
    ${rc ? `<h3>Rundentabelle <span class="small muted">(antippen zum Ändern)</span></h3>${roundsTable(g)}
      <h3>Verlauf</h3><div class="card chart">${lineChart(g.playerIds.map((id) => {
        let acc = 0; return { id, values: [0, ...g.rounds.map((r) => (acc += +(r.scores[id] || 0)))] };
      }), { xLabel: (i) => (i ? "R" + i : ""), yFmt: (v) => v + "" })}${legend(g.playerIds)}</div>` : ""}
    <div class="row" style="margin-top:18px">
      <button class="btn ghost sm" style="flex:1" data-act="abortGame">🗑️ Spiel verwerfen</button>
      ${rc && !done ? `<button class="btn ghost sm" style="flex:1" data-act="finishGame">🏁 Vorzeitig beenden</button>` : ""}
    </div>`;
}

function roundsTable(g) {
  const t = totals(g);
  const head = g.playerIds.map((id) => { const p = player(id); return `<th>${p.emoji} ${esc(p.name)}</th>`; }).join("");
  const body = g.rounds.map((r, i) => `<tr class="clickable" data-act="editRound" data-game="${g.id}" data-round="${i}"><td>${i + 1}</td>${g.playerIds.map((id) => {
    const v = +(r.scores[id] ?? 0);
    return `<td class="${r.winner === id ? "win" : ""} ${v >= 50 ? "ouch" : ""}">${v}</td>`;
  }).join("")}</tr>`).join("");
  return `<div class="table-wrap"><table class="rounds"><thead><tr><th>#</th>${head}</tr></thead><tbody>${body}</tbody>
    <tfoot><tr><td>Σ</td>${g.playerIds.map((id) => `<td>${t[id]}</td>`).join("")}</tr>
    <tr class="eur"><td>€</td>${g.playerIds.map((id) => `<td>${fmtEUR(cents(t[id], g))}</td>`).join("")}</tr></tfoot></table></div>`;
}

function viewNewGame() {
  const active = S.players.filter((p) => !p.archived);
  if (!ui.selected) {
    const last = sortedGames().pop();
    ui.selected = last ? last.playerIds.filter((id) => active.some((p) => p.id === id)) : active.map((p) => p.id);
  }
  const chips = active.map((p) => {
    const idx = ui.selected.indexOf(p.id);
    return `<button class="chip ${idx >= 0 ? "on" : ""}" data-act="toggleSel" data-id="${p.id}">
      <span class="avatar sm" style="background:${p.color}">${p.emoji}</span>${esc(p.name)}${idx >= 0 ? `<span class="order">${idx + 1}</span>` : ""}</button>`;
  }).join("");
  return `
    <div class="hero">
      <div class="card-fan" data-act="fanTap"><div class="fc"><span>U</span></div><div class="fc"><span>N</span></div><div class="fc"><span>O</span></div><div class="fc"><span>€</span></div></div>
      <h2 style="margin-bottom:4px">Neues Spiel starten</h2>
      <p class="muted" style="margin:0">${S.settings.roundsPerGame} Runden · 1 Punkt = ${fmtNum(S.settings.centsPerPoint, 2)} Cent</p>
    </div>
    ${active.length ? `
      <h3>Wer spielt mit? <span class="small muted">(Reihenfolge = Eingabe-Reihenfolge)</span></h3>
      <div class="row wrap">${chips}</div>
      <div class="field" style="margin-top:16px"><label for="ngDate">Datum</label><input type="date" id="ngDate" value="${todayISO()}"></div>
      <button class="btn big red" data-act="startGame" ${ui.selected.length < 2 ? "disabled" : ""}>🃏 Los geht's!</button>
      ${ui.selected.length < 2 ? `<p class="small muted center">Mindestens 2 Spieler auswählen.</p>` : ""}` : `
      <div class="empty"><span class="big-emoji">👥</span>Noch keine Spieler angelegt.</div>
      <button class="btn big yellow" data-act="addPlayer">➕ Ersten Spieler anlegen</button>`}
    ${contribReminder()}
    <h3>Mehr</h3>
    <div class="btn-col">
      <button class="btn" data-act="openImport">📷 Alte Tabelle vom Foto einlesen</button>
      <button class="btn" data-act="openBackfill">📝 Altes Spiel von Hand nachtragen</button>
      ${active.length ? `<button class="btn" data-act="addPlayer">➕ Spieler hinzufügen</button>` : ""}
    </div>`;
}

/* ---------------------------- Round wizard ---------------------------- */
function openWizard(gameId, roundIndex = null) {
  const g = game(gameId);
  const existing = roundIndex != null ? g.rounds[roundIndex] : null;
  const values = {};
  g.playerIds.forEach((id) => (values[id] = existing ? String(existing.scores[id] ?? 0) : ""));
  const base = {}, buf = {};
  g.playerIds.forEach((id) => { base[id] = 0; buf[id] = values[id]; });
  wiz = { gameId, roundIndex, values, base, buf, winner: existing ? existing.winner || null : null, step: existing ? g.playerIds.length : 0, fresh: true };
  openOverlay("", { full: true });
  renderWizard();
}

function renderWizard() {
  const g = game(wiz.gameId), ids = g.playerIds, n = ids.length;
  const sheet = $("#overlayRoot .sheet");
  const roundNo = wiz.roundIndex != null ? wiz.roundIndex + 1 : g.rounds.length + 1;
  const steps = ids.map((id, i) => `<i class="${i < wiz.step ? "done" : i === wiz.step ? "cur" : ""}"></i>`).join("") + `<i class="${wiz.step === n ? "cur" : ""}"></i>`;
  let body;
  if (wiz.step < n) {
    const id = ids[wiz.step], p = player(id), val = wiz.values[id];
    const isWin = wiz.winner === id;
    body = `
      <div class="wiz-player">
        <div class="avatar xl" style="background:${p.color}" ${wiz.fresh ? "" : 'data-noanim'}>${p.emoji}</div>
        <div class="wiz-q">Wie viele Punkte hat <b>${esc(p.name)}</b> noch auf der Hand?</div>
      </div>
      <div class="display ${isWin ? "uno" : ""}" id="disp">${val === "" ? "?" : val}</div>
      <div class="display-eur" id="dispEur">${eurLine(id)}</div>
      <div class="quip" id="quip">${val === "" ? "&nbsp;" : isWin ? "🎉 Hat UNO gemacht und gewonnen!" : quip(+val)}</div>
      <button class="uno-btn ${isWin ? "on" : ""}" data-act="wizUno">${isWin ? "✅ UNO! Hat gewonnen" : "🎉 UNO gemacht (Sieger · 0)"}</button>
      <div class="quick"><button data-act="wizAdd" data-v="20">+20 Aktionskarte</button><button data-act="wizAdd" data-v="50">+50 Schwarze Karte</button></div>
      <div class="keypad">
        ${[1,2,3,4,5,6,7,8,9].map((d) => `<button data-act="wizKey" data-k="${d}">${d}</button>`).join("")}
        <button class="fn" data-act="wizClear" aria-label="Alles löschen">C</button>
        <button data-act="wizKey" data-k="0">0</button>
        <button class="fn" data-act="wizDel" aria-label="Löschen">⌫</button>
      </div>
      <div class="wiz-nav">
        <button class="btn ghost" data-act="wizBack">Zurück</button>
        <button class="btn green" data-act="wizNext" id="wizNextBtn" ${val === "" ? "disabled" : ""}>${wiz.step === n - 1 ? "Übersicht ✓" : "Weiter →"}</button>
      </div>`;
  } else {
    const sum = ids.reduce((s, id) => s + (+wiz.values[id] || 0), 0);
    const items = ids.map((id, i) => {
      const p = player(id), v = +wiz.values[id] || 0;
      return `<div class="review-item ${wiz.winner === id ? "winner" : ""}" style="animation-delay:${i * 0.06}s">
        <div class="avatar" style="background:${p.color}" data-act="wizGoto" data-i="${i}">${p.emoji}</div>
        <div data-act="wizGoto" data-i="${i}"><b>${esc(p.name)}</b><div class="small" style="color:#6b6585">${wiz.winner === id ? "🏆 UNO gemacht" : "antippen zum Ändern"}</div></div>
        <div class="pts" data-act="wizGoto" data-i="${i}">${v}</div>
        <div class="eur">${fmtEUR(cents(v, g))}</div></div>`;
    }).join("");
    body = `
      <h2 style="text-align:center;margin-top:4px">Runde ${roundNo} – passt das so?</h2>
      ${wiz.winner ? "" : `<p class="small center" style="color:var(--yellow)">Hinweis: Niemand ist als UNO-Sieger markiert. Tippe auf einen Spieler und dann auf „UNO gemacht“.</p>`}
      <div class="review-list">${items}</div>
      <div class="card" style="margin-top:14px;display:flex;justify-content:space-between;align-items:center">
        <b>Diese Runde in die Kasse</b><b style="font-size:24px">${fmtEUR(cents(sum, g))}</b></div>
      <div class="wiz-nav">
        ${wiz.roundIndex != null ? `<button class="btn red" data-act="wizDeleteRound">🗑️</button>` : `<button class="btn ghost" data-act="wizBack">Zurück</button>`}
        <button class="btn big green" data-act="wizSave">💾 Runde speichern</button>
      </div>`;
  }
  sheet.innerHTML = `
    <div class="sheet-head"><button class="icon-btn" data-act="wizClose" aria-label="Schließen">✕</button>
      <b>${wiz.roundIndex != null ? "Runde " + roundNo + " bearbeiten" : "Runde " + roundNo}${g.status === "done" ? " · nachtragen" : ""}</b><span style="width:44px"></span></div>
    <div class="wiz-steps">${steps}</div>${body}`;
  if (!wiz.fresh) sheet.querySelector(".avatar.xl")?.style.setProperty("animation", "none");
}

function wizUpdateDisplay(anim = "pop") {
  const g = game(wiz.gameId), id = g.playerIds[wiz.step], val = wiz.values[id];
  const d = $("#disp");
  d.textContent = val === "" ? "?" : val;
  d.classList.toggle("uno", wiz.winner === id);
  d.classList.remove("pop", "shake"); void d.offsetWidth;
  d.classList.add(+val >= 50 && anim === "pop" ? "shake" : anim);
  $("#dispEur").textContent = eurLine(id);
  $("#quip").innerHTML = val === "" ? "&nbsp;" : wiz.winner === id ? "🎉 Hat UNO gemacht und gewonnen!" : quip(+val);
  $("#wizNextBtn").disabled = val === "";
  const ub = $(".uno-btn");
  ub.classList.toggle("on", wiz.winner === id);
  ub.textContent = wiz.winner === id ? "✅ UNO! Hat gewonnen" : "🎉 UNO gemacht (Sieger · 0)";
}

// Eingabe = Basis (Summe der Schnelltasten) + gerade getippte Zahl
function eurLine(id) {
  const g = game(wiz.gameId), val = wiz.values[id];
  if (val === "") return "";
  const sum = wiz.base[id] > 0 ? `${wiz.base[id]} + ${wiz.buf[id] || "…"} = ${val} · ` : "= ";
  return sum + fmtEUR(cents(+val, g));
}
function wizSetParts(base, buf) {
  const g = game(wiz.gameId), id = g.playerIds[wiz.step];
  buf = String(buf).replace(/^0+(?=\d)/, "").slice(0, 3);
  wiz.base[id] = base; wiz.buf[id] = buf;
  const v = base === 0 && buf === "" ? "" : String(base + (+buf || 0));
  wiz.values[id] = v;
  if (wiz.winner === id && v !== "0") wiz.winner = null;
  wizUpdateDisplay();
}
const curId = () => game(wiz.gameId).playerIds[wiz.step];

async function wizSave() {
  const g = game(wiz.gameId);
  const scores = {};
  g.playerIds.forEach((id) => (scores[id] = +wiz.values[id] || 0));
  const round = { scores, winner: wiz.winner, at: Date.now() };
  const isNew = wiz.roundIndex == null;
  if (isNew) g.rounds.push(round); else g.rounds[wiz.roundIndex] = { ...g.rounds[wiz.roundIndex], scores, winner: wiz.winner };
  save();
  const sum = Object.values(scores).reduce((a, b) => a + b, 0);
  const w = wiz.winner ? player(wiz.winner) : null;
  const backfill = g.status === "done";
  closeOverlay();
  buzz([30, 40, 60]);
  if (isNew && w) {
    splash(`UNO!<small>${esc(w.emoji + " " + w.name)} gewinnt Runde ${g.rounds.length}</small>`);
    confetti(120); fanfare();
  }
  setTimeout(() => { coinRain(Math.round(cents(sum, g) / 15)); updateKasse(true); }, isNew && w ? 600 : 0);
  toast(`${isNew ? "Runde " + g.rounds.length + " gespeichert" : "Runde geändert"} · <b>+${fmtEUR(cents(sum, g))}</b> für den Urlaub 🏖️`);
  render();
  if (backfill && isNew) {
    if (g.rounds.length < g.plannedRounds) setTimeout(() => openWizard(g.id), 900);
  } else if (isNew && g.id === S.activeGameId && g.rounds.length === g.plannedRounds) {
    setTimeout(() => showGameOver(g.id, true), 1700);
  }
}

/* ---------------------------- Game over ---------------------------- */
function showGameOver(gameId, offerFinish) {
  const g = game(gameId), t = totals(g), u = unoCounts(g), order = ranking(g);
  const pod = order.slice(0, 3).map((id, i) => {
    const p = player(id);
    return `<div class="step p${i + 1}">${i === 0 ? '<div class="crown">👑</div>' : ""}<div class="avatar" style="background:${p.color}">${p.emoji}</div>
      <div class="nm">${esc(p.name)}</div><div class="block">${i + 1}</div></div>`;
  }).join("");
  const list = order.map((id, i) => {
    const p = player(id);
    return `<div class="review-item" style="animation-delay:${0.6 + i * 0.08}s"><div class="avatar" style="background:${p.color}">${p.emoji}</div>
      <div><b>${i + 1}. ${esc(p.name)}</b><div class="small" style="color:#6b6585">${t[id]} Punkte · ${u[id]}× UNO</div></div>
      <div></div><div class="pts">${fmtEUR(cents(t[id], g))}</div></div>`;
  }).join("");
  const last = player(order[order.length - 1]);
  openOverlay(`
    <div class="sheet-head"><span style="width:44px"></span><b>${offerFinish ? "Spiel vorbei!" : "Endstand"}</b><button class="icon-btn" data-act="close">✕</button></div>
    <div class="podium">${pod}</div>
    <p class="center" style="margin:6px 0 14px">${esc(last.emoji + " " + last.name)} ist heute der größte Urlaubs-Sponsor 💸</p>
    <div class="review-list">${list}</div>
    <div class="card" style="margin-top:14px;text-align:center"><div class="small" style="color:#6b6585">Ab in die Urlaubskasse</div>
      <div style="font-size:40px;font-weight:700">${fmtEUR(gameCents(g))}</div>
      <div class="small" style="color:#6b6585">Gesamte Kasse: ${fmtEUR(kasseTotal())}</div></div>
    ${offerFinish ? `<div class="btn-col" style="margin-top:14px"><button class="btn big green" data-act="confirmFinish" data-game="${g.id}">✅ Abschließen & speichern</button>
      <button class="btn ghost" data-act="close">Noch nicht – weiterspielen</button></div>` : ""}`, { full: true });
  confetti(200); fanfare();
}

/* ---------------------------- View: Verlauf ---------------------------- */
function viewHistory() {
  if (ui.gameId && game(ui.gameId)) return viewGameDetail(game(ui.gameId));
  const list = sortedGames().reverse();
  const items = list.map((g) => {
    const d = new Date(g.date + "T12:00:00"), order = ranking(g), win = player(order[0]);
    return `<button class="card game-item" style="width:100%;text-align:left" data-act="openGame" data-id="${g.id}">
      <div class="date-block"><b>${d.getDate()}</b><span>${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}</span></div>
      <div class="info"><div class="ttl">${roundCount(g)} Runden ${g.id === S.activeGameId ? '<span class="tag live">läuft</span>' : ""} ${g.retro ? '<span class="tag">nachgetragen</span>' : ""}</div>
        <div class="small" style="color:#6b6585">${roundCount(g) ? "👑 " + esc(win.name) : "noch keine Runde gespielt"}</div>
        <div class="avatars">${g.playerIds.map((id) => { const p = player(id); return `<span class="avatar sm" style="background:${p.color}">${p.emoji}</span>`; }).join("")}</div></div>
      <div class="sum">${fmtEUR(gamePaidCents(g))}${g.paid ? `<small>💶 eingezahlt</small>` : ""}</div></button>`;
  }).join("");
  return `<div class="row"><h2>Verlauf</h2><span class="spacer"></span><button class="btn sm" data-act="openImport" aria-label="Tabelle vom Foto einlesen">📷 Foto</button><button class="btn sm yellow" data-act="openBackfill">📝 Nachtragen</button></div>
    ${list.length ? items : `<div class="empty"><span class="big-emoji">📜</span>Noch keine Spiele. Starte eins oder trage ein altes nach!</div>`}`;
}

function viewGameDetail(g) {
  const t = totals(g), u = unoCounts(g), order = ranking(g);
  const isActive = g.id === S.activeGameId;
  const summary = order.map((id, i) => {
    const p = player(id);
    return `<div class="score-row ${i === 0 ? "leader" : ""}"><div class="place">${i === 0 ? "👑" : i + 1}</div>
      <div class="avatar" style="background:${p.color}">${p.emoji}</div>
      <div><div class="name">${esc(p.name)}</div><div class="sub">${t[id]} Punkte · ${u[id]}× UNO</div></div>
      <div class="money">${fmtEUR(paidCents(g, id))}${hasPaid(g, id) && paidCents(g, id) !== owedCents(g, id) ? `<small>berechnet ${fmtEUR(owedCents(g, id))}</small>` : ""}</div></div>`;
  }).join("");
  return `
    <div class="row"><button class="icon-btn" data-act="backToList">←</button><h2 style="margin:0">${fmtDate(g.date)}</h2></div>
    <p class="muted small">${roundCount(g)} von ${g.plannedRounds || roundCount(g)} Runden · ${fmtNum(g.centsPerPoint, 2)} Cent/Punkt
      ${isActive ? '· <span class="tag live">läuft gerade</span>' : ""} ${g.retro ? '· <span class="tag">nachgetragen</span>' : ""}</p>
    ${g.note ? `<p>📝 ${esc(g.note)}</p>` : ""}
    <div class="card" style="text-align:center;margin-bottom:14px"><div class="small" style="color:#6b6585">${g.paid ? "Tatsächlich eingezahlt" : "Topf"}</div><div style="font-size:36px;font-weight:700">${fmtEUR(gamePaidCents(g))}</div>
      ${g.paid ? `<div class="small" style="color:#6b6585">berechnet ${fmtEUR(gameCents(g))} · ${gamePaidCents(g) >= gameCents(g) ? "aufgerundet +" : "weniger −"}${fmtEUR(Math.abs(gamePaidCents(g) - gameCents(g)))}</div>` : ""}
      ${!isActive ? `<button class="btn sm yellow" style="margin-top:10px" data-act="openPaid" data-game="${g.id}">💶 ${g.paid ? "Einzahlung ändern" : "Tatsächlich eingezahlt eintragen"}</button>` : ""}</div>
    <div class="scoreboard">${summary}</div>
    ${g.mode === "rounds" ? `
      <h3>Rundentabelle <span class="small muted">(antippen zum Ändern)</span></h3>
      ${g.rounds.length ? roundsTable(g) : `<p class="muted">Noch keine Runden.</p>`}
      ${!isActive ? `<button class="btn" style="width:100%;margin-top:12px" data-act="addRetroRound" data-game="${g.id}">➕ Runde nachtragen</button>` : ""}` : `
      <p class="small muted">Nur Endstand erfasst (ohne einzelne Runden).</p>`}
    <h3>Bearbeiten</h3>
    <div class="btn-col">
      ${isActive ? `<button class="btn green" data-act="tab" data-tab="game">🃏 Zum laufenden Spiel</button>` : `<button class="btn" data-act="showEnd" data-game="${g.id}">🏆 Siegerehrung ansehen</button>`}
      ${photoIds.has(g.id) ? `<button class="btn" data-act="showPhoto" data-game="${g.id}">📷 Originalfoto ansehen</button>` : ""}
      ${!isActive && g.mode === "rounds" ? `<button class="btn" data-act="openGameAsTable" data-game="${g.id}">🧾 Als Tabelle bearbeiten${photoIds.has(g.id) ? " (mit Foto)" : ""}</button>` : ""}
      <button class="btn" data-act="editMeta" data-game="${g.id}">✏️ Datum, Notiz${g.mode === "totals" ? " & Punkte" : ""} ändern</button>
      <button class="btn red" data-act="deleteGame" data-game="${g.id}">🗑️ Spiel löschen</button>
    </div>`;
}

/* ---------------------------- Backfill (alte Spiele) ---------------------------- */
let bf = null;
function openBackfill() {
  const act = S.players.filter((p) => !p.archived);
  if (S.players.length < 2) { toast("Lege zuerst mindestens 2 Spieler an 👥"); ui.tab = "players"; render(); return; }
  bf = { date: todayISO(), selected: act.map((p) => p.id), mode: "totals", roundCount: S.settings.roundsPerGame, totals: {}, unos: {}, note: "", cpp: S.settings.centsPerPoint };
  renderBackfill();
}
function renderBackfill() {
  const all = S.players;
  const chips = all.map((p) => {
    const idx = bf.selected.indexOf(p.id);
    return `<button class="chip ${idx >= 0 ? "on" : ""}" data-act="bfToggle" data-id="${p.id}"><span class="avatar sm" style="background:${p.color}">${p.emoji}</span>${esc(p.name)}${idx >= 0 ? `<span class="order">${idx + 1}</span>` : ""}</button>`;
  }).join("");
  const lines = bf.selected.map((id) => {
    const p = player(id);
    return `<div class="line"><span class="avatar sm" style="background:${p.color}">${p.emoji}</span><b>${esc(p.name)}</b>
      <input type="number" inputmode="numeric" min="0" placeholder="Punkte" data-bf="totals" data-id="${id}" value="${bf.totals[id] ?? ""}">
      <input type="number" inputmode="numeric" min="0" placeholder="UNOs" data-bf="unos" data-id="${id}" value="${bf.unos[id] ?? ""}"></div>`;
  }).join("");
  const html = `
    <div class="sheet-head"><button class="icon-btn" data-act="close">✕</button><b>Altes Spiel nachtragen</b><span style="width:44px"></span></div>
    <button class="btn" style="width:100%;margin-bottom:14px" data-act="openImport">📷 Zettel lieber fotografieren & auslesen</button>
    <div class="field"><label>Datum</label><input type="date" id="bfDate" value="${bf.date}"></div>
    <div class="field"><label>Mitspieler</label><div class="row wrap">${chips}</div></div>
    <div class="field"><label>Wie genau?</label><div class="seg">
      <button class="${bf.mode === "totals" ? "on" : ""}" data-act="bfMode" data-m="totals">Nur Endstand</button>
      <button class="${bf.mode === "rounds" ? "on" : ""}" data-act="bfMode" data-m="rounds">Runde für Runde</button></div></div>
    <div class="row">
      <div class="field" style="flex:1"><label>${bf.mode === "totals" ? "Gespielte Runden" : "Geplante Runden"}</label><input type="number" inputmode="numeric" id="bfRounds" value="${bf.roundCount}"></div>
      <div class="field" style="flex:1"><label>Cent pro Punkt</label><input type="number" inputmode="decimal" step="0.1" id="bfCpp" value="${bf.cpp}"></div>
    </div>
    ${bf.mode === "totals" ? `<div class="field"><label>Endstand (Punkte gesamt & Anzahl UNO-Siege)</label><div class="score-input-grid">${lines}</div></div>` :
      `<p class="small muted">Nach dem Anlegen fragt dich die App Runde für Runde nach den Punkten – genau wie im echten Spiel.</p>`}
    <div class="field"><label>Notiz (optional)</label><input type="text" id="bfNote" value="${esc(bf.note)}" placeholder="z. B. Silvester bei Oma"></div>
    <button class="btn big green" data-act="bfSave" ${bf.selected.length < 2 ? "disabled" : ""}>💾 Spiel nachtragen</button>`;
  openOverlay(html, { full: true });
}
function bfCollect() {
  if (!$("#bfDate")) return;
  bf.date = $("#bfDate").value || todayISO();
  bf.roundCount = Math.max(1, +$("#bfRounds").value || S.settings.roundsPerGame);
  bf.cpp = Math.max(0, +String($("#bfCpp").value).replace(",", ".") || 1);
  bf.note = $("#bfNote").value.trim();
  document.querySelectorAll("[data-bf]").forEach((inp) => {
    if (inp.value !== "") bf[inp.dataset.bf][inp.dataset.id] = Math.max(0, Math.round(+inp.value));
    else delete bf[inp.dataset.bf][inp.dataset.id];
  });
}
function bfSave() {
  bfCollect();
  const g = {
    id: uid(), createdAt: Date.now(), date: bf.date, playerIds: [...bf.selected], status: "done", retro: true,
    mode: bf.mode, centsPerPoint: bf.cpp, plannedRounds: bf.roundCount, rounds: [], note: bf.note,
  };
  if (bf.mode === "totals") {
    const missing = g.playerIds.filter((id) => bf.totals[id] == null);
    if (missing.length) { toast(`Bitte Punkte für ${missing.map((id) => esc(player(id).name)).join(", ")} eintragen`); return; }
    g.totals = {}; g.unos = {};
    g.playerIds.forEach((id) => { g.totals[id] = bf.totals[id]; g.unos[id] = bf.unos[id] || 0; });
    g.roundCount = bf.roundCount;
  }
  S.games.push(g);
  save();
  closeOverlay();
  ui.tab = "history"; ui.gameId = g.id;
  render();
  if (g.mode === "rounds") openWizard(g.id);
  else { toast(`Spiel nachgetragen · <b>${fmtEUR(gameCents(g))}</b> 🐷`); coinRain(10); updateKasse(true); }
}

function openEditMeta(gid) {
  const g = game(gid);
  const lines = g.mode === "totals" ? g.playerIds.map((id) => {
    const p = player(id);
    return `<div class="line"><span class="avatar sm" style="background:${p.color}">${p.emoji}</span><b>${esc(p.name)}</b>
      <input type="number" inputmode="numeric" data-em="totals" data-id="${id}" value="${g.totals[id] ?? 0}">
      <input type="number" inputmode="numeric" data-em="unos" data-id="${id}" value="${g.unos?.[id] ?? 0}"></div>`;
  }).join("") : "";
  openOverlay(`
    <div class="sheet-head"><button class="icon-btn" data-act="close">✕</button><b>Spiel bearbeiten</b><span style="width:44px"></span></div>
    <div class="field"><label>Datum</label><input type="date" id="emDate" value="${g.date}"></div>
    <div class="row">
      <div class="field" style="flex:1"><label>${g.mode === "totals" ? "Gespielte Runden" : "Geplante Runden"}</label><input type="number" inputmode="numeric" id="emRounds" value="${g.mode === "totals" ? g.roundCount : g.plannedRounds}"></div>
      <div class="field" style="flex:1"><label>Cent pro Punkt</label><input type="number" inputmode="decimal" step="0.1" id="emCpp" value="${g.centsPerPoint}"></div>
    </div>
    ${lines ? `<div class="field"><label>Punkte & UNO-Siege</label><div class="score-input-grid">${lines}</div></div>` : ""}
    <div class="field"><label>Notiz</label><input type="text" id="emNote" value="${esc(g.note || "")}"></div>
    <button class="btn big green" data-act="saveMeta" data-game="${g.id}">💾 Speichern</button>`);
}
function saveMeta(gid) {
  const g = game(gid);
  g.date = $("#emDate").value || g.date;
  const r = Math.max(1, +$("#emRounds").value || 1);
  if (g.mode === "totals") g.roundCount = r; else g.plannedRounds = r;
  g.centsPerPoint = Math.max(0, +String($("#emCpp").value).replace(",", ".") || g.centsPerPoint);
  g.note = $("#emNote").value.trim();
  document.querySelectorAll("[data-em]").forEach((inp) => (g[inp.dataset.em][inp.dataset.id] = Math.max(0, Math.round(+inp.value || 0))));
  save(); closeOverlay(); render(); toast("Gespeichert ✅");
}

/* ---------------------------- View: Statistik ---------------------------- */
function computeStats(games) {
  const st = {};
  const ensure = (id) => (st[id] ||= { id, games: 0, rounds: 0, points: 0, cents: 0, unos: 0, zeros: 0, maxRound: 0, wins: 0, last: 0, best: null, worst: null, roundsDetailed: 0, pointsDetailed: 0 });
  for (const g of games) {
    const t = totals(g), u = unoCounts(g), order = ranking(g), rc = roundCount(g);
    if (!rc) continue;
    g.playerIds.forEach((id) => {
      const s = ensure(id), c = paidCents(g, id);
      s.games++; s.rounds += rc; s.points += t[id]; s.cents += c; s.unos += u[id];
      if (s.best == null || c < s.best) s.best = c;
      if (s.worst == null || c > s.worst) s.worst = c;
    });
    if (order.length > 1) { ensure(order[0]).wins++; ensure(order[order.length - 1]).last++; }
    if (g.mode === "rounds") g.rounds.forEach((r) => g.playerIds.forEach((id) => {
      const v = +(r.scores[id] || 0), s = ensure(id);
      s.roundsDetailed++; s.pointsDetailed += v;
      if (v === 0) s.zeros++;
      if (v > s.maxRound) s.maxRound = v;
    }));
  }
  return Object.values(st);
}

function viewStats() {
  const years = [...new Set(S.games.map((g) => g.date.slice(0, 4)))].sort().reverse();
  if (ui.statsYear !== "all" && !years.includes(ui.statsYear)) ui.statsYear = "all";
  const games = sortedGames().filter((g) => roundCount(g) && (ui.statsYear === "all" || g.date.startsWith(ui.statsYear)));
  const total = games.reduce((s, g) => s + gamePaidCents(g), 0);
  const totalRounds = games.reduce((s, g) => s + roundCount(g), 0);
  const stats = computeStats(games).sort((a, b) => b.cents - a.cents);
  const yearSeg = `<div class="seg"><button class="${ui.statsYear === "all" ? "on" : ""}" data-act="statsYear" data-y="all">Alle</button>${years.map((y) => `<button class="${ui.statsYear === y ? "on" : ""}" data-act="statsYear" data-y="${y}">${y}</button>`).join("")}</div>`;
  if (!games.length) return `<h2>Statistik</h2>${years.length > 1 ? yearSeg : ""}<div class="empty"><span class="big-emoji">📊</span>Sobald ihr ein paar Runden gespielt habt, gibt's hier Zahlen, Diagramme und Titel!</div>`;

  const W = stats.map((s) => ({ ...s, avgGame: () => s.cents / s.games, avgRound: () => (s.roundsDetailed ? s.pointsDetailed / s.roundsDetailed : s.points / s.rounds), unoRate: () => s.unos / s.rounds }));
  const aw = [];
  const add = (em, title, s, val) => s && aw.push(`<div class="award"><div class="em">${em}</div><div class="t">${title}</div><div class="w">${player(s.id).emoji} ${esc(player(s.id).name)}</div><div class="v">${val}</div></div>`);
  const by = (k) => (s) => s[k];
  const pick = (k, dir = 1, f) => { const a = W.filter(f || (() => true)); return a.length ? a.reduce((m, s) => (dir * (k(s) - k(m)) > 0 ? s : m)) : null; };
  const sponsor = pick(by("cents")); add("🐷", "Größter Sponsor", sponsor, `${fmtEUR(sponsor.cents)} eingezahlt`);
  const fox = pick((s) => s.avgGame(), -1); if (W.length > 1) add("🦊", "Sparfuchs", fox, `Ø ${fmtEUR(fox.avgGame())} pro Spiel`);
  const king = pick(by("unos"), 1, (s) => s.unos > 0); if (king) add("👑", "UNO-König/in", king, `${king.unos}× UNO gemacht`);
  const champ = pick(by("wins"), 1, (s) => s.wins > 0); if (champ) add("🏆", "Spielsiege", champ, `${champ.wins}× Tagessieger`);
  const magnet = pick(by("maxRound"), 1, (s) => s.maxRound > 0); if (magnet) add("🧲", "Kartenmagnet", magnet, `${magnet.maxRound} Punkte in einer Runde`);
  const bad = pick(by("worst"), 1, (s) => s.worst != null); if (bad && W.length > 1) add("💸", "Teuerstes Spiel", bad, `${fmtEUR(bad.worst)} an einem Abend`);
  const zen = pick(by("zeros"), 1, (s) => s.zeros > 0); if (zen) add("🧘", "Null-Held", zen, `${zen.zeros} Runden mit 0 Punkten`);
  const unlucky = pick(by("last"), 1, (s) => s.last > 0); if (unlucky && W.length > 1) add("🌧️", "Pechvogel", unlucky, `${unlucky.last}× Letzter`);

  const maxC = Math.max(...stats.map((s) => s.cents), 1);
  const bars = stats.map((s, i) => { const p = player(s.id); return `<div class="bar-line"><span class="nm">${p.emoji} ${esc(p.name)}</span>
    <div class="bar" style="width:${Math.max(4, (s.cents / maxC) * 100)}%;background:${p.color};animation-delay:${i * 0.08}s"></div><span class="val">${fmtEUR(s.cents)}</span></div>`; }).join("");

  const table = W.map((s) => { const p = player(s.id); return `<tr><td>${p.emoji} ${esc(p.name)}</td><td>${s.games}</td><td>${fmtEUR(s.avgGame())}</td><td>${fmtNum(s.avgRound())}</td><td>${s.unos}</td><td>${fmtNum(s.unoRate() * 100, 0)}%</td></tr>`; }).join("");
  const table2 = W.map((s) => { const p = player(s.id); return `<tr><td>${p.emoji} ${esc(p.name)}</td><td>${s.wins}</td><td>${s.last}</td><td>${fmtEUR(s.best)}</td><td>${fmtEUR(s.worst)}</td><td>${s.maxRound || "–"}</td></tr>`; }).join("");

  // Diagramm: € pro Spiel bzw. kumuliert je Spieler
  const ids = stats.map((s) => s.id);
  const series = ids.map((id) => {
    let acc = 0;
    const values = games.map((g) => {
      if (!g.playerIds.includes(id)) return ui.chartMode === "cum" ? acc : null;
      const c = paidCents(g, id) / 100;
      acc += c;
      return ui.chartMode === "cum" ? acc : c;
    });
    return { id, values: ui.chartMode === "cum" ? [0, ...values] : values };
  });
  const xl = (i) => { const g = ui.chartMode === "cum" ? games[i - 1] : games[i]; if (!g) return ""; const d = new Date(g.date + "T12:00:00"); return d.getDate() + "." + (d.getMonth() + 1) + "."; };

  return `
    <div class="row"><h2>Statistik</h2></div>
    ${years.length > 1 ? `<div style="margin-bottom:12px">${yearSeg}</div>` : ""}
    <div class="card jar"><div class="pigbig">🐷</div><div><div class="small" style="color:#6b6585">Aus UNO-Spielen ${ui.statsYear === "all" ? "gesamt" : ui.statsYear}</div>
      <div class="amount">${fmtEUR(total)}</div><div class="small" style="color:#6b6585">${games.length} Spiele · ${totalRounds} Runden · Ø ${fmtEUR(total / games.length)} pro Spiel</div></div></div>
    <h3>Ehrentitel</h3><div class="awards">${aw.join("")}</div>
    <h3>Wer hat wie viel eingezahlt?</h3><div class="card">${bars}</div>
    <h3>Entwicklung</h3>
    <div class="seg" style="margin-bottom:10px"><button class="${ui.chartMode === "game" ? "on" : ""}" data-act="chartMode" data-m="game">€ pro Spiel</button><button class="${ui.chartMode === "cum" ? "on" : ""}" data-act="chartMode" data-m="cum">€ kumuliert</button></div>
    <div class="card chart">${lineChart(series, { xLabel: xl, yFmt: (v) => fmtNum(v, v >= 10 ? 0 : 1) + "€" })}${legend(ids)}</div>
    <h3>Zahlen im Detail</h3>
    <div class="card" style="overflow-x:auto"><table class="stat-table"><thead><tr><th>Spieler</th><th>Spiele</th><th>Ø €/Spiel</th><th>Ø Pkt/Rd</th><th>UNOs</th><th>UNO-Quote</th></tr></thead><tbody>${table}</tbody></table></div>
    <div class="card" style="overflow-x:auto"><table class="stat-table"><thead><tr><th>Spieler</th><th>Siege</th><th>Letzter</th><th>Bestes</th><th>Schlechtestes</th><th>Max/Rd</th></tr></thead><tbody>${table2}</tbody></table></div>
    <p class="small muted">Sieger eines Spiels = wenigste Punkte. „Bestes/Schlechtestes“ = niedrigster/höchster Betrag in einem Spiel. Laufendes Spiel ist mitgezählt.</p>`;
}

function legend(ids) {
  return `<div class="legend">${ids.map((id) => { const p = player(id); return `<span style="--c:${p.color}">${esc(p.name)}</span>`; }).join("")}</div>`;
}

function lineChart(series, { xLabel = (i) => i, yFmt = (v) => v } = {}) {
  const W = 340, H = 200, pl = 44, pr = 10, pt = 10, pb = 24;
  const n = Math.max(...series.map((s) => s.values.length));
  const all = series.flatMap((s) => s.values.filter((v) => v != null));
  const raw = Math.max(...all, 1), mag = Math.pow(10, Math.floor(Math.log10(raw))), nice = [1, 2, 2.5, 5, 10].find((m) => m * mag >= raw) * mag;
  const max = nice * 1.04;
  const x = (i) => pl + (n <= 1 ? (W - pl - pr) / 2 : (i * (W - pl - pr)) / (n - 1));
  const y = (v) => pt + (H - pt - pb) * (1 - v / max);
  let grid = "";
  for (let k = 0; k <= 4; k++) {
    const v = nice * (k / 4), yy = y(v);
    grid += `<line x1="${pl}" x2="${W - pr}" y1="${yy}" y2="${yy}" stroke="#e6dfcc" stroke-width="1"/><text x="${pl - 5}" y="${yy + 4}" text-anchor="end" font-size="10" fill="#6b6585">${yFmt(Math.round(v * 100) / 100)}</text>`;
  }
  const step = Math.ceil(n / 7);
  for (let i = 0; i < n; i += step) grid += `<text x="${x(i)}" y="${H - 6}" text-anchor="middle" font-size="10" fill="#6b6585">${xLabel(i)}</text>`;
  const lines = series.map((s, si) => {
    const p = player(s.id);
    let d = "", pen = false, dots = "";
    s.values.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)} `; pen = true;
      if (n <= 40) dots += `<circle cx="${x(i)}" cy="${y(v)}" r="3.5" fill="${p.color}" stroke="#17151f" stroke-width="1.5"/>`;
    });
    return `<path class="line" d="${d}" stroke="${p.color}" style="animation-delay:${si * 0.15}s"/>${dots}`;
  }).join("");
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Verlaufsdiagramm">${grid}${lines}</svg>`;
}

/* ---------------------------- View: Spieler & Einstellungen ---------------------------- */
function viewPlayers() {
  const stats = computeStats(S.games);
  const sOf = (id) => stats.find((s) => s.id === id);
  const items = (arr) => arr.map((p) => {
    const s = sOf(p.id);
    return `<div class="card player-item"><div class="avatar" style="background:${p.color}">${p.emoji}</div>
      <div class="nm">${esc(p.name)}<div class="small" style="color:#6b6585;font-weight:500">${s ? `${s.games} Spiele · ${fmtEUR(s.cents)} · ${s.unos}× UNO` : "noch kein Spiel"}</div></div>
      <button class="btn sm" data-act="editPlayer" data-id="${p.id}">✏️</button></div>`;
  }).join("");
  const act = S.players.filter((p) => !p.archived), arch = S.players.filter((p) => p.archived);
  const st = S.settings;
  return `
    <div class="row"><h2>Spieler</h2><span class="spacer"></span><button class="btn sm yellow" data-act="addPlayer">➕ Neu</button></div>
    ${act.length ? items(act) : `<div class="empty"><span class="big-emoji">👥</span>Noch niemand da – leg die Familie an!</div>`}
    ${arch.length ? `<h3 class="muted">Archiviert</h3>${items(arch)}` : ""}
    <h2 style="margin-top:28px">Einstellungen</h2>
    <div class="card">
      <div class="row"><div class="field" style="flex:1"><label for="setCpp">Cent pro Punkt</label><input id="setCpp" type="number" inputmode="decimal" step="0.1" min="0" value="${st.centsPerPoint}" data-act-change="setting" data-key="centsPerPoint"></div>
      <div class="field" style="flex:1"><label for="setRounds">Runden pro Spiel</label><input id="setRounds" type="number" inputmode="numeric" min="1" value="${st.roundsPerGame}" data-act-change="setting" data-key="roundsPerGame"></div></div>
      <p class="small" style="color:#6b6585;margin-top:0">Gilt für neue Spiele. Bisherige Spiele behalten ihren Wert.</p>
      <div class="row" style="justify-content:space-between"><b>🔊 Töne</b><button class="btn sm ${st.sound ? "green" : ""}" data-act="toggleSetting" data-key="sound">${st.sound ? "An" : "Aus"}</button></div>
      <div class="row" style="justify-content:space-between;margin-top:10px"><b>📳 Vibration</b><button class="btn sm ${st.vibrate ? "green" : ""}" data-act="toggleSetting" data-key="vibrate">${st.vibrate ? "An" : "Aus"}</button></div>
    </div>
    ${ocrSettingsCard()}
    <h3>Datensicherung</h3>
    <div class="card">
      <p class="small" style="color:#6b6585;margin-top:0">Alle Daten liegen nur auf diesem Handy. Mach ab und zu ein Backup (z. B. in Google Drive oder per WhatsApp an dich selbst). Fotos eingelesener Zettel sind nicht im Backup.</p>
      <div class="btn-col"><button class="btn blue" data-act="exportData">💾 Backup exportieren</button>
      <button class="btn" data-act="importData">📂 Backup importieren</button></div>
      <input type="file" id="importFile" accept="application/json,.json" hidden>
    </div>
    <p class="small muted center" style="margin-top:20px">UNO Urlaubskasse · ${S.games.length} Spiele gespeichert</p>`;
}

let pe = null;
function openPlayerEditor(id) {
  const p = id ? player(id) : null;
  const usedEmojis = S.players.map((x) => x.emoji);
  pe = p ? { ...p } : { id: null, name: "", emoji: EMOJIS.find((e) => !usedEmojis.includes(e)) || "🦊", color: COLORS[S.players.length % COLORS.length], archived: false };
  renderPlayerEditor();
}
function renderPlayerEditor() {
  const inGames = pe.id && S.games.some((g) => g.playerIds.includes(pe.id));
  openOverlay(`
    <div class="sheet-head"><button class="icon-btn" data-act="close">✕</button><b>${pe.id ? "Spieler bearbeiten" : "Neuer Spieler"}</b><span style="width:44px"></span></div>
    <div class="center" style="margin:6px 0 12px"><div class="avatar xl" style="background:${pe.color};margin:0 auto">${pe.emoji}</div></div>
    <div class="field"><label for="peName">Name</label><input id="peName" maxlength="20" value="${esc(pe.name)}" placeholder="z. B. Mama" autocomplete="off"></div>
    <div class="field"><label>Symbol</label><div class="emoji-grid">${EMOJIS.map((e) => `<button class="${e === pe.emoji ? "on" : ""}" data-act="peEmoji" data-e="${e}">${e}</button>`).join("")}</div></div>
    <div class="field"><label>Farbe</label><div class="color-grid">${COLORS.map((c) => `<button class="${c === pe.color ? "on" : ""}" style="background:${c}" data-act="peColor" data-c="${c}" aria-label="Farbe ${c}"></button>`).join("")}</div></div>
    <button class="btn big green" data-act="peSave">💾 Speichern</button>
    ${pe.id ? `<div class="row" style="margin-top:12px">
      ${inGames ? `<button class="btn ghost" style="flex:1" data-act="peArchive">${pe.archived ? "♻️ Zurückholen" : "📦 Archivieren"}</button>` : `<button class="btn red" style="flex:1" data-act="peDelete">🗑️ Löschen</button>`}</div>
      ${inGames ? `<p class="small muted">Spieler mit gespielten Spielen werden archiviert statt gelöscht, damit die Statistik stimmt.</p>` : ""}` : ""}`);
  if (!pe.id) setTimeout(() => $("#peName")?.focus(), 350);
}
function peSave() {
  pe.name = $("#peName").value.trim();
  if (!pe.name) { toast("Bitte einen Namen eingeben ✍️"); return; }
  if (S.players.some((x) => x.id !== pe.id && x.name.toLowerCase() === pe.name.toLowerCase())) { toast("Den Namen gibt's schon 🤔"); return; }
  if (pe.id) Object.assign(player(pe.id), pe);
  else { const np = { ...pe, id: uid(), createdAt: Date.now() }; S.players.push(np); if (ui.selected) ui.selected.push(np.id); }
  save(); closeOverlay(); render(); buzz(20); beep(880, 0.1, "triangle");
}

/* ---------------------------- Backup ---------------------------- */
async function exportData() {
  const json = JSON.stringify({ app: "uno-urlaubskasse", exportedAt: new Date().toISOString(), ...S }, null, 2);
  const name = `uno-kasse-backup-${todayISO()}.json`;
  const file = new File([json], name, { type: "application/json" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: "UNO Urlaubskasse Backup" }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast("Backup gespeichert 💾");
}
async function importFile(file) {
  try {
    const d = JSON.parse(await file.text());
    if (!Array.isArray(d.players) || !Array.isArray(d.games)) throw new Error("Format");
    const ok = await confirmBox("Backup importieren?", `${d.players.length} Spieler, ${d.games.length} Spiele und ${(d.ledger || []).length} Kassenbuchungen werden geladen. Die aktuellen Daten auf diesem Handy werden <b>ersetzt</b>.`, "Importieren", true);
    if (!ok) return;
    const base = defaultState();
    S = { ...base, players: d.players, games: d.games, ledger: Array.isArray(d.ledger) ? d.ledger : [], activeGameId: d.activeGameId || null, settings: { ...base.settings, ...(d.settings || {}) } };
    save(); ui.gameId = null; ui.selected = null; render(); toast("Backup geladen ✅");
  } catch (e) { toast("Das ist keine gültige Backup-Datei 😕"); }
}

/* ---------------------------- Actions ---------------------------- */
const A = {
  tab: (d) => { ui.tab = d.tab; if (d.tab !== "history") ui.gameId = null; closeOverlay(); render(); scrollTo(0, 0); beep(500, 0.04); },
  close: () => closeOverlay(),
  overlayBg: (d, el, e) => { if (e.target === el && !wiz) closeOverlay(); },
  fanTap: () => { beep(700, 0.05); beep(900, 0.05, "sine", 0.08, 0.06); },

  toggleSel: (d) => {
    const i = ui.selected.indexOf(d.id);
    if (i >= 0) ui.selected.splice(i, 1); else ui.selected.push(d.id);
    beep(i >= 0 ? 400 : 700, 0.05); render();
  },
  startGame: () => {
    if (activeGame()) return;
    const g = { id: uid(), createdAt: Date.now(), date: $("#ngDate")?.value || todayISO(), playerIds: [...ui.selected], status: "active", mode: "rounds",
      centsPerPoint: S.settings.centsPerPoint, plannedRounds: S.settings.roundsPerGame, rounds: [], note: "" };
    S.games.push(g); S.activeGameId = g.id; save();
    navigator.storage?.persist?.();
    splash("LOS!<small>Viel Glück euch allen 🍀</small>", 1300); fanfare(); buzz([40, 60, 40]);
    render();
  },
  newRound: () => { const g = activeGame(); if (g) openWizard(g.id); },
  editRound: (d) => openWizard(d.game, +d.round),
  addRetroRound: (d) => openWizard(d.game),
  finishGame: async () => {
    const g = activeGame();
    if (!g) return;
    if (g.rounds.length < g.plannedRounds) {
      const ok = await confirmBox("Spiel jetzt beenden?", `Erst ${g.rounds.length} von ${g.plannedRounds} Runden gespielt. Trotzdem abrechnen?`, "Beenden");
      if (!ok) return;
    }
    showGameOver(g.id, true);
  },
  confirmFinish: (d) => {
    const g = game(d.game);
    g.status = "done"; g.finishedAt = Date.now();
    if (S.activeGameId === g.id) S.activeGameId = null;
    save(); closeOverlay(); ui.selected = null; ui.tab = "history"; ui.gameId = g.id; render();
    coinRain(Math.round(gameCents(g) / 20)); updateKasse(true);
    toast(`Spiel gespeichert · <b>${fmtEUR(gameCents(g))}</b> in die Urlaubskasse 🏖️`);
    // Direkt danach: was wurde tatsächlich eingezahlt (aufgerundet)?
    setTimeout(() => openPaidDialog(g.id, true), 1200);
  },
  abortGame: async () => {
    const g = activeGame();
    if (!g) return;
    const ok = await confirmBox("Spiel verwerfen?", g.rounds.length ? `Alle ${g.rounds.length} Runden dieses Spiels werden gelöscht.` : "Das Spiel wird gelöscht.", "Verwerfen", true);
    if (!ok) return;
    S.games = S.games.filter((x) => x.id !== g.id); S.activeGameId = null; save(); sadTrombone(); render();
  },

  wizKey: (d) => { const id = curId(); wiz.fresh = false; wizSetParts(wiz.base[id], (wiz.buf[id] === "0" ? "" : wiz.buf[id]) + d.k); beep(520 + +d.k * 40, 0.04, "square", 0.03); buzz(8); },
  wizDel: () => { const id = curId(); if (wiz.buf[id] !== "") wizSetParts(wiz.base[id], wiz.buf[id].slice(0, -1)); else wizSetParts(0, String(wiz.base[id] || "").slice(0, -1)); beep(300, 0.04); },
  wizClear: () => { wizSetParts(0, ""); beep(250, 0.06); },
  wizAdd: (d) => { const id = curId(); wizSetParts((wiz.base[id] || 0) + (+wiz.buf[id] || 0) + +d.v, ""); beep(660, 0.06, "triangle"); buzz(10); },
  wizUno: () => {
    const id = game(wiz.gameId).playerIds[wiz.step];
    if (wiz.winner === id) { wiz.winner = null; wizUpdateDisplay("pop"); return; }
    wiz.base[id] = 0; wiz.buf[id] = "0"; wiz.values[id] = "0"; wiz.winner = id; wizUpdateDisplay("pop");
    splash("UNO!", 1000); confetti(60); fanfare(); buzz([30, 30, 80]);
    setTimeout(() => { if (wiz && game(wiz.gameId).playerIds[wiz.step] === id) A.wizNext(); }, 900);
  },
  wizNext: () => {
    const g = game(wiz.gameId), id = g.playerIds[wiz.step];
    if (wiz.values[id] === "") { const dd = $("#disp"); dd.classList.remove("shake"); void dd.offsetWidth; dd.classList.add("shake"); buzz(80); return; }
    // Wenn schon alle ausgefüllt sind (Bearbeiten), direkt zur Übersicht
    const nextEmpty = g.playerIds.findIndex((pid, i) => i > wiz.step && wiz.values[pid] === "");
    wiz.step = nextEmpty === -1 ? g.playerIds.length : nextEmpty;
    wiz.fresh = true; renderWizard(); beep(760, 0.05);
  },
  wizBack: () => { if (wiz.step === 0) return A.wizClose(); wiz.step--; wiz.fresh = true; renderWizard(); beep(420, 0.05); },
  wizGoto: (d) => { wiz.step = +d.i; wiz.fresh = true; renderWizard(); },
  wizClose: async () => {
    const g = game(wiz.gameId);
    const dirty = wiz.roundIndex == null && g.playerIds.some((id) => wiz.values[id] !== "");
    if (dirty && !(await confirmBox("Eingabe abbrechen?", "Die Punkte dieser Runde werden nicht gespeichert.", "Abbrechen", true))) return;
    closeOverlay();
  },
  wizSave: () => wizSave(),
  wizDeleteRound: async () => {
    if (!(await confirmBox("Runde löschen?", `Runde ${wiz.roundIndex + 1} wird komplett entfernt.`, "Löschen", true))) return;
    const g = game(wiz.gameId); g.rounds.splice(wiz.roundIndex, 1); save(); closeOverlay(); render(); toast("Runde gelöscht 🗑️");
  },

  openGame: (d) => { ui.gameId = d.id; render(); scrollTo(0, 0); },
  backToList: () => { ui.gameId = null; render(); },
  showEnd: (d) => showGameOver(d.game, false),
  editMeta: (d) => openEditMeta(d.game),
  saveMeta: (d) => saveMeta(d.game),
  deleteGame: async (d) => {
    const g = game(d.game);
    if (!(await confirmBox("Spiel löschen?", `Spiel vom ${fmtDate(g.date)} (${fmtEUR(gameCents(g))}) wird endgültig gelöscht.`, "Löschen", true))) return;
    S.games = S.games.filter((x) => x.id !== g.id);
    if (S.activeGameId === g.id) S.activeGameId = null;
    ocrOnGameDeleted(g.id);
    save(); ui.gameId = null; render(); sadTrombone();
  },

  openBackfill: () => openBackfill(),
  bfToggle: (d) => { bfCollect(); const i = bf.selected.indexOf(d.id); if (i >= 0) bf.selected.splice(i, 1); else bf.selected.push(d.id); renderBackfill(); },
  bfMode: (d) => { bfCollect(); bf.mode = d.m; renderBackfill(); },
  bfSave: () => bfSave(),

  statsYear: (d) => { ui.statsYear = d.y; render(); },
  chartMode: (d) => { ui.chartMode = d.m; render(); },

  addPlayer: () => openPlayerEditor(null),
  editPlayer: (d) => openPlayerEditor(d.id),
  peEmoji: (d) => { pe.name = $("#peName").value; pe.emoji = d.e; renderPlayerEditor(); beep(800, 0.04); },
  peColor: (d) => { pe.name = $("#peName").value; pe.color = d.c; renderPlayerEditor(); beep(600, 0.04); },
  peSave: () => peSave(),
  peArchive: () => { const p = player(pe.id); p.archived = !p.archived; if (p.archived && ui.selected) ui.selected = ui.selected.filter((x) => x !== p.id); save(); closeOverlay(); render(); },
  peDelete: async () => {
    if (!(await confirmBox("Spieler löschen?", `${esc(pe.name)} wird gelöscht.`, "Löschen", true))) return;
    S.players = S.players.filter((x) => x.id !== pe.id); if (ui.selected) ui.selected = ui.selected.filter((x) => x !== pe.id);
    save(); closeOverlay(); render();
  },
  toggleSetting: (d) => { S.settings[d.key] = !S.settings[d.key]; save(); render(); },
  exportData: () => exportData(),
  importData: () => $("#importFile").click(),
};

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-act]");
  if (!el) return;
  const fn = A[el.dataset.act];
  if (!fn) return;
  if (el.dataset.act === "overlayBg") return fn(el.dataset, el, e);
  e.stopPropagation();
  fn(el.dataset, el, e);
});
document.addEventListener("change", (e) => {
  const el = e.target;
  if (el.id === "importFile" && el.files[0]) { importFile(el.files[0]); el.value = ""; return; }
  if (el.dataset.actChange === "setting") {
    const v = +String(el.value).replace(",", ".");
    if (el.dataset.key === "roundsPerGame") S.settings.roundsPerGame = Math.max(1, Math.round(v) || 30);
    else S.settings.centsPerPoint = v > 0 ? v : 1;
    save(); toast("Einstellung gespeichert ✅");
  }
});
// Hardware-Tastatur im Assistenten (praktisch am PC)
document.addEventListener("keydown", (e) => {
  if (!wiz || wiz.step >= game(wiz.gameId).playerIds.length || e.target.tagName === "INPUT") return;
  if (/^\d$/.test(e.key)) A.wizKey({ k: e.key });
  else if (e.key === "Backspace") A.wizDel();
  else if (e.key === "Enter") A.wizNext();
});
// Android-Zurück-Taste schließt offene Fenster statt die App zu verlassen
// Der Verlaufseintrag wird erst bei einer Berührung angelegt, sonst überspringt Chrome ihn.
let backArmed = false;
document.addEventListener("pointerdown", () => {
  if (!backArmed) { backArmed = true; history.pushState({ app: true }, ""); }
}, true);
addEventListener("popstate", () => {
  backArmed = false;
  if ($("#overlayRoot").innerHTML) { wiz ? A.wizBack() : imp ? A.impClose() : closeOverlay(); }
  else if (ui.tab === "history" && ui.gameId) { ui.gameId = null; render(); }
  else if (ui.tab !== "game") { ui.tab = "game"; render(); }
  else history.back();
});

/* ---------------------------- Start ---------------------------- */
if (S.activeGameId && !game(S.activeGameId)) S.activeGameId = null;
// Erst rendern, wenn auch ocr.js und kasse.js geladen sind
document.addEventListener("DOMContentLoaded", () => render());
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js").catch(console.warn);
}
