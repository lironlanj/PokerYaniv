// © 2026 לירון לנגר. כל הזכויות שמורות.
// Data layer. Two backends with the same interface:
//   GitHubStore – shared data in ONE encrypted JSON file inside the GitHub repo.
//                 Everyone with a personal code (or the group password) can read;
//                 only a manager can write: with a manager code, which carries the
//                 GitHub token inside it, or with a token pasted on the device.
//                 Viewers have no token, so GitHub itself refuses their writes.
//   LocalStore  – demo mode, everything in localStorage, you are admin.
import { GITHUB } from "./config.js";
import {
  encrypt, decrypt, utf8ToB64, b64ToUtf8, GROUP_SLOT, newDataKey, newCode, formatCode,
  makeSlot, reseal, openSlot, encryptV2, decryptV2, gitSha, sealTo, openSealed, sealBox, openBox, textBytes, bytesText,
  b64, unb64,
} from "./crypto.js";

/** The group password protects a public file, so it can be guessed offline: keep it long. */
export const MIN_PASSWORD = 12;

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

const emptyDb = () => ({ version: 2, players: [], games: [], adjustments: [], users: [], settings: { buyIn: 50 } });

/** Refuse an imported file whose ids / dates / numbers could carry markup into the page. */
function checkSeed(seed) {
  const bad = (what) => { throw new Error(`קובץ לא תקין (${what})`); };
  const id = (v) => typeof v === "string" && /^[\w-]+$/.test(v);
  const num = (v) => v == null || v === "" || (typeof v !== "object" && Number.isFinite(Number(v)));
  const date = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v);
  if (!Array.isArray(seed?.players) || !Array.isArray(seed?.games)) bad("מבנה");
  for (const p of seed.players) if (!id(p.id) || typeof p.name !== "string") bad("שחקן");
  for (const g of seed.games) {
    if (!id(g.id) || !date(g.date) || ![g.num, g.buyIn, g.guestBuyins].every(num)) bad("סשן");
    for (const [pid, r] of Object.entries(g.results || {})) {
      if (!id(pid) || ![r.buyins, r.cashout, r.profit].every(num)) bad(`סשן ${g.num}`);
    }
  }
  if (![seed.buyIn, seed.settings?.buyIn, seed.settings?.statUnit].every(num)) bad("הגדרות");
}

/** Seed / old data → current shape (players get a type). */
function migrate(db) {
  db.players = (db.players || []).map((p) => ({ type: "regular", active: true, ...p }));
  db.games = db.games || [];
  db.adjustments = db.adjustments || [];
  db.users = db.users || []; // who has a personal login: { slot, pid, at, role } – never the code itself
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
  /** The project owner. A manager edits sessions and players, but not logins. */
  get isOwner() { return this.isAdmin; }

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
    checkSeed(seed);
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
  /**
   * Add players of the past to sessions that are already here (tools/excel_to_seed.py --past).
   * Never replaces a result, a player or a setting. ids: { file id → id of an existing player }.
   */
  async supplement(file, ids = {}) {
    checkSeed(file);
    let added = 0, missing = 0;
    for (const { id, name } of file.players) {
      const pid = ids[id] || id;
      if (!this.state.players.some((p) => p.id === pid)) this.state.players.push({ id: pid, name, type: "regular", active: false });
      else if (pid !== id) this.state.players.find((p) => p.id === pid).excel = id; // which column is theirs
    }
    for (const g of file.games) {
      const mine = this.state.games.find((x) => x.id === g.id);
      if (!mine) { missing++; continue; }
      mine.results ||= {};
      for (const [id, r] of Object.entries(g.results)) {
        const pid = ids[id] || id;
        if (!mine.results[pid]) { mine.results[pid] = { ...r }; added++; }
      }
    }
    await this.commit();
    return { added, missing };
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
export const BOOK_KEY = "poker-contacts"; // contacts for name completion, on this device only
const PASS_KEY = "poker-group-password";
const TOKEN_KEY = "poker-admin-token";
const ME_KEY = "poker-me";            // which player uses this device (group password only)
const BOX_KEY = "poker-private-key";  // opens the phone numbers on the owner's device
const isLockedOut = (e) => e.message === "bad-password" || e.message === "revoked";

class GitHubStore extends Base {
  get password() { return localStorage.getItem(PASS_KEY); }
  /** Pasted on this device, or carried by a manager code (then it stays in memory only). */
  get token() { return this.slotToken || localStorage.getItem(TOKEN_KEY); }
  get isOwner() { return this.isAdmin && (!this.slotToken || this.role === "owner"); }
  /** Phone numbers are readable here (always, before the move to personal logins). */
  get hasPhones() { return !this.slots || !!this.adk; }
  get fileUrl() { return `${GITHUB.apiBase}/repos/${GITHUB.repo}/contents/${GITHUB.path}`; }

  headers(write = false) {
    const h = { Accept: "application/vnd.github+json" };
    if (this.token && (write || this.isAdmin)) h.Authorization = `Bearer ${this.token}`;
    return h;
  }

  /** GET the encrypted file → { text, sha } or null when it does not exist yet. */
  async fetchFile({ fallback = false } = {}) {
    const res = await fetch(`${this.fileUrl}?ref=${GITHUB.branch}&t=${Date.now()}`, { headers: this.headers(), cache: "no-store" });
    if (res.status === 404) return null;
    if (fallback && !this.token && (res.status === 403 || res.status === 429)) {
      // Without a token GitHub allows 60 calls an hour per network, shared by everyone on the
      // same WiFi. Logging in must still work, so use the raw copy (up to 5 minutes behind).
      const raw = await fetch(`https://raw.githubusercontent.com/${GITHUB.repo}/${GITHUB.branch}/${GITHUB.path}`, { cache: "no-store" });
      if (raw.ok) { const text = await raw.text(); return { text, sha: await gitSha(text), late: true }; }
    }
    if (!res.ok) throw new Error(`GitHub ${res.status}`);
    const j = await res.json();
    return { text: b64ToUtf8(j.content), sha: j.sha };
  }

  /** Returns "ok" | "need-password" | "no-db" */
  async init() {
    this.user = { role: this.token ? "admin" : "viewer" };
    if (this.token) {
      try { await this.checkToken(this.token); }
      catch (e) {
        if (!e.rejected) throw e; // no network / GitHub trouble: keep the key and let the user retry
        localStorage.removeItem(TOKEN_KEY);
        this.user = { role: "viewer" };
      }
    }
    this.file = await this.fetchFile({ fallback: true });
    if (!this.file) return "no-db";
    if (!this.password) return "need-password";
    try { await this.unlock(this.password); return "ok"; }
    catch (e) {
      if (!isLockedOut(e)) throw e;
      localStorage.removeItem(PASS_KEY);
      this.loginNote = "הגישה מהמכשיר הזה בוטלה או שהסיסמה הוחלפה. בקשו קוד חדש מהמנהל.";
      return "need-password";
    }
  }

  /** Decrypt a file with this device's login and adopt its keys. */
  async read(file, password) {
    const f = JSON.parse(file.text);
    if (f.v === 2) {
      const session = password ? await openSlot(f.slots, password) : this.session;
      const { data, dek, slot } = await decryptV2(f, session);
      const adk = slot.adk ? await openSealed(session, slot.adk) : this.adk || unb64(localStorage.getItem(BOX_KEY) || "");
      let phones = null;
      if (f.box && adk.length) phones = await openBox(adk, f.box).catch(() => null); // null = replaced key
      Object.assign(this, { session, dek, slots: f.slots, box: f.box, adk: phones ? adk : null });
      this.slotToken = slot.tok ? bytesText(await openSealed(session, slot.tok)) : null;
      this.state = migrate(data);
      this.state.players.forEach((p) => { if (phones?.[p.id]) p.phone = phones[p.id]; });
      this.drive = phones?.$drive || null;
      this.role = this.state.users.find((u) => u.slot === session.id)?.role;
      if (this.slotToken) {
        localStorage.removeItem(TOKEN_KEY); // the code replaces a key that was pasted here before
        this.user = { role: "admin" };
      } else if (!this.token) this.user = { role: "viewer" };
    } else {
      const { data, keyInfo } = await decrypt(file.text, password || this.password, password ? null : this.keyInfo);
      this.keyInfo = keyInfo;
      this.state = migrate(data);
    }
    this.file = file;
    this.sha = file.sha;
  }

  /** password: a personal code, or the group password together with the player's name. */
  async unlock(password, name = null) {
    await this.read(this.file, password);
    if (name !== null && this.usesGroupLogin && this.state.players.length) {
      const p = this.state.players.find((x) => x.name.trim() === name.trim());
      if (!p) { this.state = emptyDb(); this.session = null; throw new Error("unknown-name"); }
      localStorage.setItem(ME_KEY, p.id);
    }
    if (this.slotToken) {
      try {
        await this.checkToken(this.slotToken);
        if (this.file.late) await this.refresh(); // save on top of the newest version
      } catch (e) {
        if (e.rejected) { this.slotToken = null; this.user = { role: "viewer" }; this.loginNote = "מפתח העריכה פג או בוטל. אפשר לצפות; לעריכה פנו ללירון."; }
      }
    }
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
      // no session yet = the file was upgraded to personal logins while this page was open
      await this.read(f, this.session ? null : this.password);
      this.emit();
    } catch (e) {
      if (isLockedOut(e)) return location.reload(); // init() clears the login and explains
      console.warn("refresh failed", e);
    }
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
  /** Passes when the token may write to the repo; otherwise throws a clear reason
      (e.rejected = the key itself is bad, not a passing network problem). */
  async checkToken(token) {
    let res;
    try {
      res = await fetch(`${GITHUB.apiBase}/repos/${GITHUB.repo}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" }, cache: "no-store" });
    } catch { throw new Error("אין חיבור לאינטרנט"); }
    const limited = res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0";
    if (limited || res.status === 429 || res.status >= 500) throw new Error(`גיטהאב לא זמין כרגע (${res.status})`);
    let reason = null;
    if (res.status === 401) reason = "המפתח לא תקין או שפג תוקפו. ודא שהעתקת אותו במלואו (מתחיל ב-github_pat_).";
    else if (res.status === 404 || res.status === 403) reason = `המפתח לא משויך לריפו ${GITHUB.repo}. ביצירת המפתח צריך לבחור Only select repositories ← ${GITHUB.repo.split("/")[1]}.`;
    else if (!res.ok) reason = `שגיאה מגיטהאב (${res.status})`;
    else if (!(await res.json()).permissions?.push) reason = "למפתח אין הרשאת כתיבה. ביצירת המפתח: Repository permissions ← Contents ← Read and write.";
    if (reason) throw Object.assign(new Error(reason), { rejected: true });
  }
  async adminLogin(token) {
    if (looksLikePassword(token)) throw new Error("זה לא נראה כמו מפתח מנהל (מפתח מתחיל ב-github_pat_). קוד אישי או סיסמת קבוצה מוקלדים במסך הכניסה, לא כאן.");
    await this.checkToken(token);
    localStorage.setItem(TOKEN_KEY, token);
    this.user = { role: "admin" };
    await this.refresh();
    this.emit();
  }
  adminLogout() { localStorage.removeItem(TOKEN_KEY); location.reload(); }
  forgetPassword() { [PASS_KEY, TOKEN_KEY, ME_KEY, BOOK_KEY].forEach((k) => localStorage.removeItem(k)); location.reload(); }

  /** First-time setup: create the encrypted file. */
  async setup(token, password, seed) {
    if (seed) checkSeed(seed);
    await this.checkToken(token);
    localStorage.setItem(TOKEN_KEY, token);
    this.user = { role: "admin" };
    const dek = newDataKey();
    const { slot, session } = await makeSlot(GROUP_SLOT, password, dek);
    Object.assign(this, { dek, session, slots: [slot], adk: newDataKey() });
    this.state = seed ? { ...migrate(structuredClone(seed)), users: [] } : emptyDb();
    this.sha = undefined;
    await this.writeNow("הקמת מאגר נתונים");
    localStorage.setItem(PASS_KEY, password);
    localStorage.setItem(BOX_KEY, b64(this.adk));
    this.emit();
  }

  // ---- logins. Read-only unless the owner made them a manager: writing needs a GitHub token.
  /** The player using this device, or null when unknown. */
  get me() {
    const pid = this.usesGroupLogin ? localStorage.getItem(ME_KEY) : this.state.users.find((x) => x.slot === this.session.id)?.pid;
    return this.state.players.find((p) => p.id === pid) || null;
  }
  userOf(pid) { return this.state.users.find((u) => u.pid === pid); }
  get usesGroupLogin() { return !this.session || this.session.id === GROUP_SLOT; }

  /**
   * Change the list of logins and save at once; everything is rolled back when the save fails.
   * fn gets { slots, users, session, secret } to modify; set .rotate to replace the keys,
   * so a removed login cannot read anything saved from now on.
   */
  async changeLogins(fn) {
    if (!this.isOwner) throw new Error("אין הרשאה לניהול משתמשים");
    if (this.changing) throw new Error("פעולה קודמת עוד רצה");
    this.changing = true;
    let old;
    try {
      await this.flush();
      while (this.writing) await this.writing;
      const next = { slots: this.slots, users: [...this.state.users], session: this.session, dek: this.dek, adk: this.adk, secret: this.password };
      if (!next.slots) { // first time: move from "one password" to personal logins
        next.dek = newDataKey();
        next.adk = newDataKey();
        const g = await makeSlot(GROUP_SLOT, this.password, next.dek);
        Object.assign(next, { slots: [g.slot], session: g.session });
      }
      next.slots = [...next.slots];
      await fn(next);
      if (next.rotate) {
        next.dek = newDataKey();
        // without the phone key this device can neither read nor replace the private box
        if (next.adk) next.adk = newDataKey();
        next.slots = await reseal(next.slots, next.dek, next.adk);
      }
      await this.flush(); // edits made while the keys were being prepared
      while (this.writing) await this.writing;
      old = { slots: this.slots, session: this.session, dek: this.dek, adk: this.adk, box: this.box, users: this.state.users };
      Object.assign(this, { slots: next.slots, session: next.session, dek: next.dek, adk: next.adk });
      this.state.users = next.users;
      await this.writeNow("עדכון הרשאות");
      localStorage.setItem(PASS_KEY, next.secret);
      if (this.adk) localStorage.setItem(BOX_KEY, b64(this.adk));
    } catch (e) {
      if (old) { this.state.users = old.users; delete old.users; Object.assign(this, old); }
      throw e;
    } finally { this.changing = false; }
    this.emit();
  }

  /**
   * New logins (or new codes for existing ones) → [{ pid, code }]. Codes are not stored.
   * role: "viewer" (read-only), "manager" (edits sessions and players) or "owner" (also logins).
   * token: the GitHub key a manager saves with; empty = the one this device uses.
   */
  async createUsers(pids, role = "viewer", token = "") {
    const made = [];
    const edits = role !== "viewer";
    if (edits && token) await this.checkToken(token);
    await this.changeLogins(async (n) => {
      if (edits && !n.adk) throw new Error("המכשיר הזה לא מחזיק את מפתח הטלפונים. היכנס עם קוד הבעלים ונסה שוב.");
      for (const pid of pids) {
        const before = n.users.find((u) => u.pid === pid);
        let code;
        do code = newCode(); while (n.slots.some((s) => s.id === code.slice(0, 4)));
        const { slot, session } = await makeSlot(code.slice(0, 4), code.slice(4), n.dek);
        if (edits) {
          slot.adk = await sealTo(slot.pub, n.adk);
          slot.tok = await sealTo(slot.pub, textBytes(token || this.token));
        }
        if (before) {
          if (n.session.id === before.slot) {
            if (role !== before.role) throw new Error("אי אפשר לשנות את ההרשאה של המשתמש שמחובר במכשיר הזה");
            n.session = session; n.secret = code;
          }
          n.slots = n.slots.filter((s) => s.id !== before.slot);
          n.users = n.users.filter((u) => u !== before);
          n.rotate = true;
        }
        n.slots.push(slot);
        n.users.push({ slot: slot.id, pid, role, at: new Date().toISOString().slice(0, 10) });
        made.push({ pid, role, code: formatCode(code) });
      }
    });
    return made;
  }
  revokeUser(pid) {
    return this.changeLogins((n) => {
      const u = n.users.find((x) => x.pid === pid);
      if (!u) return;
      if (n.session.id === u.slot) throw new Error("זה המשתמש שמחובר במכשיר הזה");
      n.slots = n.slots.filter((s) => s.id !== u.slot);
      n.users = n.users.filter((x) => x !== u);
      n.rotate = true;
    });
  }
  changePassword(password) {
    return this.changeLogins(async (n) => {
      const g = await makeSlot(GROUP_SLOT, password, n.dek);
      if (n.session.id === GROUP_SLOT) { n.session = g.session; n.secret = password; }
      n.slots = [...n.slots.filter((s) => s.id !== GROUP_SLOT), g.slot];
      n.rotate = true;
    });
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
  /** The connection to the sheet in Drive: { url, key, sheet, name }. Only managers can read it. */
  checkBox() {
    if (!this.slots || !this.adk) throw new Error("צריך קודם ליצור קוד אישי אחד לפחות, ולהיכנס עם קוד בעלים");
  }
  saveDrive(cfg) {
    this.checkBox();
    this.drive = cfg;
    return this.commit();
  }
  /** Phone numbers go into the private box; what viewers can open never contains them. */
  async encryptAll() {
    const phones = this.drive ? { $drive: this.drive } : {};
    const players = this.state.players.map(({ phone, ...p }) => { if (phone) phones[p.id] = phone; return p; });
    const box = this.adk ? await sealBox(this.adk, phones) : this.box;
    const text = await encryptV2({ ...this.state, players }, this.slots, this.dek, box);
    this.box = box;
    return text;
  }
  async writeNow(message = "עדכון נתונים") {
    if (this.writing) { this.again = true; return this.writing; }
    this.setStatus("saving");
    this.writing = (async () => {
      const content = utf8ToB64(this.slots
        ? await this.encryptAll()
        : await encrypt(this.state, this.keyInfo)); // old format, until the first personal login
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
