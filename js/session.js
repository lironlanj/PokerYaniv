// © 2026 לירון לנגר. כל הזכויות שמורות.
// Session page: live tracking (who came, buy-ins during the night, cash-out) + read-only view.
import { store } from "./store.js";
import { rowProfit, gameWinner, sortGames } from "./stats.js";
import { $, $$, esc, money, plain, dec, dateFmt, todayIso, playerName, avatar, act, toast } from "./util.js";
import { addPeopleDialog, whatsappLink } from "./contacts.js";
import { syncDrive } from "./excel.js";

const editing = new Set(); // closed games the admin re-opened for editing

export async function createSession() {
  const nums = store.state.games.map((g) => g.num || 0);
  const g = {
    id: "g" + Date.now().toString(36),
    num: (nums.length ? Math.max(...nums) : 0) + 1,
    date: todayIso(),
    status: "live",
    mode: "cash",
    buyIn: Number(store.state.settings.buyIn) || 50,
    results: {},
    guestBuyins: 0,
    winner: null,
    winnerGuest: null,
  };
  store.saveGame(g).catch((e) => toast("שגיאה בשמירה: " + e.message, true));
  return g.id;
}

const save = (g, msg) => act(() => store.saveGame(g), msg);
/** Closed sessions also go to the sheet in Drive, once they are safely saved here. */
async function updateSheet() {
  const res = await syncDrive();
  if (res) toast(res.ok ? "האקסל בדרייב עודכן" : `הסשן נשמר, אבל האקסל בדרייב לא עודכן: ${res.error}`, !res.ok);
}
const player = (id) => store.state.players.find((p) => p.id === id) || { id, name: id, type: "guest" };

function totals(g) {
  const rows = [...Object.values(g.results || {}), ...(g.guests || [])];
  const buyins = rows.reduce((s, r) => s + (r.buyins || 0), 0) + (g.guestBuyins || 0);
  const cashed = rows.filter((r) => r.cashout != null && r.cashout !== "");
  const out = cashed.reduce((s, r) => s + Number(r.cashout), 0);
  return { buyins, in: buyins * g.buyIn, out, missing: rows.length - cashed.length };
}

/** Text summary of a closed session, for WhatsApp. */
function summaryText(g) {
  const rows = Object.entries(g.results || {})
    .map(([pid, r]) => ({ name: playerName(pid), p: rowProfit(r, g.buyIn) ?? 0 }))
    .sort((a, b) => b.p - a.p);
  const w = gameWinner(g);
  const fmt = (v) => (v > 0 ? "+" : v < 0 ? "-" : "") + "₪" + Math.abs(v).toLocaleString("he-IL");
  return [
    `♠ פוקר – סשן #${g.num} (${dateFmt(g.date)})`,
    w.id || w.guest ? `💪 ${w.guest || playerName(w.id)}` : "",
    "",
    ...rows.map((r) => `${r.p > 0 ? "🟢" : r.p < 0 ? "🔴" : "⚪"} ${r.name}: ${fmt(r.p)}`),
    "",
    location.origin + location.pathname + `#/session/${g.id}`,
  ].filter((l, i) => l !== "" || i > 1).join("\n");
}

export function renderSession(root, rerender, id) {
  const g0 = store.state.games.find((x) => x.id === id);
  if (!g0) { root.innerHTML = `<p class="muted">הסשן לא נמצא. <a href="#/sessions">חזרה לסשנים</a></p>`; return; }
  const g = structuredClone(g0);
  g.results ||= {};
  const canEdit = store.isAdmin && (g.status === "live" || editing.has(g.id));
  const cash = g.mode !== "profit";
  const t = totals(g);
  const w = gameWinner(g);
  const all = sortGames(store.state.games);
  const idx = all.findIndex((x) => x.id === g.id);
  const prev = all[idx - 1], next = all[idx + 1];

  const seats = Object.entries(g.results).map(([pid, r]) => ({ pid, r, profit: rowProfit(r, g.buyIn) }));
  if (!canEdit) seats.sort((a, b) => (b.profit ?? -1e9) - (a.profit ?? -1e9));

  const statusTag = g.status === "live" ? `<span class="tag live">● חי</span>` : `<span class="tag">סגור</span>`;

  /* ---------- seat rows */
  const counter = (pid, n) => canEdit
    ? `<span class="counter"><button class="icon-btn" data-dec="${pid}" ${n ? "" : "disabled"} title="−½ כניסה (₪${g.buyIn / 2})">−</button><input class="n" type="number" inputmode="decimal" min="0" step="0.5" data-bi="${pid}" value="${n ?? 0}" title="לחיצה לעריכה ידנית"><button class="icon-btn plus" data-inc="${pid}" title="+½ כניסה (₪${g.buyIn / 2})">+</button></span>`
    : `<span class="num">${n == null ? "—" : dec(n)}</span>`;
  const cashCell = (pid, r) => canEdit
    ? `<input type="number" inputmode="numeric" step="10" data-cash="${pid}" value="${r.cashout ?? ""}" placeholder="סכום">`
    : money(r.cashout ?? null, { sign: false, color: false });
  const profitCell = (pid, r, p) => canEdit && !cash
    ? `<input type="number" step="10" data-profit="${pid}" value="${r.profit ?? ""}">`
    : money(p);

  const rowsHtml = seats.map(({ pid, r, profit }) => {
    const p = player(pid);
    return `
    <tr class="seat-row">
      <td><div class="row">${avatar(p, 30)}<a href="#/player/${esc(pid)}"><b>${esc(p.name)}</b></a>${p.type === "guest" ? '<span class="tag">אורח</span>' : ""}${w.id === pid ? " 💪" : ""}</div></td>
      <td>${counter(pid, r.buyins)}</td>
      ${cash ? `<td>${r.buyins != null ? money(-(r.buyins * g.buyIn), { color: false }) : "—"}</td><td>${cashCell(pid, r)}</td>` : ""}
      <td><b>${profitCell(pid, r, profit)}</b></td>
      ${canEdit ? `<td><button class="btn sm ghost" data-remove="${pid}" title="הסרה">✕</button></td>` : ""}
    </tr>`;
  }).join("");

  /* ---------- who came */
  const free = store.state.players.filter((p) => p.active !== false && !g.results[p.id]);
  const regulars = free.filter((p) => p.type !== "guest");
  const guests = free.filter((p) => p.type === "guest");
  const addBlock = canEdit ? `
    <div class="card section">
      <div class="spread"><h2 style="margin:0">מי הגיע?</h2>
        <button class="btn primary" id="add-people">📱 מאנשי הקשר / אורח חדש</button></div>
      <div class="pills" style="margin-top:.7rem">${regulars.map((p) => `<button class="pill" data-add="${p.id}">+ ${esc(p.name)}</button>`).join("") || '<span class="muted small">כל הקבועים כבר בשולחן</span>'}</div>
      ${guests.length ? `<div class="muted small" style="margin:.7rem 0 .3rem">אורחים מהעבר</div>
      <div class="pills">${guests.map((p) => `<button class="pill" data-add="${p.id}">+ ${esc(p.name)}</button>`).join("")}</div>` : ""}
      ${!cash ? `<label class="row small muted" style="margin-top:.7rem">כניסות אורחים ללא שם <input type="number" id="guest-buyins" min="0" step="0.5" value="${g.guestBuyins || 0}" style="width:5rem"></label>` : ""}
    </div>` : "";

  /* ---------- balance */
  const diff = t.out - t.in;
  const balance = cash ? `
    <div class="balance ${t.missing ? "" : diff === 0 ? "ok" : "bad"}">
      <div class="spread">
        <span>נכנס לקופה: <b>${money(t.in, { sign: false, color: false })}</b> <span class="muted small">(${dec(t.buyins)} כניסות × ₪${g.buyIn})</span></span>
        <span>יצא: <b>${money(t.out, { sign: false, color: false })}</b></span>
        <span>${t.missing ? `<span class="muted">חסר סכום יציאה ל-${t.missing}</span>` : diff === 0 ? '<span class="pos">✓ הקופה מאוזנת</span>' : `<span class="neg">הפרש ${money(diff)}</span>`}</span>
      </div>
    </div>` : (g.guestBuyins ? `<div class="balance muted small">כניסות אורחים ללא שם: ${g.guestBuyins}</div>` : "");

  const winnerSel = canEdit ? `
    <label class="field">מנצח
      <select id="winner">
        <option value="">אוטומטי (הרווח הגבוה)</option>
        ${Object.keys(g.results).map((pid) => `<option value="p:${esc(pid)}" ${g.winner === pid ? "selected" : ""}>${esc(playerName(pid))}</option>`).join("")}
        ${g.winnerGuest ? `<option value="g:${esc(g.winnerGuest)}" selected>${esc(g.winnerGuest)} (אורח)</option>` : ""}
      </select>
    </label>` : "";

  root.innerHTML = `
    <div class="spread">
      <div>
        <div class="muted small"><a href="#/sessions">סשנים</a> / #${g.num}</div>
        <h1 style="margin:.2rem 0">${dateFmt(g.date, true)} ${statusTag}</h1>
        <div class="muted small">${seats.length} שחקנים · כניסה ₪${g.buyIn}${w.id || w.guest ? ` · מנצח: <b class="gold">${esc(w.guest || playerName(w.id))}</b>` : ""}</div>
      </div>
      <div class="row">
        ${g.status === "closed" ? `<a class="btn sm" target="_blank" rel="noopener" href="${whatsappLink(summaryText(g))}">שיתוף בווטסאפ</a>` : ""}
        ${prev ? `<a class="btn sm" href="#/session/${prev.id}">→ הקודם</a>` : ""}
        ${next ? `<a class="btn sm" href="#/session/${next.id}">הבא ←</a>` : ""}
      </div>
    </div>

    ${canEdit ? `
    <div class="card section row">
      <label class="field">תאריך <input type="date" id="date" value="${g.date}"></label>
      <label class="field">מס׳ סשן <input type="number" id="num" value="${g.num}" style="width:5rem"></label>
      <label class="field">סכום כניסה ₪ <input type="number" id="buyin" value="${g.buyIn}" style="width:6rem"></label>
      ${winnerSel}
    </div>` : ""}

    ${addBlock}

    <div class="section">
      <div class="table-wrap"><table>
        <thead><tr><th>שחקן</th><th>כניסות</th>${cash ? "<th>הושקע</th><th>יצא עם</th>" : ""}<th>רווח / הפסד</th>${canEdit ? "<th></th>" : ""}</tr></thead>
        <tbody>${rowsHtml || `<tr><td colspan="6" class="muted">עוד אין שחקנים בשולחן</td></tr>`}</tbody>
      </table></div>
    </div>
    <div class="section">${balance}</div>

    ${store.isAdmin ? `
    <div class="section row">
      ${g.status === "live" ? `<button class="btn primary" id="close">סיום סשן ונעילה</button>` : ""}
      ${g.status === "closed" && !canEdit ? `<button class="btn" id="edit">עריכה</button>` : ""}
      ${g.status === "closed" && canEdit ? `<button class="btn primary" id="done">סיום עריכה</button>` : ""}
      <span style="flex:1"></span>
      <button class="btn danger" id="delete">מחיקת סשן</button>
    </div>` : ""}`;

  if (!store.isAdmin) return;

  /* ---------- handlers */
  const STEP = 0.5; // +/− move in half buy-ins (₪50 when the buy-in is ₪100)
  const seat = (pid) => { if (!g.results[pid]) g.results[pid] = cash ? { buyins: 1 } : { profit: 0 }; };

  $$("[data-add]", root).forEach((b) => b.addEventListener("click", () => { seat(b.dataset.add); save(g); }));
  $("#add-people", root)?.addEventListener("click", async () => {
    const ids = await addPeopleDialog({ title: "מי הצטרף?", defaultType: "guest" });
    if (!ids.length) return;
    const fresh = structuredClone(store.state.games.find((x) => x.id === g.id));
    fresh.results ||= {};
    ids.forEach((pid) => { if (!fresh.results[pid]) fresh.results[pid] = cash ? { buyins: 1 } : { profit: 0 }; });
    save(fresh);
  });
  $("#guest-buyins", root)?.addEventListener("change", (e) => { g.guestBuyins = Math.max(0, Number(e.target.value) || 0); save(g); });
  $$("[data-inc]", root).forEach((b) => b.addEventListener("click", () => {
    const r = g.results[b.dataset.inc]; r.buyins = (r.buyins || 0) + STEP; save(g);
  }));
  $$("[data-dec]", root).forEach((b) => b.addEventListener("click", () => {
    const r = g.results[b.dataset.dec]; r.buyins = Math.max(0, (r.buyins || 0) - STEP); save(g);
  }));
  $$("[data-bi]", root).forEach((inp) => {
    inp.addEventListener("focus", () => inp.select());
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") inp.blur(); });
    inp.addEventListener("change", () => {
      const r = g.results[inp.dataset.bi];
      const v = Number(inp.value);
      r.buyins = Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : 0;
      if (r.cashout != null && r.cashout !== "") r.profit = rowProfit(r, g.buyIn);
      save(g);
    });
  });
  $$("[data-cash]", root).forEach((inp) => inp.addEventListener("change", () => {
    const r = g.results[inp.dataset.cash];
    r.cashout = inp.value === "" ? null : Number(inp.value);
    r.profit = rowProfit(r, g.buyIn);
    save(g);
  }));
  $$("[data-profit]", root).forEach((inp) => inp.addEventListener("change", () => {
    g.results[inp.dataset.profit].profit = inp.value === "" ? null : Number(inp.value);
    save(g);
  }));
  $$("[data-remove]", root).forEach((b) => b.addEventListener("click", () => {
    if (!confirm(`להסיר את ${playerName(b.dataset.remove)} מהסשן?`)) return;
    delete g.results[b.dataset.remove];
    save(g);
  }));
  $("#date", root)?.addEventListener("change", (e) => { g.date = e.target.value; save(g); });
  $("#num", root)?.addEventListener("change", (e) => { g.num = Number(e.target.value); save(g); });
  $("#buyin", root)?.addEventListener("change", (e) => {
    g.buyIn = Number(e.target.value) || 50;
    Object.values(g.results).forEach((r) => { if (r.cashout != null) r.profit = rowProfit(r, g.buyIn); });
    save(g);
  });
  $("#winner", root)?.addEventListener("change", (e) => {
    const v = e.target.value;
    g.winner = v.startsWith("p:") ? v.slice(2) : null;
    g.winnerGuest = v.startsWith("g:") ? v.slice(2) : null;
    save(g);
  });

  const finalize = () => {
    if (!Object.keys(g.results).length) { toast("אין שחקנים בסשן", true); return false; }
    if (cash) {
      if (t.missing && !confirm(`חסר סכום יציאה ל-${t.missing} שחקנים (ייחשב 0). לסגור בכל זאת?`)) return false;
      if (!t.missing && diff !== 0 && !confirm(`הקופה לא מאוזנת (הפרש ₪${plain(diff)}). לסגור בכל זאת?`)) return false;
      Object.values(g.results).forEach((r) => {
        if (r.cashout == null || r.cashout === "") r.cashout = 0;
        r.profit = rowProfit(r, g.buyIn);
      });
    }
    g.status = "closed";
    return true;
  };
  $("#close", root)?.addEventListener("click", () => { if (finalize()) save(g, "הסשן נסגר ונשמר").then((ok) => ok && updateSheet()); });
  $("#edit", root)?.addEventListener("click", () => { editing.add(g.id); rerender(); });
  $("#done", root)?.addEventListener("click", () => { if (finalize()) { editing.delete(g.id); save(g, "נשמר").then((ok) => ok && updateSheet()); } });
  $("#delete", root)?.addEventListener("click", () => {
    if (!confirm(`למחוק לצמיתות את סשן #${g.num} (${dateFmt(g.date)})? אין דרך לשחזר.`)) return;
    store.deleteGame(g.id).then(() => g.status === "closed" && updateSheet(), (e) => toast("שגיאה: " + e.message, true));
    toast("הסשן נמחק");
    location.hash = "#/sessions";
  });
}
