// Data layer. Two backends with the same interface:
//   GitHubStore – shared data in ONE encrypted JSON file inside the GitHub repo.
//                 Everyone with the group password can read; only the admin
//                 (who holds a GitHub token on his device) can write.
//   LocalStore  – demo mode, everything in localStorage, you are admin.
import { GITHUB } from "./config.js";
import { encrypt, decrypt, newKey, utf8ToB64, b64ToUtf8 } from "./crypto.js";

export const isDemo = () => !GITHUB.repo;

/** Normalise a phone number to +972… so contacts can be matched. */
export function normPhone(raw) {
  let d = String(raw || "").replace(/[^\d+]/g, "");
  if (!d) return "";
  if (d.startsWith("00")) d = "+" + d.slice(2);
  if (d.startsWith("0")) d = "+972" + d.slice(1);
  if (!d.startsWith("+")) d = "+" + d;
  return d;
}

/** A GitHub token never looks like a short human password. */
const looksLikePassword = (s) => !/^(github_pat_|ghp_|gho_|ghs_)/.test(String(s).trim()) && String(s).trim().length < 30
  && !(GITHUB.apiBase.includes("127.0.0.1") || GITHUB.apiBase.includes("localhost")); // dev token is "dev"

const emptyDb = () => ({ version: 2, players: [], games: [], adjustments: [], settings: { buyIn: 50 } });

/** Seed / old data → current shape (players get a type). */
function migrate(db) {
  db.players = (db.players || []).map((p) => ({ type: "regular", active: true, ...p }));
  db.games = db.games || [];
  db.adjustments = db.adjustments || [];
  db.settings = { buyIn: db.buyIn || 50, ...(db.settings || {}) };
  delete db.buyIn;
  db.version = 2;
  return db;
}

class Base {
  constructor() {
    this.state = emptyDb();
    this.user = null; // { role: 'admin' | 'viewer' }
    this.listeners = new Set();
    this.saveStatus = "idle"; // idle | pending | saving | error
  }
  onChange(cb) { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  emit() { this.listeners.forEach((cb) => cb(this.state)); }
  get isAdmin() { return this.user?.role === "admin"; }

  upsert(list, item) {
    const arr = this.state[list];
    const i = arr.findIndex((x) => x.id === item.id);
    if (i >= 0) arr[i] = item; else arr.push(item);
    return this.commit();
  }
  remove(list, id) { this.state[list] = this.state[list].filter((x) => x.id !== id); return this.commit(); }

  saveGame(g) { return this.upsert("games", structuredClone(g)); }
  deleteGame(id) { return this.remove("games", id); }
  savePlayer(p) { return this.upsert("players", { ...p }); }
  deletePlayer(id) { return this.remove("players", id); }
  saveAdjustment(a) { return this.upsert("adjustments", { ...a }); }
  deleteAdjustment(id) { return this.remove("adjustments", id); }
  saveSettings(s) { this.state.settings = { ...s }; return this.commit(); }
  importSeed(seed) {
    const s = migrate(structuredClone(seed));
    const byId = (arr) => new Map(arr.map((x) => [x.id, x]));
    const players = byId(this.state.players), games = byId(this.state.games);
    s.players.forEach((p) => players.set(p.id, p));
    s.games.forEach((g) => games.set(g.id, g));
    this.state.players = [...players.values()];
    this.state.games = [...games.values()];
    this.state.settings = { ...this.state.settings, ...s.settings };
    return this.commit();
  }
  exportDb() { return structuredClone(this.state); }
}

/* ------------------------------------------------------------------ demo */
const LS_KEY = "poker-yaniv-demo-v2";

class LocalStore extends Base {
  async init() {
    const saved = localStorage.getItem(LS_KEY);
    if (saved) this.state = migrate(JSON.parse(saved));
    else {
      try { this.state = migrate(await (await fetch("data/seed.json", { cache: "no-store" })).json()); }
      catch { /* no seed file – start empty */ }
      this.persist();
    }
    this.user = { role: "admin" };
    this.emit();
    return "ok";
  }
  persist() { localStorage.setItem(LS_KEY, JSON.stringify(this.state)); }
  async commit() { this.persist(); this.emit(); }
  async resetDemo() { localStorage.removeItem(LS_KEY); location.reload(); }
}

/* ---------------------------------------------------------------- github */
const PASS_KEY = "poker-group-password";
const TOKEN_KEY = "poker-admin-token";

class GitHubStore extends Base {
  get password() { return localStorage.getItem(PASS_KEY); }
  get token() { return localStorage.getItem(TOKEN_KEY); }
  get fileUrl() { return `${GITHUB.apiBase}/repos/${GITHUB.repo}/contents/${GITHUB.path}`; }

  headers(write = false) {
    const h = { Accept: "application/vnd.github+json" };
    if (this.token && (write || this.isAdmin)) h.Authorization = `Bearer ${this.token}`;
    return h;
  }

  /** GET the encrypted file → { text, sha } or null when it does not exist yet. */
  async fetchFile() {
    const res = await fetch(`${this.fileUrl}?ref=${GITHUB.branch}&t=${Date.now()}`, { headers: this.headers(), cache: "no-store" });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GitHub ${res.status}`);
    const j = await res.json();
    return { text: b64ToUtf8(j.content), sha: j.sha };
  }

  /** Returns "ok" | "need-password" | "no-db" */
  async init() {
    this.user = { role: this.token ? "admin" : "viewer" };
    if (this.token && !(await this.checkToken(this.token))) {
      localStorage.removeItem(TOKEN_KEY);
      this.user = { role: "viewer" };
    }
    this.file = await this.fetchFile();
    if (!this.file) return "no-db";
    if (!this.password) return "need-password";
    try { await this.unlock(this.password); return "ok"; }
    catch { localStorage.removeItem(PASS_KEY); return "need-password"; }
  }

  async unlock(password) {
    const { data, keyInfo } = await decrypt(this.file.text, password, this.keyInfo);
    this.keyInfo = keyInfo;
    this.state = migrate(data);
    this.sha = this.file.sha;
    localStorage.setItem(PASS_KEY, password);
    this.startPolling();
    this.emit();
  }

  /** Pull the latest version (viewers poll; admin only on demand). */
  async refresh() {
    if (this.saveStatus === "pending" || this.saveStatus === "saving") return;
    try {
      const f = await this.fetchFile();
      if (!f || f.sha === this.sha) return;
      const { data } = await decrypt(f.text, this.password, this.keyInfo);
      this.file = f; this.sha = f.sha; this.state = migrate(data);
      this.emit();
    } catch (e) { console.warn("refresh failed", e); }
  }
  startPolling() {
    if (this.pollTimer) return;
    // Unauthenticated GitHub API allows 60 calls/hour, so poll gently:
    // every 30s while a session is live, every 5 min otherwise.
    const tick = () => {
      const live = this.state.games.some((g) => g.status === "live");
      this.pollTimer = setTimeout(async () => { if (!this.isAdmin && !document.hidden) await this.refresh(); tick(); }, live ? 30000 : 300000);
    };
    tick();
    document.addEventListener("visibilitychange", () => { if (!document.hidden && !this.isAdmin) this.refresh(); });
  }

  // ---- admin
  /** true when the token may write to the repo; otherwise throws a clear reason. */
  async checkToken(token, explain = false) {
    let res;
    try {
      res = await fetch(`${GITHUB.apiBase}/repos/${GITHUB.repo}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" }, cache: "no-store" });
    } catch {
      if (explain) throw new Error("אין חיבור לאינטרנט");
      return false;
    }
    let reason = null;
    if (res.status === 401) reason = "המפתח לא תקין או שפג תוקפו. ודא שהעתקת אותו במלואו (מתחיל ב-github_pat_).";
    else if (res.status === 404 || res.status === 403) reason = `המפתח לא משויך לריפו ${GITHUB.repo}. ביצירת המפתח צריך לבחור Only select repositories ← ${GITHUB.repo.split("/")[1]}.`;
    else if (!res.ok) reason = `שגיאה מגיטהאב (${res.status})`;
    else if (!(await res.json()).permissions?.push) reason = "למפתח אין הרשאת כתיבה. ביצירת המפתח: Repository permissions ← Contents ← Read and write.";
    if (reason && explain) throw new Error(reason);
    return !reason;
  }
  async adminLogin(token) {
    if (looksLikePassword(token)) throw new Error("זה לא נראה כמו מפתח מנהל (מפתח מתחיל ב-github_pat_). סיסמת הקבוצה מוקלדת במסך הכניסה, לא כאן.");
    await this.checkToken(token, true);
    localStorage.setItem(TOKEN_KEY, token);
    this.user = { role: "admin" };
    await this.refresh();
    this.emit();
  }
  adminLogout() { localStorage.removeItem(TOKEN_KEY); location.reload(); }
  forgetPassword() { localStorage.removeItem(PASS_KEY); location.reload(); }

  /** First-time setup: create the encrypted file. */
  async setup(token, password, seed) {
    await this.checkToken(token, true);
    localStorage.setItem(TOKEN_KEY, token);
    this.user = { role: "admin" };
    this.keyInfo = await newKey(password);
    this.state = seed ? migrate(structuredClone(seed)) : emptyDb();
    this.sha = undefined;
    await this.writeNow("הקמת מאגר נתונים");
    localStorage.setItem(PASS_KEY, password);
    this.emit();
  }
  async changePassword(password) {
    this.keyInfo = await newKey(password);
    await this.writeNow("החלפת סיסמת קבוצה");
    localStorage.setItem(PASS_KEY, password);
  }

  // ---- writes: apply locally at once, push to GitHub debounced
  commit() {
    if (!this.isAdmin) return Promise.reject(new Error("אין הרשאת עריכה"));
    this.emit();
    this.setStatus("pending");
    clearTimeout(this.saveTimer);
    // all edits in the debounce window share one promise / one commit
    if (!this.batch) {
      let res, rej;
      const promise = new Promise((a, b) => { res = a; rej = b; });
      this.batch = { promise, res, rej };
    }
    const { promise } = this.batch;
    this.saveTimer = setTimeout(() => this.flush().catch(() => {}), 1500);
    return promise;
  }
  /** Push now if something is waiting (e.g. before closing the tab). */
  flush() {
    clearTimeout(this.saveTimer);
    const b = this.batch;
    if (!b) return Promise.resolve();
    this.batch = null;
    return this.writeNow().then(b.res, (e) => { b.rej(e); throw e; });
  }
  async writeNow(message = "עדכון נתונים") {
    if (this.writing) { this.again = true; return this.writing; }
    this.setStatus("saving");
    this.writing = (async () => {
      const content = utf8ToB64(await encrypt(this.state, this.keyInfo));
      const res = await fetch(this.fileUrl, {
        method: "PUT",
        headers: { ...this.headers(true), "Content-Type": "application/json" },
        body: JSON.stringify({ message, content, branch: GITHUB.branch, ...(this.sha ? { sha: this.sha } : {}) }),
      });
      if (res.status === 409 || res.status === 422) throw new Error("conflict");
      if (!res.ok) throw new Error(`GitHub ${res.status}`);
      this.sha = (await res.json()).content.sha;
    })();
    try {
      await this.writing;
      this.writing = null;
      if (this.again) { this.again = false; return this.writeNow(message); }
      this.setStatus("idle");
    } catch (e) {
      this.writing = null;
      this.setStatus("error");
      if (e.message === "conflict") throw new Error("הנתונים עודכנו ממכשיר אחר. רענן את הדף ונסה שוב.");
      throw e;
    }
  }
  setStatus(s) { this.saveStatus = s; window.dispatchEvent(new CustomEvent("save-status", { detail: s })); }
}

export const store = isDemo() ? new LocalStore() : new GitHubStore();
window.addEventListener("beforeunload", (e) => {
  if (store.saveStatus === "pending" || store.saveStatus === "saving") {
    store.flush?.();
    e.preventDefault();
    e.returnValue = "";
  }
});
