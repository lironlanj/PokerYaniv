// © 2026 לירון לנגר. כל הזכויות שמורות.
// Pure statistics helpers – no DOM, no store.

export const sortGames = (games) =>
  [...games].sort((a, b) => a.date.localeCompare(b.date) || (a.num || 0) - (b.num || 0));

export const closedGames = (games) => sortGames(games.filter((g) => g.status === "closed"));

/**
 * Statistics count buy-ins in a fixed ₪ unit (default ₪100), whatever the
 * session's own buy-in was: ₪50 = ½, ₪150 = 1½. Set from settings.statUnit.
 */
let statUnit = 100;
export const setStatUnit = (v) => { statUnit = Number(v) > 0 ? Number(v) : 100; };
export const getStatUnit = () => statUnit;
/** Buy-ins of a row (in session units) → buy-ins in statistics units. */
export const statBuyins = (buyins, buyIn) => (buyins == null ? null : (buyins * (buyIn || 50)) / statUnit);

/** Profit of one result row (cash mode computes it from buy-ins and cash-out). */
export function rowProfit(row, buyIn) {
  if (!row) return null;
  if (row.cashout != null && row.cashout !== "") return Number(row.cashout) - (row.buyins || 0) * buyIn;
  return row.profit ?? null;
}

/** Money that entered the table in a game (players + guests), or null if unknown. */
export function gamePot(g) {
  const rows = Object.values(g.results || {});
  const known = rows.some((r) => r.buyins != null) || g.guestBuyins || (g.guests || []).length;
  if (!known) return null;
  const n = rows.reduce((s, r) => s + (r.buyins || 0), 0)
    + (g.guestBuyins || 0)
    + (g.guests || []).reduce((s, r) => s + (r.buyins || 0), 0);
  return n * (g.buyIn || 50);
}

/** Winner = stored winner, else the registered player with the highest profit. */
export function gameWinner(g) {
  if (g.winner || g.winnerGuest) return { id: g.winner, guest: g.winnerGuest };
  let best = null;
  for (const [pid, r] of Object.entries(g.results || {})) {
    const p = rowProfit(r, g.buyIn || 50);
    if (p != null && (best == null || p > best.p)) best = { id: pid, p };
  }
  return best ? { id: best.id } : {};
}

export function stdev(arr) {
  if (arr.length < 2) return 0;
  const m = arr.reduce((a, b) => a + b, 0) / arr.length;
  return Math.sqrt(arr.reduce((s, x) => s + (x - m) ** 2, 0) / (arr.length - 1));
}

/**
 * Balance corrections ("תיקון יתרה"): { id, pid, amount, date, note }.
 * They change total profit, yearly totals and the cumulative line only –
 * never session counts, averages, wins, streaks or best/worst.
 */
export const adjOf = (pid, adjs = []) => adjs.filter((a) => a.pid === pid);

/** Full stat block for one player over the given (closed, sorted) games. */
export function playerStats(pid, games, adjs = []) {
  const rows = [];
  for (const g of games) {
    const r = g.results?.[pid];
    if (!r) continue;
    const profit = rowProfit(r, g.buyIn || 50);
    if (profit == null) continue;
    rows.push({ g, profit, buyins: statBuyins(r.buyins, g.buyIn), invested: r.buyins == null ? null : r.buyins * (g.buyIn || 50) });
  }
  const profits = rows.map((r) => r.profit);
  const n = rows.length;
  const sessionTotal = profits.reduce((a, b) => a + b, 0);
  const myAdj = adjOf(pid, adjs);
  const adj = myAdj.reduce((s, a) => s + Number(a.amount || 0), 0);
  const total = sessionTotal + adj;
  const wins = rows.filter((r) => gameWinner(r.g).id === pid).length;
  const up = profits.filter((p) => p > 0).length;
  const down = profits.filter((p) => p < 0).length;

  // streaks of profitable / losing sessions (sessions the player attended)
  let longestUp = 0, longestDown = 0, cur = 0;
  for (const p of profits) {
    if (p > 0) cur = cur > 0 ? cur + 1 : 1;
    else if (p < 0) cur = cur < 0 ? cur - 1 : -1;
    else cur = 0;
    longestUp = Math.max(longestUp, cur);
    longestDown = Math.max(longestDown, -cur);
  }

  // buy-in based stats only over games where buy-ins were recorded
  const withBuy = rows.filter((r) => r.buyins != null);
  const invested = withBuy.reduce((s, r) => s + r.invested, 0);
  const profitOnBuy = withBuy.reduce((s, r) => s + r.profit, 0);

  // peak / drawdown of the running total
  let run = 0, peak = 0, maxDD = 0;
  for (const p of profits) {
    run += p; peak = Math.max(peak, run); maxDD = Math.max(maxDD, peak - run);
  }

  const last10 = profits.slice(-10);
  return {
    pid, n, total, sessionTotal, adj, adjList: myAdj,
    avg: n ? sessionTotal / n : 0,
    best: n ? Math.max(...profits) : 0,
    worst: n ? Math.min(...profits) : 0,
    wins,
    winRate: n ? wins / n : 0,
    upRate: n ? up / n : 0,
    up, down, even: n - up - down,
    sd: stdev(profits),
    streak: cur,
    longestUp, longestDown,
    attendance: games.length ? n / games.length : 0,
    buyinGames: withBuy.length,
    avgBuyins: withBuy.length ? withBuy.reduce((s, r) => s + r.buyins, 0) / withBuy.length : null,
    roi: invested ? profitOnBuy / invested : null,
    invested,
    peak, maxDD,
    last10: last10.reduce((a, b) => a + b, 0),
    form: profits.slice(-5),
    rows,
  };
}

/** Cumulative profit series per player, indexed by game (for charts). */
export function cumulativeSeries(players, games, adjs = []) {
  const labels = games.map((g) => g.date);
  const series = players.map((p) => {
    let run = 0;
    // a correction is applied at the first game on/after its date (or the last game)
    const pending = adjOf(p.id, adjs).slice().sort((a, b) => a.date.localeCompare(b.date));
    const data = games.map((g, i) => {
      while (pending.length && (pending[0].date <= g.date || i === games.length - 1)) run += Number(pending.shift().amount || 0);
      const v = rowProfit(g.results?.[p.id], g.buyIn || 50);
      if (v != null) run += v;
      return run;
    });
    return { player: p, data };
  });
  return { labels, series };
}

/** Totals by year: { years: [..], rows: [{player, byYear:{y:sum}, total}] } */
export function byYear(players, games, adjs = []) {
  const years = [...new Set([...games, ...adjs].map((g) => g.date.slice(0, 4)))].sort();
  const rows = players.map((p) => {
    const byYear = {};
    for (const g of games) {
      const v = rowProfit(g.results?.[p.id], g.buyIn || 50);
      if (v == null) continue;
      const y = g.date.slice(0, 4);
      byYear[y] = (byYear[y] || 0) + v;
    }
    for (const a of adjOf(p.id, adjs)) {
      const y = a.date.slice(0, 4);
      byYear[y] = (byYear[y] || 0) + Number(a.amount || 0);
    }
    return { player: p, byYear };
  });
  return { years, rows };
}

/** Group-wide records & totals. */
export function groupRecords(players, games) {
  const name = (id) => players.find((p) => p.id === id)?.name || id;
  let bigWin = null, bigLoss = null, bigPot = null, mostPlayers = null;
  let money = 0, seats = 0;
  for (const g of games) {
    const entries = Object.entries(g.results || {});
    seats += entries.length;
    for (const [pid, r] of entries) {
      if (!players.some((x) => x.id === pid)) continue; // guests are not ranked
      const p = rowProfit(r, g.buyIn || 50);
      if (p == null) continue;
      if (p > 0) money += p;
      if (!bigWin || p > bigWin.v) bigWin = { v: p, who: name(pid), g };
      if (!bigLoss || p < bigLoss.v) bigLoss = { v: p, who: name(pid), g };
    }
    const pot = gamePot(g);
    if (pot != null && (!bigPot || pot > bigPot.v)) bigPot = { v: pot, g };
    const cnt = entries.length + (g.guests || []).length;
    if (!mostPlayers || cnt > mostPlayers.v) mostPlayers = { v: cnt, g };
  }
  return {
    games: games.length,
    money,
    avgPlayers: games.length ? seats / games.length : 0,
    bigWin, bigLoss, bigPot, mostPlayers,
  };
}

/** Head-to-head: in games both attended, who finished ahead more often. */
export function headToHead(a, b, games) {
  let aAhead = 0, bAhead = 0, together = 0, aSum = 0, bSum = 0;
  for (const g of games) {
    const pa = rowProfit(g.results?.[a], g.buyIn || 50);
    const pb = rowProfit(g.results?.[b], g.buyIn || 50);
    if (pa == null || pb == null) continue;
    together++; aSum += pa; bSum += pb;
    if (pa > pb) aAhead++; else if (pb > pa) bAhead++;
  }
  return { together, aAhead, bAhead, aSum, bSum };
}

/** Histogram buckets of session results. */
export function histogram(values, step = 100) {
  if (!values.length) return { labels: [], counts: [] };
  const lo = Math.floor(Math.min(...values) / step) * step;
  const hi = Math.floor(Math.max(...values) / step) * step;
  const labels = [], counts = [];
  for (let x = lo; x <= hi; x += step) {
    labels.push(x);
    counts.push(values.filter((v) => v >= x && v < x + step).length);
  }
  return { labels, counts };
}
