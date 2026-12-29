// © 2026 לירון לנגר. כל הזכויות שמורות.
// Boot, access screens and hash router.
import { store, isDemo, MIN_PASSWORD } from "./store.js";
import { syncDrive, drivePending } from "./excel.js";
import { $, $$, esc, toast, dateFmt, destroyCharts, setupChartDefaults } from "./util.js";
import { renderHome, renderSessions, renderPlayers, renderPlayer, renderStats } from "./views.js";
import { renderSession, createSession } from "./session.js";
import { renderAdmin } from "./admin.js";
import { setStatUnit } from "./stats.js";

const view = $("#view");

const routes = [
  [/^#?\/?$/, "home", (r) => renderHome(view, r)],
  [/^#\/sessions$/, "sessions", (r) => renderSessions(view, r)],
  [/^#\/session\/(.+)$/, "sessions", (r, id) => renderSession(view, r, id)],
  [/^#\/players$/, "players", (r) => renderPlayers(view, r)],
  [/^#\/player\/(.+)$/, "players", (r, id) => renderPlayer(view, r, id)],
  [/^#\/stats$/, "stats", (r) => renderStats(view, r)],
  [/^#\/admin$/, "admin", () => renderAdmin(view)],
];

let lastHash = null;
let creating = false; // saving the new session re-renders; never create twice
function render() {
  setStatUnit(store.state.settings?.statUnit);
  const hash = location.hash || "#/";
  if (hash === "#/session/new") {
    if (!store.isAdmin) { location.hash = "#/sessions"; return; }
    if (creating) return;
    const open = store.state.games.filter((g) => g.status === "live").pop();
    if (open && !confirm(`סשן #${open.num} מ-${dateFmt(open.date)} עדיין פתוח.\nאישור = לפתוח סשן נוסף. ביטול = לעבור לסשן הפתוח.`)) {
      location.replace(`#/session/${open.id}`);
      return;
    }
    creating = true;
    createSession()
      .then((id) => location.replace(`#/session/${id}`))
      .catch((e) => { console.error(e); toast("שגיאה ביצירת סשן", true); location.replace("#/sessions"); })
      .finally(() => (creating = false));
    return;
  }
  const scrollY = hash === lastHash ? window.scrollY : 0;
  destroyCharts();
  for (const [re, tab, fn] of routes) {
    const m = hash.match(re);
    if (!m) continue;
    $$("#tabs a").forEach((a) => a.classList.toggle("active", a.dataset.tab === tab));
    fn(render, ...m.slice(1).map(decodeURIComponent));
    lastHash = hash;
    window.scrollTo(0, scrollY);
    return;
  }
  location.hash = "#/";
}

// Re-render on data change, but never while the user is typing in a field.
let pending = false;
function onData() {
  if (document.querySelector(".modal-backdrop")) { pending = true; return; }
  const a = document.activeElement;
  if (a && view.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && a.type !== "checkbox" && a.type !== "file") {
    pending = true; return;
  }
  render();
}
const flushPending = () => setTimeout(() => {
  if (pending && !view.contains(document.activeElement) && !document.querySelector(".modal-backdrop")) { pending = false; render(); }
}, 0);
view.addEventListener("focusout", flushPending);
document.addEventListener("click", flushPending);
document.addEventListener("modal-closed", flushPending);

const STATUS_TXT = { pending: "● שומר…", saving: "● שומר…", error: "⚠ השמירה נכשלה", idle: "✓ נשמר" };
window.addEventListener("save-status", (e) => {
  const el = $("#save-status");
  if (!el) return;
  el.textContent = STATUS_TXT[e.detail];
  el.className = "save-status " + e.detail;
});

function showShell() {
  $("#topbar").hidden = false;
  $("#demo-banner").hidden = !isDemo();
  document.body.classList.toggle("is-admin", store.isAdmin);
  $("#user").innerHTML = store.isAdmin
    ? `<span id="save-status" class="save-status"></span><span class="tag gold">מנהל</span>
       <button class="btn sm ghost" id="forget" title="יציאה">יציאה</button>`
    : `<span class="tag" title="אפשר לצפות בהכל, אי אפשר לשנות">${store.me ? `${esc(store.me.name)} · ` : ""}צפייה בלבד</span>
       <button class="btn sm ghost" id="admin-login" title="כניסת מנהל">🔑</button>
       <button class="btn sm ghost" id="forget" title="יציאה">יציאה</button>`;
  $("#admin-login")?.addEventListener("click", adminLoginDialog);
  $("#forget")?.addEventListener("click", () => { if (confirm("לצאת? תצטרך להתחבר מחדש במכשיר הזה.")) store.forgetPassword(); });
}

/* ------------------------------------------------------------- screens */
const shell = (inner) => {
  $("#topbar").hidden = true;
  view.innerHTML = `<div class="login-wrap"><div class="card login"><div class="chip-logo">♠</div>${inner}</div></div>`;
};

const looksLikeToken = (s) => /^(github_pat_|ghp_|gho_|ghs_)/.test(s.trim());

function renderUnlock(onDone) {
  shell(`
    <h1>פוקר יניב</h1>
    <p class="muted">שם וסיסמת הקבוצה, או קוד אישי אם קיבלתם. פעם אחת בכל מכשיר.</p>
    <form id="f-pass">
      <input type="text" id="uname" autocomplete="username" placeholder="השם שלך באפליקציה (לא צריך עם קוד אישי)">
      <input type="password" id="pass" required autocomplete="current-password" placeholder="סיסמת קבוצה או קוד אישי">
      <details id="admin-box">
        <summary class="muted small" style="cursor:pointer">אני מנהל – יש לי מפתח</summary>
        <input type="password" id="ukey" dir="ltr" placeholder="github_pat_…" style="margin-top:.5rem">
        <p class="muted small" style="margin:.3rem 0 0">המפתח נשמר רק במכשיר הזה. קוד אישי או סיסמת קבוצה עדיין נדרשים.</p>
      </details>
      <button class="btn primary">כניסה</button>
    </form>
    <p class="small neg" id="msg">${esc(store.loginNote || "")}</p>`);
  store.loginNote = "";
  $("#uname").focus();
  $("#f-pass").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = (t) => ($("#msg").textContent = t);
    const pass = $("#pass").value;
    const key = $("#ukey").value.trim();
    if (looksLikeToken(pass)) {
      // an admin pasted the key into the password field – move it where it belongs
      $("#ukey").value = pass.trim();
      $("#pass").value = "";
      $("#admin-box").open = true;
      $("#pass").focus();
      return msg("זה מפתח המנהל, לא קוד כניסה. העברתי אותו לשדה המפתח – עכשיו הקלד את הקוד האישי או את סיסמת הקבוצה.");
    }
    msg("בודק…");
    try { await store.unlock(pass, $("#uname").value); }
    catch (err) {
      return msg({ "bad-password": "קוד או סיסמה שגויים", "unknown-name": "הסיסמה נכונה, אבל השם לא רשום. כתבו אותו כמו שהוא מופיע אצל המנהל." }[err.message] || "שגיאה: " + err.message);
    }
    if (key) {
      try { await store.adminLogin(key); toast("מצב מנהל פעיל"); }
      catch (err) { toast(err.message, true); }
    }
    onDone();
  });
}

function renderSetup(onDone) {
  shell(`
    <h1>הגדרה ראשונית</h1>
    <p class="muted small">עוד אין נתונים בריפו. המנהל מגדיר פעם אחת: מפתח גיטהאב, סיסמת קבוצה, ואת קובץ הנתונים מהאקסל.</p>
    <form id="f-setup">
      <label class="field">מפתח מנהל (GitHub token)
        <input type="password" id="token" required dir="ltr" placeholder="github_pat_…"></label>
      <label class="field">סיסמת קבוצה (תשלחו לחברים)
        <input type="text" id="gpass" required minlength="${MIN_PASSWORD}" placeholder="לפחות ${MIN_PASSWORD} תווים"></label>
      <label class="field">נתונים מהאקסל (seed.json, לא חובה)
        <input type="file" id="seed" accept=".json"></label>
      <button class="btn primary">יצירה</button>
    </form>
    <p class="small" id="msg"></p>`);
  $("#f-setup").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#msg").textContent = "יוצר…";
    try {
      const f = $("#seed").files[0];
      const seed = f ? JSON.parse(await f.text()) : null;
      await store.setup($("#token").value.trim(), $("#gpass").value.trim(), seed);
      onDone();
    } catch (err) { $("#msg").textContent = "שגיאה: " + err.message; }
  });
}

function adminLoginDialog() {
  const wrap = document.createElement("div");
  wrap.className = "modal-backdrop";
  wrap.innerHTML = `
    <div class="modal card login" style="text-align:right">
      <h2>כניסת מנהל</h2>
      <p class="muted small">הדבק את מפתח הגיטהאב (נשמר רק במכשיר הזה).</p>
      <form id="f-admin" class="stack">
        <input type="password" id="atoken" required dir="ltr" placeholder="github_pat_…" style="width:100%">
        <div class="row"><button class="btn primary">כניסה</button><button type="button" class="btn ghost" id="acancel">ביטול</button></div>
      </form>
      <p class="small neg" id="amsg"></p>
    </div>`;
  document.body.appendChild(wrap);
  $("#atoken", wrap).focus();
  $("#acancel", wrap).addEventListener("click", () => wrap.remove());
  $("#f-admin", wrap).addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#amsg", wrap).textContent = "בודק…";
    try { await store.adminLogin($("#atoken", wrap).value.trim()); wrap.remove(); showShell(); render(); toast("מצב מנהל פעיל"); }
    catch (err) { $("#amsg", wrap).textContent = err.message; }
  });
}

/* -------------------------------------------------------------- boot */
function start() {
  showShell();
  store.onChange(onData);
  window.addEventListener("hashchange", render);
  render();
  if (store.loginNote) toast(store.loginNote, true);
  if (drivePending()) syncDrive(); // e.g. the network dropped when the last session was closed
}

async function boot() {
  setupChartDefaults();
  // ask the browser to keep this site's storage (group password, admin key) and not clear it
  navigator.storage?.persist?.().catch(() => {});
  let status;
  try { status = await store.init(); }
  catch (e) {
    console.error(e);
    shell(`<h1>שגיאה בטעינה</h1><p class="muted">${esc(e.message)}</p><button class="btn" id="retry">נסו שוב</button>`);
    $("#retry").addEventListener("click", () => location.reload());
    return;
  }
  if (status === "ok") return start();
  if (status === "need-password") return renderUnlock(start);
  if (status === "no-db") return renderSetup(start);
}

boot();
