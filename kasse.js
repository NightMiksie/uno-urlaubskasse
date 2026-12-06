"use strict";
/* =====================================================================
   Urlaubskasse: Kontostand, Monatsbeiträge abhaken, Geld entnehmen /
   einzahlen – alles im Kassenbuch mit Datum und Zweck dokumentiert.
   Buchungen liegen in S.ledger (sind also im Backup enthalten):
   { id, kind: "contrib"|"deposit"|"withdraw", date, cents, purpose, note, month?, playerId?, createdAt }
   ===================================================================== */

const PURPOSES_OUT = ["🏨 Unterkunft", "✈️ Anreise", "⛽ Tanken", "🍽️ Essen", "🍦 Eis & Snacks", "🎢 Ausflug", "🛒 Einkauf", "🎁 Geschenk"];
const PURPOSES_IN = ["💶 Bargeld eingezahlt", "🎂 Geburtstagsgeld", "🔙 Rückerstattung", "🪙 Spardose geleert"];
const MONTHS_LONG = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

const ledger = () => (S.ledger ||= []);
const contribCfg = () => S.settings.contrib || null; // { cents, players: [ids], since: "YYYY-MM" }
const thisMonth = () => todayISO().slice(0, 7);
const monthLabel = (ym, long = false) => { const [y, m] = ym.split("-"); return (long ? MONTHS_LONG : MONTHS)[+m - 1] + " " + y; };
const addMonths = (ym, n) => { const [y, m] = ym.split("-").map(Number); const d = new Date(y, m - 1 + n, 1); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); };
function parseEuro(s) {
  const t = String(s ?? "").trim().replace(/\s|€/g, "");
  if (!t) return null;
  const norm = t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t;
  const v = Number(norm);
  return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : null;
}
const euroInput = (cents) => (cents == null ? "" : (cents / 100).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }));

/* ---------------------------- Rechnen ---------------------------- */
function kasseParts() {
  const games = S.games.reduce((s, g) => s + gamePaidCents(g), 0);
  const rounded = S.games.reduce((s, g) => s + (g.paid ? gamePaidCents(g) - gameCents(g) : 0), 0);
  const p = { games, rounded, contrib: 0, deposit: 0, withdraw: 0 };
  ledger().forEach((e) => (p[e.kind] += e.cents));
  p.balance = p.games + p.contrib + p.deposit - p.withdraw;
  return p;
}
// Ersetzt die reine Spielsumme: Kontostand = Spiele + Beiträge + Einzahlungen − Entnahmen
// (Kontostand: kasseTotal() in app.js rechnet Buchungen mit ein)

const contribPayers = () => { const c = contribCfg(); return c && c.players?.length ? c.players : [null]; };
const contribEntry = (month, pid) => ledger().find((e) => e.kind === "contrib" && e.month === month && (e.playerId || null) === pid);
function openContribMonths() {
  const c = contribCfg();
  if (!c || !c.cents) return [];
  const out = [];
  for (let m = c.since; m <= thisMonth(); m = addMonths(m, 1)) {
    const missing = contribPayers().filter((pid) => !contribEntry(m, pid));
    if (missing.length) out.push({ month: m, missing });
  }
  return out;
}

/* ---------------------------- View ---------------------------- */
const kui = { year: null, filter: "all" };
function viewKasse() {
  const p = kasseParts();
  const c = contribCfg();
  const open = openContribMonths();
  const parts = [
    ["🃏", "UNO-Spiele", p.games, "+"],
    ["📅", "Monatsbeiträge", p.contrib, "+"],
    ["💶", "Sonstige Einzahlungen", p.deposit, "+"],
    ["🛍️", "Ausgaben", p.withdraw, "−"],
  ].filter((x, i) => x[2] || i === 0 || (i === 1 && c));
  return `
    <h2>Urlaubskasse</h2>
    <div class="card jar kasse-jar"><div class="pigbig">🐷</div><div style="flex:1">
      <div class="small" style="color:#6b6585">Aktueller Kontostand</div>
      <div class="amount ${p.balance < 0 ? "neg" : ""}">${fmtEUR(p.balance)}</div>
      <div class="kasse-parts">${parts.map(([em, t, v, sg]) => `<div><span>${em} ${t}</span><b class="${sg === "−" ? "out" : ""}">${sg} ${fmtEUR(v)}</b></div>`).join("")}
        ${Math.round(p.rounded) ? `<div class="sub"><span>davon durch Aufrunden</span><span>${p.rounded > 0 ? "+" : "−"} ${fmtEUR(Math.abs(p.rounded))}</span></div>` : ""}</div>
    </div></div>
    <div class="row" style="margin-top:14px">
      <button class="btn red" style="flex:1" data-act="kOpenEntry" data-kind="withdraw">➖ Geld entnehmen</button>
      <button class="btn green" style="flex:1" data-act="kOpenEntry" data-kind="deposit">➕ Einzahlen</button>
    </div>
    <h3>Monatsbeitrag</h3>
    ${c && c.cents ? contribCard(c, open) : `
      <div class="card"><p style="margin-top:0">Zahlt ihr jeden Monat einen festen Betrag in die Kasse? Dann hier einrichten und jeden Monat abhaken.</p>
      <button class="btn yellow" data-act="kContribSetup">📅 Monatsbeitrag einrichten</button></div>`}
    <h3>Kassenbuch</h3>
    ${journalHTML()}`;
}

function contribCard(c, open) {
  const year = kui.year || +thisMonth().slice(0, 4);
  const payers = contribPayers();
  const now = thisMonth();
  const months = [...Array(12).keys()].map((i) => `${year}-${String(i + 1).padStart(2, "0")}`);
  const cell = (m, pid) => {
    const e = contribEntry(m, pid);
    const before = m < c.since, future = m > now;
    const p = pid ? player(pid) : null;
    const cls = e ? "paid" : before ? "pre" : future ? "future" : "due";
    return `<button class="mchk ${cls}" data-act="kToggleContrib" data-m="${m}" data-p="${pid || ""}" aria-label="${monthLabel(m, true)}${p ? " " + esc(p.name) : ""}: ${e ? "bezahlt" : "offen"}">
      ${p ? `<span class="who" style="background:${p.color}">${p.emoji}</span>` : ""}${e ? "✓" : before ? "" : "○"}</button>`;
  };
  const grid = months.map((m) => `<div class="mrow ${m === now ? "now" : ""}"><span class="mname">${MONTHS[+m.slice(5) - 1]}</span><div class="mcells">${payers.map((pid) => cell(m, pid)).join("")}</div></div>`).join("");
  const due = open.length ? `<div class="contrib-due">⏰ Noch offen: ${open.map((o) => `<b>${monthLabel(o.month)}</b>${payers[0] ? ` (${o.missing.map((pid) => esc(player(pid).name)).join(", ")})` : ""}`).join(", ")}</div>`
    : `<div class="contrib-ok">✅ Alle Beiträge bis ${monthLabel(now, true)} abgehakt</div>`;
  const paidYear = ledger().filter((e) => e.kind === "contrib" && e.month.startsWith(String(year))).reduce((s, e) => s + e.cents, 0);
  return `<div class="card">
    <div class="row"><div style="flex:1"><b style="font-size:20px">${fmtEUR(c.cents)}</b> <span class="small" style="color:#6b6585">pro Monat${payers[0] ? " und Person · " + payers.map((pid) => esc(player(pid).name)).join(", ") : " · gemeinsam"}</span></div>
      <button class="btn sm" data-act="kContribSetup" aria-label="Monatsbeitrag einstellen">⚙️</button></div>
    ${due}
    <div class="row" style="justify-content:center;margin:10px 0 6px">
      <button class="icon-btn dark" data-act="kYear" data-d="-1" aria-label="Jahr zurück">‹</button>
      <b style="min-width:70px;text-align:center">${year}</b>
      <button class="icon-btn dark" data-act="kYear" data-d="1" aria-label="Jahr vor">›</button></div>
    <div class="mgrid">${grid}</div>
    <p class="small" style="color:#6b6585;margin:10px 0 0">Antippen zum Abhaken. ${year}: ${fmtEUR(paidYear)} eingezahlt.</p>
  </div>`;
}

function journalHTML() {
  const rows = [
    ...S.games.filter((g) => gamePaidCents(g) > 0 || roundCount(g)).map((g) => ({ type: "game", date: g.date, at: g.createdAt, cents: gamePaidCents(g), g })),
    ...ledger().map((e) => ({ type: e.kind, date: e.date, at: e.createdAt, cents: e.kind === "withdraw" ? -e.cents : e.cents, e })),
  ].sort((a, b) => (a.date === b.date ? a.at - b.at : a.date < b.date ? -1 : 1));
  let bal = 0;
  rows.forEach((r) => (r.bal = bal += r.cents));
  const f = kui.filter;
  const shown = rows.filter((r) => f === "all" || (f === "out" && r.type === "withdraw") || (f === "in" && (r.type === "contrib" || r.type === "deposit")) || (f === "game" && r.type === "game")).reverse();
  const seg = `<div class="seg" style="margin-bottom:10px">${[["all", "Alle"], ["out", "Ausgaben"], ["in", "Einzahlungen"], ["game", "Spiele"]].map(([k, l]) => `<button class="${f === k ? "on" : ""}" data-act="kFilter" data-f="${k}">${l}</button>`).join("")}</div>`;
  if (!shown.length) return seg + `<div class="empty"><span class="big-emoji">📒</span>${f === "out" ? "Noch nichts aus der Kasse genommen." : "Noch keine Buchungen."}</div>`;
  const item = (r) => {
    const d = new Date(r.date + "T12:00:00");
    let icon, title, sub;
    if (r.type === "game") {
      icon = "🃏"; title = "UNO-Spiel"; const diff = r.g.paid ? gamePaidCents(r.g) - gameCents(r.g) : 0;
      sub = `${roundCount(r.g)} Runden · ${r.g.playerIds.map((id) => player(id).emoji).join("")}${Math.round(diff) ? ` · ${diff > 0 ? "aufgerundet +" : "−"}${fmtEUR(Math.abs(diff))}` : ""}${r.g.note ? " · " + esc(r.g.note) : ""}`;
    } else if (r.type === "contrib") {
      icon = "📅"; title = `Beitrag ${monthLabel(r.e.month)}`; sub = [r.e.playerId ? esc(player(r.e.playerId).name) : "gemeinsam", r.e.note && esc(r.e.note)].filter(Boolean).join(" · ");
    } else {
      const em = (r.e.purpose.match(/^\p{Extended_Pictographic}️?/u) || [])[0];
      icon = em || (r.type === "withdraw" ? "🛍️" : "💶");
      title = esc(em ? r.e.purpose.slice(em.length).trim() : r.e.purpose);
      sub = esc(r.e.note || (r.type === "withdraw" ? "Entnahme" : "Einzahlung"));
    }
    const act = r.type === "game" ? `data-act="kOpenGame" data-id="${r.g.id}"` : `data-act="kEditEntry" data-id="${r.e.id}"`;
    return `<button class="ledger-item ${r.cents < 0 ? "out" : ""}" ${act}>
      <div class="date-block"><b>${d.getDate()}</b><span>${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}</span></div>
      <div class="ic">${icon}</div>
      <div class="info"><div class="ttl">${title}</div><div class="small">${sub}</div></div>
      <div class="amt"><b>${r.cents < 0 ? "−" : "+"} ${fmtEUR(Math.abs(r.cents))}</b><span>${fmtEUR(r.bal)}</span></div></button>`;
  };
  const out = rows.filter((r) => r.type === "withdraw").reduce((s, r) => s - r.cents, 0);
  return seg + `<div class="ledger">${shown.map(item).join("")}</div>
    ${f === "out" ? `<p class="small muted">Insgesamt ausgegeben: <b>${fmtEUR(out)}</b></p>` : ""}
    <p class="small muted">Rechts klein: Kontostand nach der Buchung. Eintrag antippen zum Ändern.</p>`;
}

/* ---------------------------- Formulare ---------------------------- */
let ke = null; // Buchung in Bearbeitung
function openEntry(kind, id) {
  const e = id ? ledger().find((x) => x.id === id) : null;
  ke = e ? { ...e } : { id: null, kind, date: todayISO(), cents: null, purpose: "", note: "" };
  renderEntry();
}
function renderEntry() {
  const out = ke.kind === "withdraw", contrib = ke.kind === "contrib";
  const title = contrib ? `Monatsbeitrag ${monthLabel(ke.month, true)}` : out ? (ke.id ? "Entnahme ändern" : "Geld entnehmen") : ke.id ? "Einzahlung ändern" : "Geld einzahlen";
  const sugg = (out ? PURPOSES_OUT : PURPOSES_IN).map((s) => `<button class="chip ${ke.purpose === s ? "on" : ""}" data-act="kPurpose" data-v="${esc(s)}">${s}</button>`).join("");
  const bal = kasseParts().balance;
  openOverlay(`
    <div class="sheet-head"><button class="icon-btn" data-act="close">✕</button><b>${title}</b><span style="width:44px"></span></div>
    ${out ? `<p class="small muted center" style="margin:0 0 10px">In der Kasse: <b>${fmtEUR(bal + (ke.id ? ke.cents : 0))}</b></p>` : ""}
    <div class="field"><label for="keAmount">Betrag in €</label>
      <input id="keAmount" class="money-in ${out ? "out" : ""}" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${euroInput(ke.cents)}"></div>
    <div class="field"><label for="keDate">${out ? "Wann bezahlt?" : contrib ? "Eingezahlt am" : "Wann eingezahlt?"}</label><input type="date" id="keDate" value="${ke.date}"></div>
    ${contrib ? "" : `
    <div class="field"><label for="kePurpose">${out ? "Wofür?" : "Woher / wofür?"}</label>
      <input id="kePurpose" maxlength="60" value="${esc(ke.purpose)}" placeholder="${out ? "z. B. Ferienwohnung Anzahlung" : "z. B. Kleingeld aus der Spardose"}" autocomplete="off">
      <div class="row wrap" style="margin-top:4px">${sugg}</div></div>`}
    <div class="field"><label for="keNote">Notiz ${contrib ? "" : "(optional)"}</label>
      <input id="keNote" maxlength="120" value="${esc(ke.note || "")}" placeholder="${out ? "z. B. bezahlt von Papa, Beleg im Ordner" : "optional"}" autocomplete="off"></div>
    <button class="btn big ${out ? "red" : "green"}" data-act="kSaveEntry">${out ? "➖ Entnahme speichern" : "💾 Speichern"}</button>
    ${ke.id ? `<button class="btn ghost" style="width:100%;margin-top:12px" data-act="kDeleteEntry">🗑️ ${contrib ? "Haken entfernen" : "Buchung löschen"}</button>` : ""}`);
  if (!ke.id) setTimeout(() => $("#keAmount")?.focus(), 350);
}
function collectEntry() {
  ke.cents = parseEuro($("#keAmount").value);
  ke.date = $("#keDate").value || todayISO();
  if ($("#kePurpose")) ke.purpose = $("#kePurpose").value.trim();
  ke.note = $("#keNote").value.trim();
}
async function saveEntry() {
  collectEntry();
  if (!ke.cents) { toast("Bitte einen Betrag eingeben 💶"); $("#keAmount")?.focus(); return; }
  if (ke.kind !== "contrib" && !ke.purpose) { toast(ke.kind === "withdraw" ? "Bitte eintragen, wofür das Geld war ✍️" : "Bitte eintragen, woher das Geld kommt ✍️"); $("#kePurpose")?.focus(); return; }
  if (ke.kind === "withdraw") {
    const avail = kasseParts().balance + (ke.id ? ledger().find((x) => x.id === ke.id).cents : 0);
    if (ke.cents > avail && !(await confirmBox("Mehr als in der Kasse?", `In der Kasse sind nur ${fmtEUR(avail)}. Der Kontostand wird danach negativ. Trotzdem buchen?`, "Buchen", true))) return;
  }
  const isNew = !ke.id;
  if (isNew) ledger().push({ ...ke, id: uid(), createdAt: Date.now() });
  else Object.assign(ledger().find((x) => x.id === ke.id), ke);
  const k = ke;
  save(); closeOverlay(); render();
  updateKasse(true);
  if (k.kind === "withdraw") { buzz([20, 40]); beep(440, 0.12, "triangle"); toast(`${fmtEUR(k.cents)} entnommen für <b>${esc(k.purpose)}</b> · Rest ${fmtEUR(kasseTotal())}`); }
  else { if (isNew) coinRain(Math.round(k.cents / 200)); toast(`${isNew ? "Eingezahlt" : "Gespeichert"} · <b>${fmtEUR(k.cents)}</b> 🐷`); }
}

function openContribSetup() {
  const c = contribCfg() || { cents: null, players: [], since: thisMonth() };
  const act = S.players.filter((p) => !p.archived || c.players.includes(p.id));
  const sel = new Set(c.players);
  const chips = act.map((p) => `<button class="chip ${sel.has(p.id) ? "on" : ""}" data-act="kContribWho" data-id="${p.id}"><span class="avatar sm" style="background:${p.color}">${p.emoji}</span>${esc(p.name)}</button>`).join("");
  openOverlay(`
    <div class="sheet-head"><button class="icon-btn" data-act="close">✕</button><b>Monatsbeitrag</b><span style="width:44px"></span></div>
    <div class="field"><label for="kcAmount">Betrag pro Monat in €</label><input id="kcAmount" class="money-in" inputmode="decimal" autocomplete="off" placeholder="z. B. 50,00" value="${euroInput(c.cents)}"></div>
    <div class="field"><label>Wer zahlt ein?</label>
      <div class="row wrap" id="kcWho">${chips}</div>
      <span class="small muted">Niemand ausgewählt = ein gemeinsamer Betrag. Ausgewählt = jede Person zahlt den Betrag und wird einzeln abgehakt.</span></div>
    <div class="field"><label for="kcSince">Seit welchem Monat?</label><input type="month" id="kcSince" value="${c.since}"></div>
    <p class="small muted">Eine Änderung des Betrags gilt nur für neue Haken – bereits abgehakte Monate behalten ihren Betrag.</p>
    <button class="btn big green" data-act="kContribSave">💾 Speichern</button>
    ${contribCfg() ? `<button class="btn ghost" style="width:100%;margin-top:12px" data-act="kContribOff">Monatsbeitrag ausschalten</button>` : ""}`);
}

async function toggleContrib(month, pid) {
  const c = contribCfg();
  const e = contribEntry(month, pid);
  if (e) { openEntry("contrib", e.id); return; }
  const p = pid ? player(pid) : null;
  if (month > thisMonth() && !(await confirmBox("Im Voraus zahlen?", `${monthLabel(month, true)} liegt in der Zukunft. Trotzdem schon abhaken?`, "Abhaken"))) return;
  ledger().push({ id: uid(), kind: "contrib", month, playerId: pid, date: todayISO(), cents: c.cents, purpose: "Monatsbeitrag", note: "", createdAt: Date.now() });
  save(); render(); updateKasse(true);
  buzz([15, 30]); coinSound();
  toast(`✓ ${monthLabel(month, true)}${p ? " · " + esc(p.name) : ""} · <b>+${fmtEUR(c.cents)}</b>`);
}

// Erinnerung auf dem Start-Bildschirm
function contribReminder() {
  const open = openContribMonths();
  if (!open.length) return "";
  const txt = open.length === 1 ? `Monatsbeitrag ${monthLabel(open[0].month, true)} noch nicht abgehakt` : `${open.length} Monatsbeiträge noch offen`;
  return `<button class="card reminder" data-act="tab" data-tab="kasse">📅 ${txt} <span>→</span></button>`;
}

/* ---------------------------- Spiel: tatsächlich eingezahlt ---------------------------- */
let pd = null; // { gid, afterFinish, vals: { id: "1,70" } }
const roundUp = (c, step) => Math.ceil(Math.round(c * 100) / 100 / step - 1e-9) * step;
function openPaidDialog(gid, afterFinish = false) {
  const g = game(gid);
  if (!g) return;
  pd = { gid, afterFinish, vals: {} };
  g.playerIds.forEach((id) => (pd.vals[id] = euroInput(hasPaid(g, id) ? g.paid[id] : Math.round(owedCents(g, id)))));
  const lines = g.playerIds.map((id) => {
    const p = player(id);
    return `<div class="paid-line"><span class="avatar sm" style="background:${p.color}">${p.emoji}</span>
      <div class="nm"><b>${esc(p.name)}</b><span class="small">berechnet ${fmtEUR(owedCents(g, id))}</span></div>
      <input class="money-in sm" inputmode="decimal" autocomplete="off" data-paid="${id}" value="${pd.vals[id]}" aria-label="${esc(p.name)} hat eingezahlt">
      <span class="diff" id="pdd-${id}"></span></div>`;
  }).join("");
  openOverlay(`
    <div class="sheet-head"><button class="icon-btn" data-act="close">✕</button><b>Was wurde eingezahlt?</b><span style="width:44px"></span></div>
    <p class="small muted" style="margin:0 0 10px">Spiel vom ${fmtDate(g.date)} · berechnet ${fmtEUR(gameCents(g))}. Trag ein, was jede Person tatsächlich in die Kasse gelegt hat.</p>
    <div class="field"><label>Alle aufrunden</label><div class="seg" style="width:100%;grid-auto-columns:1fr">
      <button data-act="pdRound" data-s="0">genau</button><button data-act="pdRound" data-s="10">10 ct</button>
      <button data-act="pdRound" data-s="50">50 ct</button><button data-act="pdRound" data-s="100">1 €</button></div></div>
    <div class="paid-list">${lines}</div>
    <div class="card" id="pdSum" style="margin-top:14px"></div>
    <button class="btn big green" style="margin-top:14px" data-act="pdSave">💾 Einzahlung speichern</button>
    ${afterFinish ? `<button class="btn ghost" style="width:100%;margin-top:10px" data-act="close">Später eintragen</button>` : g.paid ? `<button class="btn ghost" style="width:100%;margin-top:10px" data-act="pdReset">↩️ Zurück auf „wie berechnet“</button>` : ""}`);
  pdUpdate();
}
function pdUpdate() {
  const g = game(pd.gid);
  let paid = 0, owed = 0;
  g.playerIds.forEach((id) => {
    const o = owedCents(g, id), v = parseEuro(pd.vals[id]);
    const c = v == null ? Math.round(o) : v;
    paid += c; owed += o;
    const d = c - o, el = $("#pdd-" + id);
    if (el) { el.textContent = Math.abs(d) < 0.5 ? "" : (d > 0 ? "+" : "−") + fmtEUR(Math.abs(d)); el.className = "diff " + (d < -0.5 ? "neg" : ""); }
    const inp = $(`[data-paid="${id}"]`);
    if (inp) inp.classList.toggle("bad", pd.vals[id] !== "" && v == null);
  });
  const d = paid - owed;
  $("#pdSum").innerHTML = `<div class="row" style="justify-content:space-between"><b>Eingezahlt</b><b style="font-size:26px">${fmtEUR(paid)}</b></div>
    <div class="small" style="color:#6b6585">berechnet ${fmtEUR(owed)}${Math.abs(d) >= 0.5 ? ` · ${d > 0 ? "aufgerundet <b>+" : "weniger <b>−"}${fmtEUR(Math.abs(d))}</b>` : ""}</div>`;
}
function pdSave() {
  const g = game(pd.gid);
  const bad = g.playerIds.filter((id) => pd.vals[id] !== "" && parseEuro(pd.vals[id]) == null);
  if (bad.length) { toast(`Betrag bei ${bad.map((id) => esc(player(id).name)).join(", ")} prüfen`); return; }
  const paid = {};
  g.playerIds.forEach((id) => { const v = parseEuro(pd.vals[id]); paid[id] = v == null ? Math.round(owedCents(g, id)) : v; });
  const same = g.playerIds.every((id) => Math.abs(paid[id] - owedCents(g, id)) < 0.5);
  if (same) delete g.paid; else g.paid = paid;
  save(); closeOverlay(); pd = null; render(); updateKasse(true);
  const d = gamePaidCents(g) - gameCents(g);
  if (d > 0.5) coinRain(6);
  toast(`Eingezahlt <b>${fmtEUR(gamePaidCents(g))}</b>${Math.abs(d) >= 0.5 ? ` (${d > 0 ? "+" : "−"}${fmtEUR(Math.abs(d))} ${d > 0 ? "aufgerundet" : "weniger"})` : ""} 🐷`);
}
document.addEventListener("input", (e) => { if (pd && e.target.dataset.paid) { pd.vals[e.target.dataset.paid] = e.target.value; pdUpdate(); } });

/* ---------------------------- Aktionen ---------------------------- */
Object.assign(A, {
  openPaid: (d) => openPaidDialog(d.game),
  pdRound: (d) => {
    const g = game(pd.gid), s = +d.s;
    g.playerIds.forEach((id) => { const o = owedCents(g, id); pd.vals[id] = euroInput(s ? roundUp(o, s) : Math.round(o)); const i = $(`[data-paid="${id}"]`); if (i) i.value = pd.vals[id]; });
    pdUpdate(); beep(660, 0.05, "triangle");
  },
  pdSave: () => pdSave(),
  pdReset: () => { const g = game(pd.gid); delete g.paid; save(); closeOverlay(); pd = null; render(); updateKasse(true); toast("Wieder wie berechnet ✅"); },
  kOpenEntry: (d) => openEntry(d.kind),
  kEditEntry: (d) => openEntry(null, d.id),
  kOpenGame: (d) => { ui.tab = "history"; ui.gameId = d.id; render(); scrollTo(0, 0); },
  kPurpose: (d) => { collectEntry(); ke.purpose = d.v; renderEntry(); },
  kSaveEntry: () => saveEntry(),
  kDeleteEntry: async () => {
    const c = ke.kind === "contrib";
    if (!(await confirmBox(c ? "Haken entfernen?" : "Buchung löschen?", c ? `Der Beitrag für ${monthLabel(ke.month, true)} (${fmtEUR(ke.cents)}) wird wieder als offen markiert.` : `${esc(ke.purpose)} (${fmtEUR(ke.cents)}) wird aus dem Kassenbuch gelöscht.`, c ? "Entfernen" : "Löschen", true))) return;
    S.ledger = ledger().filter((x) => x.id !== ke.id);
    save(); closeOverlay(); render(); toast(c ? "Haken entfernt" : "Buchung gelöscht 🗑️");
  },
  kFilter: (d) => { kui.filter = d.f; render(); },
  kYear: (d) => { kui.year = (kui.year || +thisMonth().slice(0, 4)) + +d.d; render(); },
  kToggleContrib: (d) => toggleContrib(d.m, d.p || null),
  kContribSetup: () => openContribSetup(),
  kContribWho: (d, el) => el.classList.toggle("on"),
  kContribSave: () => {
    const cents = parseEuro($("#kcAmount").value);
    if (!cents) { toast("Bitte einen Betrag eingeben 💶"); return; }
    const players = [...document.querySelectorAll("#kcWho .chip.on")].map((b) => b.dataset.id);
    const since = $("#kcSince").value || thisMonth();
    S.settings.contrib = { cents, players, since };
    save(); closeOverlay(); render(); toast("Monatsbeitrag gespeichert ✅");
  },
  kContribOff: async () => {
    if (!(await confirmBox("Monatsbeitrag ausschalten?", "Bisher abgehakte Beiträge bleiben im Kassenbuch.", "Ausschalten", true))) return;
    S.settings.contrib = null; save(); closeOverlay(); render();
  },
});
