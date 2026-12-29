// © 2026 לירון לנגר. כל הזכויות שמורות.
// Shared UI helpers.
import { store } from "./store.js";
import { closedGames } from "./stats.js";

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const nf = new Intl.NumberFormat("he-IL", { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat("he-IL", { maximumFractionDigits: 1 });

/** ₪ amount with sign and colour class. */
export function money(v, { sign = true, color = true } = {}) {
  if (v == null || Number.isNaN(v)) return `<span class="muted">—</span>`;
  const s = (sign && v > 0 ? "+" : v < 0 ? "−" : "") + "₪" + nf.format(Math.abs(Math.round(v)));
  const cls = color ? (v > 0 ? "pos" : v < 0 ? "neg" : "muted") : "";
  return `<span class="num ${cls}">${s}</span>`;
}
export const plain = (v) => (v == null ? "—" : nf.format(Math.round(v)));
export const dec = (v) => (v == null ? "—" : nf1.format(v));
export const pct = (v) => (v == null ? "—" : Math.round(v * 100) + "%");

export function dateFmt(iso, long = false) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  if (!long) return `${d}.${m}.${y.slice(2)}`;
  return new Date(+y, +m - 1, +d).toLocaleDateString("he-IL", { weekday: "short", day: "numeric", month: "long", year: "numeric" });
}
export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

let toastTimer;
export function toast(msg, err = false) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false; t.classList.toggle("err", err);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2600);
}

/** Run an async store action and report errors as a toast. → true when it worked. */
export async function act(fn, okMsg) {
  try { await fn(); if (okMsg) toast(okMsg); return true; }
  catch (e) { console.error(e); toast("שגיאה: " + (e.code || e.message), true); return false; }
}

// ---------- players
const PALETTE = ["#4cc38a", "#e7b74a", "#5aa9ff", "#ff7a7a", "#b98cff", "#ff9f43", "#36d1c4", "#f368e0", "#c8d65b", "#a0a0ff", "#ff6fa5", "#7bd389"];
export const isPast = (id) => store.state.players.find((p) => p.id === id)?.active === false;
export function playerColor(id) {
  if (isPast(id)) return "#7c8782"; // no longer playing
  const ids = store.state.players.map((p) => p.id);
  const i = ids.indexOf(id);
  return PALETTE[(i < 0 ? 0 : i) % PALETTE.length];
}
export const playerName = (id) => store.state.players.find((p) => p.id === id)?.name || id;
export const avatar = (p, size = 42) =>
  `<span class="avatar" style="background:${playerColor(p.id)};width:${size}px;height:${size}px">${esc(p.name.slice(0, 1))}</span>`;
export const playerLink = (id) => `<a href="#/player/${esc(id)}"${isPast(id) ? ' class="past" title="לא פעיל"' : ""}><b>${esc(playerName(id))}</b></a>`;

export function formDots(arr) {
  return `<span class="form-dots">${arr.map((v) => `<i class="${v > 0 ? "w" : v < 0 ? "l" : "e"}" title="${v}"></i>`).join("")}</span>`;
}

// ---------- period filter (shared, remembered)
export function getPeriod() { return localStorage.getItem("period") || "all"; }
export function setPeriod(p) { localStorage.setItem("period", p); }

export function periodOptions() {
  const years = [...new Set(closedGames(store.state.games).map((g) => g.date.slice(0, 4)))].sort().reverse();
  return [["all", "הכל"], ["12m", "12 חודשים"], ["last20", "20 אחרונים"], ...years.map((y) => [y, y])];
}

export function filterByPeriod(games, period = getPeriod()) {
  if (period === "all") return games;
  if (period === "last20") return games.slice(-20);
  if (period === "12m") {
    const d = new Date(); d.setFullYear(d.getFullYear() - 1);
    const iso = d.toISOString().slice(0, 10);
    return games.filter((g) => g.date >= iso);
  }
  return games.filter((g) => g.date.startsWith(period));
}

/** Balance corrections that fall inside the selected period. */
export function filterAdjByPeriod(adjs, games, period = getPeriod()) {
  adjs = adjs || [];
  if (period === "all") return adjs;
  if (period === "last20") return games.length ? adjs.filter((a) => a.date >= games[0].date) : [];
  if (period === "12m") {
    const d = new Date(); d.setFullYear(d.getFullYear() - 1);
    const iso = d.toISOString().slice(0, 10);
    return adjs.filter((a) => a.date >= iso);
  }
  return adjs.filter((a) => a.date.startsWith(period));
}

export function periodPills(current = getPeriod()) {
  return `<div class="pills" data-period-pills>${periodOptions()
    .map(([v, l]) => `<button class="pill ${v === current ? "active" : ""}" data-period="${v}">${l}</button>`)
    .join("")}</div>`;
}

// ---------- sortable tables
const sortState = {};
/**
 * cols: [{key, label, value(row), html(row), sortable=true, cls}]
 * Renders a table whose headers re-sort in place.
 */
export function sortableTable(id, cols, rows, { defaultSort, rowAttrs = () => "", foot = "" } = {}) {
  const st = sortState[id] || (sortState[id] = { ...(defaultSort || { key: cols[1]?.key, dir: -1 }) });
  const col = cols.find((c) => c.key === st.key);
  const sorted = col?.value
    ? [...rows].sort((a, b) => {
        const va = col.value(a), vb = col.value(b);
        if (va == null) return 1; if (vb == null) return -1;
        return (va > vb ? 1 : va < vb ? -1 : 0) * st.dir;
      })
    : rows;
  const head = cols
    .map((c) => {
      const can = c.sortable !== false && c.value;
      const cls = [can ? "sortable" : "", c.key === st.key ? "sorted" : "", c.key === st.key && st.dir > 0 ? "asc" : ""].join(" ");
      return `<th class="${cls}" data-sort="${can ? c.key : ""}" title="${esc(c.title || "")}">${c.label}</th>`;
    })
    .join("");
  const body = sorted
    .map((r, i) => `<tr ${rowAttrs(r)}>${cols.map((c) => `<td class="${c.cls || ""}">${c.html ? c.html(r, i) : esc(c.value(r))}</td>`).join("")}</tr>`)
    .join("");
  return `<div class="table-wrap"><table data-table="${id}"><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${foot}</table></div>`;
}
export function bindSortable(root, rerender) {
  $$("th[data-sort]", root).forEach((th) => {
    if (!th.dataset.sort) return;
    th.addEventListener("click", () => {
      const id = th.closest("table").dataset.table;
      const st = sortState[id];
      if (st.key === th.dataset.sort) st.dir *= -1; else { st.key = th.dataset.sort; st.dir = -1; }
      rerender();
    });
  });
}

// ---------- charts
const charts = [];
export function destroyCharts() { while (charts.length) charts.pop().destroy(); }
export function chart(canvas, config) {
  if (!window.Chart || !canvas) return null;
  const c = new Chart(canvas, config);
  charts.push(c);
  return c;
}
export function setupChartDefaults() {
  if (!window.Chart) return;
  Chart.defaults.color = "#8ea398";
  Chart.defaults.font.family = "Heebo, system-ui, sans-serif";
  Chart.defaults.borderColor = "#26372f";
  Chart.defaults.plugins.legend.labels.boxWidth = 12;
  Chart.defaults.plugins.tooltip.rtl = true;
  Chart.defaults.plugins.tooltip.textDirection = "rtl";
  Chart.defaults.maintainAspectRatio = false;
}
export const moneyTick = (v) => "₪" + nf.format(v);
