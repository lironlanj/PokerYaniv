// © 2026 לירון לנגר. כל הזכויות שמורות.
// Read-only views: dashboard, sessions list, players, player page, stats.
import { store } from "./store.js";
import {
  closedGames, sortGames, playerStats, cumulativeSeries, byYear, groupRecords,
  headToHead, histogram, gameWinner, gamePot, rowProfit, statBuyins,
} from "./stats.js";
import {
  $, $$, esc, money, plain, dec, pct, dateFmt, avatar, playerColor, playerName, playerLink,
  isPast, formDots, periodPills, filterByPeriod, filterAdjByPeriod, getPeriod, setPeriod, sortableTable, bindSortable,
  chart, moneyTick,
} from "./util.js";

const regulars = () => store.state.players.filter((p) => p.type !== "guest");
const liveGames = () => store.state.games.filter((g) => g.status === "live");

function bindPeriod(root, rerender) {
  $$("[data-period]", root).forEach((b) =>
    b.addEventListener("click", () => { setPeriod(b.dataset.period); rerender(); }));
}

function winnerLabel(g) {
  const w = gameWinner(g);
  if (w.guest) return `${esc(w.guest)} <span class="tag">אורח</span>`;
  return w.id ? `<span class="winner-mark">${esc(playerName(w.id))}</span>` : "—";
}

function liveBanner() {
  return liveGames()
    .map((g) => `<a class="live-banner" href="#/session/${g.id}">
      <div><span class="tag live">● חי עכשיו</span> &nbsp;<b>סשן #${g.num}</b> · ${dateFmt(g.date, true)}</div>
      <div class="muted">${Object.keys(g.results || {}).length} שחקנים · ${dec(statBuyins(Object.values(g.results || {}).reduce((s, r) => s + (r.buyins || 0), 0), g.buyIn))} כניסות ←</div>
    </a>`)
    .join("");
}

// "כולל אורחים" toggle: guests ranked alongside regulars (remembered per device)
const showGuests = () => localStorage.getItem("showGuests") === "1";
const ranked = () => (showGuests() ? store.state.players : regulars());
const guestTag = (p) => (p.type === "guest" ? ' <span class="tag">אורח</span>' : "");
const guestToggle = () =>
  `<label class="pill ${showGuests() ? "active" : ""}" style="cursor:pointer"><input type="checkbox" data-guests hidden ${showGuests() ? "checked" : ""}>כולל אורחים</label>`;
function bindGuestToggle(root, rerender) {
  $("[data-guests]", root)?.addEventListener("change", (e) => {
    localStorage.setItem("showGuests", e.target.checked ? "1" : "0");
    rerender();
  });
}

const adjsFor = (games) => filterAdjByPeriod(store.state.adjustments, games);

/** Running total over a player's sessions, with balance corrections folded in at their date. */
function runningTotal(rows, adjList = []) {
  const pending = [...adjList].sort((a, b) => a.date.localeCompare(b.date));
  let run = 0;
  return rows.map((r, i) => {
    while (pending.length && (pending[0].date <= r.g.date || i === rows.length - 1)) run += Number(pending.shift().amount || 0);
    return (run += r.profit);
  });
}

/** Total profit, marked when it includes a balance correction. */
function totalCell(s) {
  if (!s.adj) return money(s.total);
  return `<span title="כולל תיקון יתרה של ₪${plain(s.adj)}">${money(s.total)}<sup class="muted">*</sup></span>`;
}

/** Leaderboard rows for a set of games. */
function leaderboard(games) {
  const adjs = adjsFor(games);
  return ranked()
    .map((p) => ({ p, s: playerStats(p.id, games, adjs) }))
    .filter((x) => x.s.n > 0);
}

function cumulativeChart(canvas, games, players) {
  const { labels, series } = cumulativeSeries(players, games, adjsFor(games));
  chart(canvas, {
    type: "line",
    data: {
      labels: labels.map((d) => dateFmt(d)),
      datasets: series.map((s) => ({
        label: s.player.name, data: s.data, borderColor: playerColor(s.player.id),
        backgroundColor: playerColor(s.player.id), borderWidth: 2, pointRadius: 0, tension: .2,
      })),
    },
    options: {
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { position: "bottom" },
        tooltip: {
          itemSort: (a, b) => b.parsed.y - a.parsed.y,
          callbacks: { label: (c) => `${c.dataset.label}: ${moneyTick(c.parsed.y)}` },
        },
      },
      scales: { y: { ticks: { callback: moneyTick } }, x: { ticks: { maxTicksLimit: 10 } } },
    },
  });
}

/* ================================================================ HOME */
export function renderHome(root, rerender) {
  const all = closedGames(store.state.games);
  const games = filterByPeriod(all);
  const lb = leaderboard(games);
  const rec = groupRecords(ranked(), games);
  const last = all[all.length - 1];
  // Guests get their own table unless "כולל אורחים" already merges them into the ranking
  const guestRows = showGuests() ? [] : store.state.players
    .filter((p) => p.type === "guest")
    .map((p) => ({ p, s: playerStats(p.id, games, adjsFor(games)) }))
    .filter((x) => x.s.n > 0);
  const top = [...lb].sort((a, b) => b.s.total - a.s.total)[0];

  root.innerHTML = `
    ${liveBanner()}
    <div class="spread">
      <h1>לוח המובילים</h1>
      <div class="row">${guestToggle()}${periodPills()}</div>
    </div>
    <div class="kpis section">
      <div class="kpi"><div class="label">סשנים</div><div class="value">${games.length}</div><div class="sub">ממוצע ${dec(rec.avgPlayers)} שחקנים</div></div>
      <div class="kpi"><div class="label">כסף שעבר ידיים</div><div class="value">${money(rec.money, { sign: false, color: false })}</div><div class="sub">סך הרווחים של המנצחים</div></div>
      <div class="kpi"><div class="label">מוביל התקופה</div><div class="value">${top ? esc(top.p.name) : "—"}</div><div class="sub">${top ? money(top.s.total) : ""}</div></div>
      <div class="kpi"><div class="label">סשן אחרון</div><div class="value">${last ? dateFmt(last.date) : "—"}</div><div class="sub">${last ? winnerLabel(last) : ""}</div></div>
    </div>

    <div class="section">
      ${sortableTable("home-lb", [
        { key: "rank", label: "#", html: (r, i) => i + 1, cls: "rank", sortable: false },
        { key: "name", label: "שחקן", value: (r) => r.p.name, html: (r) => playerLink(r.p.id) + guestTag(r.p) },
        { key: "total", label: "רווח כולל", value: (r) => r.s.total, html: (r) => totalCell(r.s) },
        { key: "n", label: "סשנים", value: (r) => r.s.n },
        { key: "avg", label: "ממוצע לסשן", value: (r) => r.s.avg, html: (r) => money(r.s.avg) },
        { key: "wins", label: "נצחונות 💪", value: (r) => r.s.wins },
        { key: "up", label: "% סשנים ברווח", value: (r) => r.s.upRate, html: (r) => pct(r.s.upRate) },
        { key: "last10", label: "10 אחרונים", value: (r) => r.s.last10, html: (r) => money(r.s.last10) },
        { key: "form", label: "פורמה", html: (r) => formDots(r.s.form), sortable: false },
      ], lb, { defaultSort: { key: "total", dir: -1 }, rowAttrs: (r) => `class="link${isPast(r.p.id) ? " past" : ""}" data-go="#/player/${r.p.id}"` })}
    </div>

    ${guestRows.length ? `
    <div class="section">
      <div class="spread"><h2>אורחים</h2><span class="muted small">לא נכללים בדירוג החברים · מהסשנים שנרשמו באפליקציה</span></div>
      ${sortableTable("home-guests", [
        { key: "name", label: "אורח", value: (r) => r.p.name, html: (r) => playerLink(r.p.id) },
        { key: "total", label: "רווח כולל", value: (r) => r.s.total, html: (r) => totalCell(r.s) },
        { key: "n", label: "סשנים", value: (r) => r.s.n },
        { key: "avg", label: "ממוצע לסשן", value: (r) => r.s.avg, html: (r) => money(r.s.avg) },
        { key: "wins", label: "נצחונות 💪", value: (r) => r.s.wins },
        { key: "up", label: "% סשנים ברווח", value: (r) => r.s.upRate, html: (r) => pct(r.s.upRate) },
        { key: "form", label: "פורמה", html: (r) => formDots(r.s.form), sortable: false },
      ], guestRows, { defaultSort: { key: "total", dir: -1 }, rowAttrs: (r) => `class="link" data-go="#/player/${r.p.id}"` })}
    </div>` : ""}

    <div class="card section">
      <div class="spread"><h2>רווח מצטבר</h2><span class="muted small">לחיצה על שם במקרא מסתירה/מציגה</span></div>
      <div class="chart-box tall"><canvas id="cum"></canvas></div>
    </div>

    <div class="section">
      <div class="spread"><h2>סשנים אחרונים</h2><a class="btn sm" href="#/sessions">לכל הסשנים</a></div>
      <div class="grid g3">${all.slice(-6).reverse().map(sessionCard).join("")}</div>
    </div>`;

  bindPeriod(root, rerender);
  bindGuestToggle(root, rerender);
  bindSortable(root, rerender);
  $$("[data-go]", root).forEach((tr) => tr.addEventListener("click", () => (location.hash = tr.dataset.go)));
  cumulativeChart($("#cum", root), games, lb.map((x) => x.p));
}

function sessionCard(g) {
  const rows = Object.entries(g.results || {}).map(([pid, r]) => ({ pid, p: rowProfit(r, g.buyIn || 50) }));
  const scored = rows.filter((r) => r.p != null).sort((a, b) => b.p - a.p); // some old rows have entries but no result
  const show = [...scored.slice(0, 2), ...(scored.length > 3 ? [scored[scored.length - 1]] : scored.slice(2, 3))];
  return `<a class="card session-card" href="#/session/${g.id}">
    <div class="top"><span class="date">${dateFmt(g.date)}</span><span class="muted small">#${g.num} · ${rows.length} שחקנים</span></div>
    <div class="small" style="margin-top:.2rem">${winnerLabel(g)}</div>
    <div class="mini-results">${show.map((r) => `<div><span>${esc(playerName(r.pid))}</span>${money(r.p)}</div>`).join("")}</div>
  </a>`;
}

/* ============================================================ SESSIONS */
export function renderSessions(root, rerender) {
  const games = sortGames(store.state.games).reverse();
  const years = [...new Set(games.map((g) => g.date.slice(0, 4)))];
  const yearSel = root.dataset.year && years.includes(root.dataset.year) ? root.dataset.year : years[0];

  const list = games.filter((g) => g.date.startsWith(yearSel || ""));
  root.innerHTML = `
    ${liveBanner()}
    <div class="spread">
      <h1>סשנים</h1>
      <button class="btn primary admin-only" id="new-session">+ סשן חדש</button>
    </div>
    <div class="pills section">${years.map((y) => `<button class="pill ${y === yearSel ? "active" : ""}" data-year="${y}">${y}</button>`).join("")}</div>
    <div class="section">
      ${sortableTable("sessions", [
        { key: "num", label: "#", value: (g) => g.num },
        { key: "date", label: "תאריך", value: (g) => g.date, html: (g) => `<b>${dateFmt(g.date)}</b> ${g.status === "live" ? '<span class="tag live">חי</span>' : ""}` },
        { key: "players", label: "שחקנים", value: (g) => Object.keys(g.results || {}).length + (g.guests || []).length },
        { key: "pot", label: "קופה", value: (g) => gamePot(g), html: (g) => money(gamePot(g), { sign: false, color: false }) },
        { key: "winner", label: "מנצח", html: winnerLabel, sortable: false },
        { key: "top", label: "רווח גבוה", value: (g) => Math.max(...Object.values(g.results || {}).map((r) => rowProfit(r, g.buyIn || 50) ?? -Infinity)), html: (g) => money(Math.max(...Object.values(g.results || {}).map((r) => rowProfit(r, g.buyIn || 50) ?? -Infinity))) },
      ], list, { defaultSort: { key: "date", dir: -1 }, rowAttrs: (g) => `class="link" data-go="#/session/${g.id}"` })}
    </div>`;

  $$("[data-year]", root).forEach((b) => b.addEventListener("click", () => { root.dataset.year = b.dataset.year; rerender(); }));
  $$("[data-go]", root).forEach((tr) => tr.addEventListener("click", () => (location.hash = tr.dataset.go)));
  bindSortable(root, rerender);
  $("#new-session", root)?.addEventListener("click", () => (location.hash = "#/session/new"));
}

/* ============================================================= PLAYERS */
export function renderPlayers(root, rerender) {
  const games = filterByPeriod(closedGames(store.state.games));
  const cards = ranked()
    .map((p) => ({ p, s: playerStats(p.id, games, adjsFor(games)) }))
    .filter((x) => x.p.type !== "guest" || x.s.n > 0)
    .sort((a, b) => b.s.total - a.s.total);
  root.innerHTML = `
    <div class="spread"><h1>שחקנים</h1><div class="row">${guestToggle()}${periodPills()}</div></div>
    <div class="grid g3 section">
      ${cards.map(({ p, s }) => `
        <a class="card player-card${p.active === false ? " past" : ""}" href="#/player/${p.id}">
          <div class="row">${avatar(p)}<div><div class="name">${esc(p.name)}</div>
            <div class="muted small">${s.n} סשנים${p.active === false ? " · לא פעיל" : ""}</div></div></div>
          <div class="big">${money(s.total)}</div>
          <div class="spread small"><span class="muted">ממוצע ${money(s.avg)}</span><span>💪 ${s.wins}</span>${formDots(s.form)}</div>
          <div class="chart-box sm" style="height:70px;margin-top:.5rem"><canvas data-spark="${p.id}"></canvas></div>
        </a>`).join("")}
    </div>
    ${(() => {
      const guests = showGuests() ? [] : store.state.players.filter((p) => p.type === "guest");
      return guests.length ? `
      <div class="section"><h2>אורחים</h2><p class="muted small" style="margin-top:-.3rem">לא נספרים בטבלאות. מנהל יכול להפוך אורח לקבוע במסך ניהול.</p>
        <div class="pills">${guests.map((p) => `<a class="pill" href="#/player/${esc(p.id)}">${esc(p.name)} · ${playerStats(p.id, closedGames(store.state.games)).n}</a>`).join("")}</div>
      </div>` : "";
    })()}`;
  bindPeriod(root, rerender);
  bindGuestToggle(root, rerender);
  for (const { p, s } of cards) {
    const data = runningTotal(s.rows, s.adjList);
    chart($(`[data-spark="${p.id}"]`, root), {
      type: "line",
      data: { labels: data.map((_, i) => i), datasets: [{ data, borderColor: playerColor(p.id), borderWidth: 2, pointRadius: 0, fill: false, tension: .25 }] },
      options: { plugins: { legend: { display: false }, tooltip: { enabled: false } }, scales: { x: { display: false }, y: { display: false } }, animation: false },
    });
  }
}

/* ======================================================== PLAYER PAGE */
export function renderPlayer(root, rerender, pid) {
  const p = store.state.players.find((x) => x.id === pid);
  if (!p) { root.innerHTML = `<p>שחקן לא נמצא</p>`; return; }
  const games = filterByPeriod(closedGames(store.state.games));
  const s = playerStats(pid, games, adjsFor(games));
  const yr = byYear([p], closedGames(store.state.games), store.state.adjustments || []);
  const others = ranked().filter((o) => o.id !== pid);
  const h2h = others.map((o) => ({ o, ...headToHead(pid, o.id, games) })).filter((x) => x.together > 0);
  const streakTxt = s.streak > 0 ? `${s.streak} ברווח` : s.streak < 0 ? `${-s.streak} בהפסד` : "—";

  const k = (label, value, sub = "") => `<div class="kpi"><div class="label">${label}</div><div class="value">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ""}</div>`;

  root.innerHTML = `
    <div class="spread">
      <div class="row">${avatar(p, 56)}<div><h1 style="margin:0">${esc(p.name)} ${p.type === "guest" ? '<span class="tag">אורח</span>' : ""}</h1><div class="muted small">${s.n} סשנים · נוכחות ${pct(s.attendance)}</div></div></div>
      ${periodPills()}
    </div>

    <div class="kpis section">
      ${k("רווח כולל", money(s.total), s.adj ? `כולל תיקון יתרה ${money(s.adj)}` : "")}
      ${k("ממוצע לסשן", money(s.avg), `סטיית תקן ₪${plain(s.sd)}`)}
      ${k("נצחונות 💪", s.wins, `${pct(s.winRate)} מהסשנים`)}
      ${k("סשנים ברווח", pct(s.upRate), `${s.up} ברווח · ${s.down} בהפסד · ${s.even} מאוזן`)}
      ${k("הסשן הטוב", money(s.best))}
      ${k("הסשן הגרוע", money(s.worst))}
      ${k("רצף נוכחי", streakTxt, `שיא: ${s.longestUp} ברווח / ${s.longestDown} בהפסד`)}
      ${k("10 אחרונים", money(s.last10), formDots(s.form))}
      ${k("ממוצע כניסות", s.avgBuyins == null ? "—" : dec(s.avgBuyins), s.buyinGames ? `מתוך ${s.buyinGames} סשנים עם נתון` : "אין נתוני כניסות")}
      ${k("ROI", s.roi == null ? "—" : `<span class="${s.roi >= 0 ? "pos" : "neg"}">${pct(s.roi)}</span>`, s.invested ? `על ₪${plain(s.invested)} שהושקעו` : "")}
      ${k("שיא מצטבר", money(s.peak))}
      ${k("נפילה מקסימלית", money(-s.maxDD), "מהשיא לשפל")}
    </div>

    <div class="grid g2 section">
      <div class="card"><h2>רווח מצטבר</h2><div class="chart-box"><canvas id="p-cum"></canvas></div></div>
      <div class="card"><h2>תוצאה לפי סשן <span class="muted small">(40 אחרונים)</span></h2><div class="chart-box"><canvas id="p-bars"></canvas></div></div>
      <div class="card"><h2>התפלגות תוצאות</h2><div class="chart-box"><canvas id="p-hist"></canvas></div></div>
      <div class="card"><h2>לפי שנה</h2>
        <div class="table-wrap"><table><thead><tr><th>שנה</th><th>רווח</th></tr></thead><tbody>
        ${yr.years.map((y) => `<tr><td>${y}</td><td>${money(yr.rows[0].byYear[y] ?? null)}</td></tr>`).join("")}
        </tbody></table></div>
      </div>
    </div>

    <div class="section">
      <h2>ראש בראש</h2>
      <p class="muted small" style="margin-top:-.3rem">בסשנים ששניהם שיחקו – מי סיים מעל מי, וסך הרווח של כל אחד באותם ערבים</p>
      ${sortableTable("h2h", [
        { key: "o", label: "יריב", value: (r) => r.o.name, html: (r) => playerLink(r.o.id) },
        { key: "t", label: "משחקים יחד", value: (r) => r.together },
        { key: "a", label: `${esc(p.name)} מעל`, value: (r) => r.aAhead },
        { key: "b", label: "היריב מעל", value: (r) => r.bAhead },
        { key: "rate", label: "% עליונות", value: (r) => r.aAhead / r.together, html: (r) => pct(r.aAhead / r.together) },
        { key: "as", label: `רווח ${esc(p.name)}`, value: (r) => r.aSum, html: (r) => money(r.aSum) },
        { key: "bs", label: "רווח היריב", value: (r) => r.bSum, html: (r) => money(r.bSum) },
      ], h2h, { defaultSort: { key: "t", dir: -1 } })}
    </div>

    ${s.adjList.length ? `
    <div class="section">
      <h2>תיקוני יתרה</h2>
      <p class="muted small" style="margin-top:-.3rem">נכללים ברווח הכולל ובשנה שלהם בלבד – לא בממוצע, נצחונות, רצפים או מספר סשנים.</p>
      <div class="table-wrap"><table><thead><tr><th>תאריך</th><th>סכום</th><th>הערה</th></tr></thead><tbody>
        ${s.adjList.map((a) => `<tr><td>${dateFmt(a.date)}</td><td>${money(Number(a.amount))}</td><td>${esc(a.note || "")}</td></tr>`).join("")}
      </tbody></table></div>
    </div>` : ""}

    <div class="section">
      <h2>היסטוריה</h2>
      ${sortableTable("p-hist", [
        { key: "date", label: "תאריך", value: (r) => r.g.date, html: (r) => `<a href="#/session/${r.g.id}">${dateFmt(r.g.date)}</a>` },
        { key: "num", label: "#", value: (r) => r.g.num },
        { key: "profit", label: "תוצאה", value: (r) => r.profit, html: (r) => money(r.profit) },
        { key: "buyins", label: "כניסות", value: (r) => r.buyins, html: (r) => dec(r.buyins) },
        { key: "win", label: "", html: (r) => (gameWinner(r.g).id === pid ? "💪" : ""), sortable: false },
      ], s.rows, { defaultSort: { key: "date", dir: -1 } })}
    </div>`;

  bindPeriod(root, rerender);
  bindGuestToggle(root, rerender);
  bindSortable(root, rerender);
  const color = playerColor(pid);
  chart($("#p-cum", root), {
    type: "line",
    data: { labels: s.rows.map((r) => dateFmt(r.g.date)), datasets: [{ label: p.name, data: runningTotal(s.rows, s.adjList), borderColor: color, backgroundColor: color + "33", fill: true, pointRadius: 0, tension: .2 }] },
    options: { plugins: { legend: { display: false } }, scales: { y: { ticks: { callback: moneyTick } }, x: { ticks: { maxTicksLimit: 8 } } } },
  });
  const last40 = s.rows.slice(-40);
  chart($("#p-bars", root), {
    type: "bar",
    data: { labels: last40.map((r) => dateFmt(r.g.date)), datasets: [{ data: last40.map((r) => r.profit), backgroundColor: last40.map((r) => (r.profit >= 0 ? "#3ccf7f" : "#ff6b6b")) }] },
    options: { plugins: { legend: { display: false } }, scales: { y: { ticks: { callback: moneyTick } }, x: { ticks: { maxTicksLimit: 8 } } } },
  });
  const hist = histogram(s.rows.map((r) => r.profit), 100);
  chart($("#p-hist", root), {
    type: "bar",
    data: { labels: hist.labels.map((x) => moneyTick(x)), datasets: [{ label: "סשנים", data: hist.counts, backgroundColor: hist.labels.map((x) => (x >= 0 ? "#3ccf7f" : "#ff6b6b")) }] },
    options: { plugins: { legend: { display: false } } },
  });
}

/* =============================================================== STATS */
export function renderStats(root, rerender) {
  const all = closedGames(store.state.games);
  const games = filterByPeriod(all);
  const lb = leaderboard(games);
  const rec = groupRecords(ranked(), games);
  const yr = byYear(ranked(), all, store.state.adjustments || []);
  const ps = lb.map((x) => x.p);
  const card = (title, r, fmt) => `<div class="kpi"><div class="label">${title}</div><div class="value">${r ? fmt(r) : "—"}</div>${r?.g ? `<div class="sub"><a href="#/session/${r.g.id}">${dateFmt(r.g.date)}</a>${r.who ? " · " + esc(r.who) : ""}</div>` : ""}</div>`;

  // heat colour for the yearly table
  const maxAbs = Math.max(1, ...yr.rows.flatMap((r) => Object.values(r.byYear).map(Math.abs)));
  const heat = (v) => {
    if (v == null) return "";
    const a = Math.min(1, Math.abs(v) / maxAbs) * .55 + .05;
    return `background:${v >= 0 ? `rgba(60,207,127,${a})` : `rgba(255,107,107,${a})`}`;
  };

  root.innerHTML = `
    <div class="spread"><h1>סטטיסטיקות</h1><div class="row">${guestToggle()}${periodPills()}</div></div>

    <div class="kpis section">
      ${card("הרווח הגדול בסשן", rec.bigWin, (r) => money(r.v))}
      ${card("ההפסד הגדול בסשן", rec.bigLoss, (r) => money(r.v))}
      ${card("הקופה הגדולה", rec.bigPot, (r) => money(r.v, { sign: false, color: false }))}
      ${card("הכי הרבה שחקנים", rec.mostPlayers, (r) => r.v)}
    </div>

    <div class="section">
      <h2>טבלה מלאה</h2>
      ${sortableTable("stats-full", [
        { key: "name", label: "שחקן", value: (r) => r.p.name, html: (r) => playerLink(r.p.id) + guestTag(r.p) },
        { key: "n", label: "סשנים", value: (r) => r.s.n },
        { key: "att", label: "נוכחות", value: (r) => r.s.attendance, html: (r) => pct(r.s.attendance) },
        { key: "total", label: "רווח", value: (r) => r.s.total, html: (r) => totalCell(r.s) },
        { key: "avg", label: "ממוצע", value: (r) => r.s.avg, html: (r) => money(r.s.avg) },
        { key: "sd", label: "סטיית תקן", title: "תנודתיות – כמה התוצאות מתפזרות", value: (r) => r.s.sd, html: (r) => "₪" + plain(r.s.sd) },
        { key: "wins", label: "💪", value: (r) => r.s.wins },
        { key: "wr", label: "% נצחון", value: (r) => r.s.winRate, html: (r) => pct(r.s.winRate) },
        { key: "up", label: "% ברווח", value: (r) => r.s.upRate, html: (r) => pct(r.s.upRate) },
        { key: "best", label: "שיא", value: (r) => r.s.best, html: (r) => money(r.s.best) },
        { key: "worst", label: "שפל", value: (r) => r.s.worst, html: (r) => money(r.s.worst) },
        { key: "lu", label: "רצף ברווח", value: (r) => r.s.longestUp },
        { key: "ld", label: "רצף בהפסד", value: (r) => r.s.longestDown },
        { key: "bi", label: "כניסות/סשן", value: (r) => r.s.avgBuyins, html: (r) => dec(r.s.avgBuyins) },
        { key: "roi", label: "ROI", title: "רווח חלקי סכום הכניסות (רק בסשנים עם נתון כניסות)", value: (r) => r.s.roi, html: (r) => (r.s.roi == null ? "—" : `<span class="${r.s.roi >= 0 ? "pos" : "neg"}">${pct(r.s.roi)}</span>`) },
        { key: "dd", label: "נפילה מקס׳", value: (r) => r.s.maxDD, html: (r) => money(-r.s.maxDD) },
      ], lb, { defaultSort: { key: "total", dir: -1 }, rowAttrs: (r) => (isPast(r.p.id) ? 'class="past"' : "") })}
    </div>

    <div class="section">
      <h2>רווח לפי שנה</h2>
      <div class="table-wrap heat"><table><thead><tr><th>שחקן</th>${yr.years.map((y) => `<th>${y}</th>`).join("")}<th>סה״כ</th></tr></thead><tbody>
        ${yr.rows.filter((r) => Object.keys(r.byYear).length).map((r) => {
          const tot = Object.values(r.byYear).reduce((a, b) => a + b, 0);
          return `<tr><td>${playerLink(r.player.id)}</td>${yr.years.map((y) => `<td class="cell" style="${heat(r.byYear[y])}">${r.byYear[y] == null ? "" : money(r.byYear[y], { color: false })}</td>`).join("")}<td>${money(tot)}</td></tr>`;
        }).join("")}
      </tbody></table></div>
    </div>

    <div class="grid g2 section">
      <div class="card"><h2>רווח כולל לפי שחקן</h2><div class="chart-box"><canvas id="s-total"></canvas></div></div>
      <div class="card"><h2>סיכון מול תשואה</h2><p class="muted small" style="margin:-.3rem 0 .3rem">ציר X: סטיית תקן (תנודתיות) · ציר Y: ממוצע לסשן</p><div class="chart-box"><canvas id="s-risk"></canvas></div></div>
      <div class="card"><h2>נוכחות</h2><div class="chart-box"><canvas id="s-att"></canvas></div></div>
      <div class="card"><h2>גודל קופה לאורך זמן</h2><div class="chart-box"><canvas id="s-pot"></canvas></div></div>
    </div>

    <div class="section">
      <h2>מטריצת ראש בראש</h2>
      <p class="muted small" style="margin-top:-.3rem">% הערבים בהם שחקן השורה סיים מעל שחקן העמודה (מתוך ערבים משותפים)</p>
      <div class="table-wrap heat"><table><thead><tr><th></th>${ps.map((p) => `<th>${esc(p.name)}</th>`).join("")}</tr></thead><tbody>
        ${ps.map((a) => `<tr><td><b>${esc(a.name)}</b></td>${ps.map((b) => {
          if (a.id === b.id) return `<td class="cell muted">—</td>`;
          const h = headToHead(a.id, b.id, games);
          if (!h.together) return `<td class="cell"></td>`;
          const r = h.aAhead / h.together;
          return `<td class="cell" title="${h.together} ערבים משותפים" style="${heat((r - .5) * maxAbs * 1.6)}">${pct(r)}</td>`;
        }).join("")}</tr>`).join("")}
      </tbody></table></div>
    </div>`;

  bindPeriod(root, rerender);
  bindGuestToggle(root, rerender);
  bindSortable(root, rerender);

  const sorted = [...lb].sort((a, b) => b.s.total - a.s.total);
  chart($("#s-total", root), {
    type: "bar",
    data: { labels: sorted.map((x) => x.p.name), datasets: [{ data: sorted.map((x) => x.s.total), backgroundColor: sorted.map((x) => (x.s.total >= 0 ? "#3ccf7f" : "#ff6b6b")) }] },
    options: { indexAxis: "y", plugins: { legend: { display: false } }, scales: { x: { ticks: { callback: moneyTick } } } },
  });
  chart($("#s-risk", root), {
    type: "bubble",
    data: { datasets: lb.map((x) => ({ label: x.p.name, data: [{ x: x.s.sd, y: x.s.avg, r: 4 + Math.sqrt(x.s.n) }], backgroundColor: playerColor(x.p.id) + "cc" })) },
    options: {
      plugins: { legend: { position: "bottom" }, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ממוצע ${moneyTick(Math.round(c.raw.y))}, סטיית תקן ${moneyTick(Math.round(c.raw.x))}` } } },
      scales: { x: { title: { display: true, text: "סטיית תקן" }, ticks: { callback: moneyTick } }, y: { title: { display: true, text: "ממוצע לסשן" }, ticks: { callback: moneyTick } } },
    },
  });
  const att = [...lb].sort((a, b) => b.s.n - a.s.n);
  chart($("#s-att", root), {
    type: "bar",
    data: { labels: att.map((x) => x.p.name), datasets: [{ label: "סשנים", data: att.map((x) => x.s.n), backgroundColor: att.map((x) => playerColor(x.p.id)) }] },
    options: { plugins: { legend: { display: false } } },
  });
  const pots = games.map((g) => ({ g, pot: gamePot(g) })).filter((x) => x.pot != null);
  chart($("#s-pot", root), {
    type: "line",
    data: { labels: pots.map((x) => dateFmt(x.g.date)), datasets: [{ label: "קופה", data: pots.map((x) => x.pot), borderColor: "#e7b74a", backgroundColor: "#e7b74a33", fill: true, pointRadius: 2, tension: .2 }] },
    options: { plugins: { legend: { display: false } }, scales: { y: { ticks: { callback: moneyTick } }, x: { ticks: { maxTicksLimit: 8 } } } },
  });
}

export { regulars };
