// © 2026 לירון לנגר. כל הזכויות שמורות.
// The group's Excel workbook, rebuilt from the app's data: same two sheets (Poker, DATA), same
// formulas, design and chart. The layout comes from excel-template.json, which holds no results.
import { store } from "./store.js";
import { GITHUB } from "./config.js";
import { closedGames, rowProfit, gameWinner } from "./stats.js";
import { dateFmt } from "./util.js";

/** profit / entries: columns in DATA. total: column in the summary at the top of Poker.
    past: no longer plays – history only, in grey. */
const COLS = [
  { id: "yaniv", name: "יניב", profit: "B", entries: "Q", total: "C" },
  { id: "shlomi_eli", name: "שלומי", profit: "C", entries: "R", total: "D" },
  { id: "liron", name: "לירון", profit: "D", entries: "S", total: "E" },
  { id: "peled", name: "פלד", profit: "E", entries: "T", total: "F" },
  { id: "aviad", name: "אביעד", profit: "F", entries: "U", total: "G" },
  { id: "zilo", name: "זילו", profit: "G", entries: "V", total: "H", past: true },
  { id: "yagel", name: "יגל", profit: "H", entries: "W", total: "I" },
  { id: "ofir", name: "אופיר", profit: "I", entries: "X", total: "J" },
  { id: "nachshon", name: "נחשון", profit: "J", entries: "Y", total: "K" },
  { id: "shlomi_levi", name: "שלומי2", profit: "K", entries: "Z", total: "M" },
  { id: "lior", name: "ליאור", profit: "L", entries: "AA", total: "L" },
  { id: "nir", name: "ניר", profit: "M", entries: "AB", past: true }, // entries only, never a result
];
/** A past player may have been joined to someone already in the app (see store.supplement). */
const columnsFor = (state) => COLS.map((c) => (c.past ? { ...c, id: state.players.find((p) => p.excel === c.id)?.id || c.id } : c));
const ENTRY = 50;         // the workbook counts entries of ₪50
const FIRST = 3;          // DATA row of the first game; its running total is 34 rows lower in Poker
const SHIFT = 34;
const EXTRA_COL = 33;     // AG: regular players who joined after the workbook was designed
const SPARE = 7;          // numbered rows ready below the last game, as in the original
const DATA_END = 206, POKER_END = 215; // where the original's prepared rows end

const colNum = (s) => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
const colName = (n) => (n > 26 ? colName(Math.floor((n - 1) / 26)) : "") + String.fromCharCode(65 + ((n - 1) % 26));

/** Every cell that depends on the data: { Poker, DATA }, each a Map "B3" → { v, f }. */
export function buildCells(state) {
  const games = closedGames(state.games);
  const DATA = new Map(), Poker = new Map();
  const n = games.length;
  const nameOf = (id) => state.players.find((p) => p.id === id)?.name || id;
  const cols = columnsFor(state);
  const known = new Set(cols.map((c) => c.id));
  const extras = state.players.filter((p) => p.type !== "guest" && !known.has(p.id)
    && games.some((g) => rowProfit(g.results?.[p.id], g.buyIn || ENTRY) != null));
  extras.forEach((p, i) => DATA.set(colName(EXTRA_COL + i) + 1, { v: p.name }));

  games.forEach((g, i) => {
    const r = FIRST + i, buyIn = g.buyIn || ENTRY;
    const entries = (x) => (x?.buyins == null ? null : (x.buyins * buyIn) / ENTRY);
    DATA.set(`A${r}`, { v: g.num || i + 1 });
    DATA.set(`P${r}`, { v: dateFmt(g.date) });
    const w = gameWinner(g);
    const winner = w.guest || (w.id && (cols.find((c) => c.id === w.id)?.name || nameOf(w.id)));
    if (winner) DATA.set(`N${r}`, { v: winner });

    let sum = 0, counted = false, others = (Number(g.guestBuyins || 0) * buyIn) / ENTRY;
    for (const c of cols) {
      const row = g.results?.[c.id], p = rowProfit(row, buyIn), e = entries(row);
      if (p != null) DATA.set(c.profit + r, { v: Number(p) });
      if (e != null) { DATA.set(c.entries + r, { v: e }); sum += e; counted = true; }
    }
    extras.forEach((p, k) => {
      const v = rowProfit(g.results?.[p.id], buyIn);
      if (v != null) DATA.set(colName(EXTRA_COL + k) + r, { v: Number(v) });
    });
    for (const [pid, row] of Object.entries(g.results || {})) if (!known.has(pid)) others += entries(row) || 0;
    for (const row of g.guests || []) others += entries(row) || 0;
    if (others) DATA.set(`AC${r}`, { v: others });
    if (counted || others) {
      DATA.set(`AD${r}`, { f: `SUM(Q${r}:AC${r})`, v: sum + others });
      DATA.set(`AE${r}`, { f: `50*AD${r}`, v: ENTRY * (sum + others) });
    }
  });

  // prepared rows below the last game
  let next = games.reduce((m, g, i) => Math.max(m, g.num || i + 1), 0);
  for (let r = FIRST + n; r <= Math.max(DATA_END, FIRST + n + SPARE); r++) DATA.set(`A${r}`, { v: ++next });
  const last = Math.max(POKER_END, FIRST + n + SPARE + SHIFT);
  for (let r = FIRST + SHIFT; r <= last; r++) Poker.set(`A${r}`, { v: DATA.get(`A${r - SHIFT}`)?.v ?? ++next });
  games.slice(0, 10).forEach((g, i) => Poker.set(`N${FIRST + SHIFT + i}`, { v: dateFmt(g.date) }));

  for (const c of cols) {
    const at = (r) => DATA.get(c.profit + r)?.v;
    const profits = games.map((_, i) => at(FIRST + i)).filter((v) => v != null);
    const played = profits.length, sum = profits.reduce((a, b) => a + b, 0);
    // Balance corrections: in the total and in the running line, never in games, average or best / worst.
    // Row 2 of DATA ("game 0") is inside the original's totals but outside its games count.
    const adjs = (state.adjustments || []).filter((a) => a.pid === c.id && Number(a.amount));
    const adj = adjs.reduce((s, a) => s + Number(a.amount), 0);
    DATA.set(`${c.profit}2`, { v: adj });
    if (!c.total) continue; // not in the original's summary or chart
    const jump = {}; // game index → correction applied there (first game on / after its date, or the last)
    for (const a of adjs) {
      let i = games.findIndex((g) => g.date >= a.date);
      if (i < 0) i = Math.max(0, n - 1);
      jump[i] = (jump[i] || 0) + Number(a.amount);
    }

    const T = c.total, range = (from) => `DATA!${c.profit}${from}:${c.profit}999`;
    const from = adjs.length ? 3 : 2;
    const wins = games.filter((_, i) => DATA.get(`N${FIRST + i}`)?.v === c.name).length;
    const ratio = (a, b) => (b ? a / b : "#DIV/0!");
    Poker.set(`${T}2`, { f: `COUNT(${range(3)})`, v: played });
    Poker.set(`${T}3`, { f: `SUM(${range(2)})`, v: sum + adj });
    Poker.set(`${T}4`, { f: adjs.length ? `SUM(${range(3)})/${T}2` : `${T}3/${T}2`, v: ratio(sum, played) });
    Poker.set(`${T}5`, { f: `MAX(${range(from)})`, v: Math.max(...profits, ...(from === 2 || !played ? [0] : [])) });
    Poker.set(`${T}6`, { f: `MIN(${range(from)})`, v: Math.min(...profits, ...(from === 2 || !played ? [0] : [])) });
    Poker.set(`${T}7`, { f: `COUNTIF(DATA!$N:$N,${T}1)`, v: wins });
    Poker.set(`${T}8`, { f: `${T}2/${T}7`, v: ratio(played, wins) });

    let run = 0;
    for (let r = FIRST + SHIFT; r <= last; r++) {
      const j = jump[r - SHIFT - FIRST] || 0;
      run += (at(r - SHIFT) || 0) + j;
      const f = (r === FIRST + SHIFT ? "" : `${c.profit}${r - 1}+`) + `DATA!${c.profit}${r - SHIFT}`;
      Poker.set(c.profit + r, { f: f + (j ? (j > 0 ? "+" : "") + j : ""), v: run });
    }
  }
  return { Poker, DATA, extras: extras.map((p) => p.name) };
}

/* ------------------------------------------------------------------ .xlsx file */
const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

function fillSheet(xml, cells) {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const rows = new Map(), byRef = new Map();
  for (const row of doc.getElementsByTagNameNS(NS, "row")) rows.set(+row.getAttribute("r"), row);
  for (const c of doc.getElementsByTagNameNS(NS, "c")) byRef.set(c.getAttribute("r"), c);
  const el = (name, text) => { const e = doc.createElementNS(NS, name); if (text != null) e.textContent = text; return e; };
  const sorted = [...cells].map(([ref, cell]) => { const [, c, r] = ref.match(/^([A-Z]+)(\d+)$/); return { ref, cell, c, r: +r }; })
    .sort((a, b) => a.r - b.r || colNum(a.c) - colNum(b.c));
  for (const { ref, cell, c, r } of sorted) {
    let node = byRef.get(ref);
    if (!node) {
      let row = rows.get(r);
      if (!row) {
        row = el("row"); row.setAttribute("r", r); rows.set(r, row);
        doc.getElementsByTagNameNS(NS, "sheetData")[0].appendChild(row);
      }
      node = el("c"); node.setAttribute("r", ref);
      const style = byRef.get(c + (r - 1))?.getAttribute("s"); // below the designed rows: look like the row above
      if (style) node.setAttribute("s", style);
      const after = [...row.children].find((x) => colNum(x.getAttribute("r").replace(/\d+/, "")) > colNum(c));
      row.insertBefore(node, after || null);
      byRef.set(ref, node);
    }
    node.replaceChildren();
    node.removeAttribute("t");
    if (cell.f) node.appendChild(el("f", cell.f));
    if (typeof cell.v === "number") node.appendChild(el("v", cell.v));
    else if (cell.f) { node.setAttribute("t", "e"); node.appendChild(el("v", cell.v)); }
    else {
      node.setAttribute("t", "inlineStr");
      const is = el("is"); is.appendChild(el("t", cell.v)); node.appendChild(is);
    }
  }
  return new XMLSerializer().serializeToString(doc);
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc32 = (b) => { let c = ~0; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };

/** { path: text } → zip file (stored, no compression). */
function zip(parts) {
  const te = new TextEncoder(), body = [], index = [];
  let at = 0, indexSize = 0;
  for (const [path, text] of Object.entries(parts)) {
    const name = te.encode(path), data = te.encode(text);
    const head = (size, sig, skip) => {
      const h = new Uint8Array(size + name.length), v = new DataView(h.buffer);
      v.setUint32(0, sig, true);
      if (skip) v.setUint16(4, 20, true);
      v.setUint16(4 + skip, 20, true);
      v.setUint16(6 + skip, 0x800, true);  // names are UTF-8
      v.setUint16(12 + skip, 0x21, true);  // 1.1.1980: a zip must carry some date
      v.setUint32(14 + skip, crc32(data), true);
      v.setUint32(18 + skip, data.length, true);
      v.setUint32(22 + skip, data.length, true);
      v.setUint16(26 + skip, name.length, true);
      if (skip) v.setUint32(42, at, true);
      h.set(name, size);
      return h;
    };
    const local = head(30, 0x04034b50, 0), central = head(46, 0x02014b50, 2);
    body.push(local, data); index.push(central);
    at += local.length + data.length; indexSize += central.length;
  }
  const end = new Uint8Array(22), v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true);
  v.setUint16(8, index.length, true); v.setUint16(10, index.length, true);
  v.setUint32(12, indexSize, true); v.setUint32(16, at, true);
  return new Blob([...body, ...index, end], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

export async function buildWorkbook(state = store.state) {
  const res = await fetch(new URL("excel-template.json", import.meta.url));
  if (!res.ok) throw new Error("תבנית האקסל לא נטענה");
  const parts = await res.json();
  const cells = buildCells(state);
  parts["xl/worksheets/sheet1.xml"] = fillSheet(parts["xl/worksheets/sheet1.xml"], cells.Poker);
  parts["xl/worksheets/sheet2.xml"] = fillSheet(parts["xl/worksheets/sheet2.xml"], cells.DATA);
  return zip(parts);
}

export async function downloadExcel() {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(await buildWorkbook());
  a.download = "Poker.xlsx";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

/* ------------------------------------------------------------------ the one Google Sheet in Drive */
const PENDING = "poker-drive-pending"; // an update that did not reach Drive from this device
const DRIVE_URL = /^https:\/\/script\.google\.com\/(a\/macros\/[\w.-]+|macros)\/s\/[\w-]+\/exec$/;

/** Blocks to write over the existing sheet. A past player the app has no history for is not touched. */
export function driveBlocks(state) {
  const cells = buildCells(state);
  const lastRow = (m) => Math.max(...[...m.keys()].map((k) => +k.replace(/\D/g, "")));
  const block = (sheet, c1, r1, c2, r2, color) => {
    const values = [];
    for (let r = r1; r <= r2; r++) {
      const row = [];
      for (let c = colNum(c1); c <= colNum(c2); c++) {
        const x = cells[sheet].get(colName(c) + r);
        // a leading ' keeps dates and names as plain text, never a formula
        row.push(!x ? "" : x.f ? "=" + x.f : typeof x.v === "number" ? x.v : "'" + x.v);
      }
      values.push(row);
    }
    return { sheet, row: r1, col: colNum(c1), values, color };
  };
  const d = lastRow(cells.DATA), p = lastRow(cells.Poker);
  const out = [["A", "F"], ["H", "L"], ["N", "N"]].map(([a, b]) => block("DATA", a, 2, b, d));
  out[0].values[0][0] = 0; // game 0
  out.push(...[["P", "P"], ["Q", "U"], ["W", "AA"], ["AC", "AE"]].map(([a, b]) => block("DATA", a, 3, b, d)));
  const grey = "#999999";
  for (const c of columnsFor(state).filter((x) => x.past && state.games.some((g) => g.results?.[x.id]))) {
    out.push(block("DATA", c.profit, 2, c.profit, d, grey), block("DATA", c.entries, 3, c.entries, d, grey));
    if (c.total) out.push(block("Poker", c.total, 2, c.total, 8, grey));
  }
  if (cells.extras.length) out.push(block("DATA", colName(EXTRA_COL), 1, colName(EXTRA_COL + cells.extras.length - 1), d));
  out.push(block("Poker", "C", 2, "G", 8), block("Poker", "I", 2, "M", 8), block("Poker", "A", FIRST + SHIFT, "L", p));
  return out;
}

async function post(cfg, blocks) {
  let res;
  try {
    // plain text body: Apps Script does not answer the extra check a JSON request needs
    res = await fetch(cfg.url, { method: "POST", credentials: "omit", body: JSON.stringify({ key: cfg.key, blocks }) });
    res = await res.json();
  } catch { throw new Error("אין תשובה מהקובץ בדרייב"); }
  if (!res.ok) throw new Error(res.error === "bad key" ? "הסקריפט בדרייב שייך לחיבור אחר" : res.error || "העדכון נכשל");
  return res;
}

let running = null, again = false;
/** Bring the sheet in Drive up to date. Never throws: → { ok, error }, or null when not connected. */
export function syncDrive() {
  if (!store.isAdmin || !store.drive) return Promise.resolve(null);
  if (running) { again = true; return running; }
  localStorage.setItem(PENDING, "1");
  running = (async () => {
    try {
      do { again = false; await post(store.drive, driveBlocks(store.state)); } while (again);
      localStorage.removeItem(PENDING);
      return { ok: true };
    } catch (e) { console.warn("drive", e); return { ok: false, error: e.message }; }
    finally { running = null; }
  })();
  return running;
}
export const drivePending = () => !!localStorage.getItem(PENDING);

/** First connection: try it for real, and only then save it for all managers. */
export async function connectDrive(url, key) {
  store.checkBox();
  const localTest = GITHUB.repo === "dev/poker" && url === location.origin + "/api/drive";
  if (!DRIVE_URL.test(url) && !localTest) throw new Error("זה לא קישור של פריסת סקריפט (מתחיל ב-https://script.google.com ונגמר ב-/exec)");
  const res = await post({ url, key }, driveBlocks(store.state));
  const sheet = /^https:\/\/docs\.google\.com\/spreadsheets\//.test(res.url || "") ? res.url : "";
  await store.saveDrive({ url, key, sheet, name: String(res.name || "") });
}

export const newDriveKey = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** The script the owner pastes once into the sheet (Extensions → Apps Script). */
export const driveScript = (key) => `/**
 * Poker Yaniv: the app updates this sheet when a session ends.
 * It can reach this one file only.
 * @OnlyCurrentDoc
 */
const KEY = "${key}";

function doPost(e) {
  const lock = LockService.getScriptLock();
  let out;
  try {
    lock.waitLock(20000);
    const body = JSON.parse(e.postData.contents);
    if (body.key !== KEY) throw "bad key";
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    ["Poker", "DATA"].forEach((n) => { if (!ss.getSheetByName(n)) throw "missing sheet " + n; });
    body.blocks.forEach((b) => {
      const sh = ss.getSheetByName(b.sheet);
      const rows = b.row + b.values.length - 1, cols = b.col + b.values[0].length - 1;
      if (sh.getMaxRows() < rows) sh.insertRowsAfter(sh.getMaxRows(), rows - sh.getMaxRows());
      if (sh.getMaxColumns() < cols) sh.insertColumnsAfter(sh.getMaxColumns(), cols - sh.getMaxColumns());
      const range = sh.getRange(b.row, b.col, b.values.length, b.values[0].length).setValues(b.values);
      if (b.color) range.setFontColor(b.color);
    });
    SpreadsheetApp.flush();
    out = { ok: true, name: ss.getName(), url: ss.getUrl() };
  } catch (err) {
    out = { ok: false, error: String(err) };
  } finally {
    lock.releaseLock();
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
`;
