// © 2026 לירון לנגר. כל הזכויות שמורות.
// Admin: players (regular / guest, phone), group access, settings, import / backup.
import { store, isDemo, normPhone, MIN_PASSWORD } from "./store.js";
import { $, $$, esc, act, toast, todayIso, money, dateFmt, playerName } from "./util.js";
import { addPeopleDialog, whatsappLink } from "./contacts.js";
import { downloadExcel, syncDrive, drivePending, connectDrive, newDriveKey, driveScript } from "./excel.js";

const appUrl = () => location.origin + location.pathname;

/** Shows new codes once, with a WhatsApp / copy button for each. */
function codesDialog(made) {
  const wrap = document.createElement("div");
  wrap.className = "modal-backdrop";
  const text = ({ pid, code, role }) => `היי ${playerName(pid)}, זה הקישור לאפליקציית הפוקר שלנו: ${appUrl()}\nהקוד האישי שלך (${role === "viewer" ? "לצפייה בלבד" : "כולל עריכה"}, לא להעביר הלאה): ${code}`;
  wrap.innerHTML = `
    <div class="modal card">
      <h2>${made.length === 1 ? "קוד הכניסה מוכן" : `${made.length} קודי כניסה מוכנים`}</h2>
      <p class="muted small">הקודים מוצגים <b>פעם אחת</b> ולא נשמרים בשום מקום. שלחו אותם עכשיו. אם קוד הלך לאיבוד, מנפיקים חדש.</p>
      <div class="table-wrap"><table><tbody>${made.map((m, i) => {
        const { pid, code } = m;
        const phone = store.state.players.find((p) => p.id === pid)?.phone;
        return `<tr><td><b>${esc(playerName(pid))}</b></td><td><code class="login-code" dir="ltr">${esc(code)}</code></td>
          <td class="row" style="flex-wrap:nowrap"><a class="btn sm" target="_blank" rel="noopener" href="${whatsappLink(text(m), phone)}">ווטסאפ</a>
          <button class="btn sm" data-copy="${i}">העתקה</button></td></tr>`;
      }).join("")}</tbody></table></div>
      <div class="row section"><button class="btn primary" data-close>סיימתי לשלוח</button></div>
    </div>`;
  document.body.appendChild(wrap);
  $$("[data-copy]", wrap).forEach((b) => b.addEventListener("click", () => {
    navigator.clipboard.writeText(text(made[+b.dataset.copy])).then(() => toast("הועתק"), () => toast("ההעתקה נכשלה", true));
  }));
  $("[data-close]", wrap).addEventListener("click", () => {
    wrap.remove();
    document.dispatchEvent(new Event("modal-closed"));
  });
}

const DRIVE_KEY = "poker-drive-key"; // kept between copying the script and pasting its link

/** Download the workbook, and the one sheet in Drive that is updated after every session. */
function excelCard() {
  const d = store.drive;
  const link = d?.sheet ? `<a href="${esc(d.sheet)}" target="_blank" rel="noopener">${esc(d.name || "הקובץ בדרייב")}</a>` : esc(d?.name || "הקובץ בדרייב");
  return `
    <div class="card section stack" id="excel">
      <h2 style="margin:0">אקסל</h2>
      <p class="muted small" style="margin:0">אותו מבנה כמו הקובץ המקורי: גיליון Poker עם הסיכום והגרף, וגיליון DATA. נבנה מהנתונים שבאפליקציה.</p>
      <div class="row"><button class="btn" id="xl-download">⬇ הורדת אקסל</button></div>
      ${d ? `
      <div class="muted small">מחובר: ${link}. מתעדכן במקום בסיום כל סשן.${drivePending() ? ' <b class="neg">העדכון האחרון מהמכשיר הזה לא הגיע.</b>' : ""}</div>
      <div class="row"><button class="btn" id="xl-sync">עדכון עכשיו</button>
        ${store.isOwner ? '<button class="btn ghost sm" id="xl-off">ניתוק</button>' : ""}</div>` : ""}
      ${!d && !isDemo() && store.isOwner ? `
      <details>
        <summary>חיבור לקובץ קבוע בדרייב (פעם אחת, מהמחשב)</summary>
        <ol class="small">
          <li>בדרייב פותחים את האקסל ב-Google Sheets ויוצרים עותק: <b>קובץ ← יצירת עותק</b>. העותק הוא הקובץ שהאפליקציה תעדכן, והמקור נשאר כמו שהוא להשוואה.<br>אם זה קובץ xlsx, קודם <b>קובץ ← שמירה כ-Google Sheets</b>.</li>
          <li>בעותק: <b>תוספים ← Apps Script</b>. מוחקים את מה שכתוב שם, מדביקים את הסקריפט ושומרים.<br><button class="btn sm" id="xl-script">העתקת הסקריפט</button></li>
          <li><b>פריסה ← פריסה חדשה ← אפליקציית אינטרנט</b>. הפעלה בתור: <b>אני</b>. למי יש גישה: <b>כל אחד</b> (Anyone). מאשרים את ההרשאה לקובץ הזה.</li>
          <li>מעתיקים את הקישור שמסתיים ב-<code dir="ltr">/exec</code> ומדביקים כאן:
            <div class="row"><input type="text" inputmode="url" dir="ltr" id="xl-url" style="flex:1;min-width:12rem" placeholder="https://script.google.com/macros/s/…/exec" autocomplete="off"><button class="btn primary" id="xl-connect">חיבור ועדכון</button></div></li>
        </ol>
      </details>` : ""}
    </div>`;
}

/** Turn a player into a manager. The GitHub key travels inside the code and is never shown. */
function managerDialog(pid, onOk) {
  const wrap = document.createElement("div");
  wrap.className = "modal-backdrop";
  wrap.innerHTML = `
    <div class="modal card">
      <h2>קוד עריכה ל${esc(playerName(pid))}</h2>
      <p class="muted small">הקוד מאפשר כניסה עם עריכה. מפתח גיטהאב נשמר מוצפן בתוכו: לא צריך לשלוח אותו והוא לא מוצג לאף אחד.</p>
      <form class="stack">
        <label class="field">הרשאה
          <select data-role><option value="manager">מנהל: סשנים, שחקנים ונתונים</option><option value="owner">בעלים: גם משתמשים וסיסמה (רק לך)</option></select></label>
        <label class="field">מפתח נפרד (לא חובה; ריק = המפתח של המכשיר הזה)
          <input type="password" dir="ltr" data-token placeholder="github_pat_…" autocomplete="off"></label>
        <p class="muted small" style="margin:0">מפתח נפרד מאפשר לבטל מנהל אחד בגיטהאב בלי להחליף גם את שלך.</p>
        <div class="row"><button class="btn primary">יצירת קוד</button><button type="button" class="btn ghost" data-x>ביטול</button></div>
      </form>
    </div>`;
  document.body.appendChild(wrap);
  const close = () => { wrap.remove(); document.dispatchEvent(new Event("modal-closed")); };
  $("[data-x]", wrap).addEventListener("click", close);
  $("form", wrap).addEventListener("submit", (e) => {
    e.preventDefault();
    const role = $("[data-role]", wrap).value, token = $("[data-token]", wrap).value.trim();
    close();
    onOk(role, token);
  });
}

const ROLE = { manager: "מנהל", owner: "בעלים" };

/** Personal logins: one row per player / guest. */
function usersCard(sorted) {
  const rows = sorted.filter((p) => p.active !== false || store.userOf(p.id));
  const missing = rows.filter((p) => !store.userOf(p.id)).length;
  return `
    <div class="card section" id="users">
      <div class="spread">
        <h2 style="margin:0">משתמשים והרשאות</h2>
        ${missing ? `<button class="btn primary" id="users-all">קוד צפייה לכל מי שאין (${missing})</button>` : ""}
      </div>
      <p class="muted small">
        <b>צפייה</b>: רואים תוצאות וסטטיסטיקות, בלי טלפונים ובלי לשנות כלום. <b>מנהל</b>: עורך סשנים, שחקנים ונתונים, בלי הכרטיס הזה.
        ביטול חוסם רק את הקוד האישי. מי שמכיר גם את סיסמת הקבוצה ייחסם רק אחרי שתחליף אותה.
      </p>
      <div class="table-wrap"><table>
        <thead><tr><th>שם</th><th>סוג</th><th>כניסה</th><th></th></tr></thead>
        <tbody>${rows.map((p) => {
          const u = store.userOf(p.id);
          const own = store.me?.id === p.id;
          return `<tr><td><b>${esc(p.name)}</b></td>
            <td>${p.type === "guest" ? '<span class="tag">אורח</span>' : '<span class="tag gold">קבוע</span>'}</td>
            <td>${u ? `<span class="pos">✓ ${ROLE[u.role] || "צפייה"}</span> <span class="muted small">מ-${dateFmt(u.at)}${own ? " · המכשיר הזה" : ""}</span>` : '<span class="muted">אין משתמש</span>'}</td>
            <td class="row" style="flex-wrap:nowrap">${u
              ? `<button class="btn sm" data-ucode="${esc(p.id)}">קוד חדש</button>${own || ROLE[u.role] ? "" : `<button class="btn sm" data-umanager="${esc(p.id)}">הפיכה למנהל</button>`}${own ? "" : `<button class="btn sm danger" data-urevoke="${esc(p.id)}">ביטול</button>`}`
              : `<button class="btn sm" data-ucreate="${esc(p.id)}">לצפייה</button><button class="btn sm" data-umanager="${esc(p.id)}">למנהל</button>`}</td></tr>`;
        }).join("")}</tbody>
      </table></div>
    </div>`;
}

export function renderAdmin(root) {
  if (!store.isAdmin) { root.innerHTML = `<p class="muted">אין הרשאה.</p>`; return; }
  const { players, settings, games } = store.state;
  const adjustments = store.state.adjustments || [];
  const phones = isDemo() || store.hasPhones;
  const gamesOf = (pid) => games.filter((g) => g.results?.[pid]).length;
  const sorted = [...players].sort((a, b) =>
    (a.type === "guest") - (b.type === "guest") || (b.active !== false) - (a.active !== false) || a.name.localeCompare(b.name, "he"));

  root.innerHTML = `
    <h1>ניהול</h1>

    <div class="card section">
      <div class="spread">
        <h2 style="margin:0">שחקנים ואורחים</h2>
        <button class="btn primary" id="add-people">📱 הוספה מאנשי קשר</button>
      </div>
      <p class="muted small">
        <b>קבוע</b>: נספר בטבלאות ובסטטיסטיקה. <b>אורח</b>: נרשם בסשן אבל לא נכנס לטבלאות.
        שינוי אורח לקבוע מכניס את כל הסשנים שלו לסטטיסטיקה. <b>לא פעיל</b>: נשאר בהיסטוריה ולא מוצע בסשן חדש.
      </p>
      <div class="table-wrap"><table>
        <thead><tr><th>שם</th><th>טלפון</th><th>סוג</th><th>פעיל</th><th>סשנים</th><th></th></tr></thead>
        <tbody>${sorted.map((p) => `
          <tr>
            <td><input type="text" data-pname="${esc(p.id)}" value="${esc(p.name)}" style="width:9rem"></td>
            <td><input type="tel" dir="ltr" data-pphone="${esc(p.id)}" value="${esc(p.phone || "")}" placeholder="${phones ? "—" : "נעול"}" ${phones ? "" : 'disabled title="טלפונים נפתחים רק עם קוד מנהל"'} style="width:9.5rem"></td>
            <td><select data-ptype="${esc(p.id)}">
              <option value="regular" ${p.type !== "guest" ? "selected" : ""}>קבוע</option>
              <option value="guest" ${p.type === "guest" ? "selected" : ""}>אורח</option></select></td>
            <td><input type="checkbox" data-pactive="${esc(p.id)}" ${p.active !== false ? "checked" : ""}></td>
            <td class="num">${gamesOf(p.id)}</td>
            <td class="row" style="flex-wrap:nowrap">
              ${p.phone ? `<a class="btn sm" target="_blank" rel="noopener" title="שליחת קישור לאפליקציה בווטסאפ" href="${whatsappLink(`היי ${p.name}, זה הקישור לאפליקציית הפוקר שלנו: ${appUrl()}`, p.phone)}">ווטסאפ</a>` : ""}
              ${gamesOf(p.id) ? "" : `<button class="btn sm danger" data-pdel="${esc(p.id)}">מחיקה</button>`}
            </td>
          </tr>`).join("")}
        </tbody>
      </table></div>
    </div>

    ${isDemo() || !store.isOwner ? "" : usersCard(sorted)}

    <div class="card section">
      <h2>תיקוני יתרה</h2>
      <p class="muted small" style="margin-top:-.3rem">
        ליישור יתרה של שחקן כשיש פער שלא נמצא לו סשן. התיקון נספר ברווח הכולל, בשנה שלו ובגרף המצטבר –
        <b>לא</b> במספר הסשנים, בממוצע, בנצחונות, ברצפים או בשיא/שפל. מסומן ב-* ומופיע בדף השחקן.
      </p>
      ${adjustments.length ? `<div class="table-wrap"><table>
        <thead><tr><th>שחקן</th><th>סכום</th><th>תאריך</th><th>הערה</th><th></th></tr></thead>
        <tbody>${[...adjustments].sort((a, b) => b.date.localeCompare(a.date)).map((a) => `
          <tr><td>${esc(playerName(a.pid))}</td><td>${money(Number(a.amount))}</td><td>${dateFmt(a.date)}</td><td>${esc(a.note || "")}</td>
            <td><button class="btn sm danger" data-adel="${esc(a.id)}">מחיקה</button></td></tr>`).join("")}
        </tbody></table></div>` : ""}
      <div class="row" style="margin-top:.7rem">
        <label class="field">שחקן
          <select id="adj-player">${sorted.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("")}</select></label>
        <label class="field">סכום ₪ (מינוס להורדה)
          <input type="number" id="adj-amount" step="10" placeholder="-200" style="width:7rem"></label>
        <label class="field">תאריך (קובע לאיזו שנה)
          <input type="date" id="adj-date" value="${new Date().getFullYear() - 1}-12-31"></label>
        <label class="field" style="flex:1;min-width:10rem">הערה
          <input type="text" id="adj-note" placeholder="יישור מול האפליקציה המקבילה"></label>
        <button class="btn primary" id="adj-add" style="align-self:flex-end">+ הוספת תיקון</button>
      </div>
    </div>

    ${excelCard()}

    <div class="grid g2 section">
      ${isDemo() ? `
      <div class="card stack">
        <h2>מצב דמו</h2>
        <p class="muted small" style="margin:0">הנתונים נשמרים רק בדפדפן הזה. כדי לשתף עם הקבוצה צריך לחבר ריפו בגיטהאב (ראו README).</p>
        <div><button class="btn danger" id="reset">איפוס דמו</button></div>
      </div>` : `
      <div class="card stack">
        <h2>גישה לקבוצה</h2>
        <p class="muted small" style="margin:0">שחקן רשום נכנס עם השם שלו וסיסמת הקבוצה, ונשאר מחובר במכשיר. זו כניסה לצפייה בלבד.</p>
        <div class="row">
          <a class="btn" target="_blank" rel="noopener" href="${whatsappLink(`♠ אפליקציית הפוקר שלנו: ${appUrl()}`)}">שליחת קישור לקבוצה בווטסאפ</a>
        </div>
        ${store.isOwner ? `<label class="field">סיסמת קבוצה חדשה
          <div class="row"><input type="text" id="new-pass" placeholder="לפחות ${MIN_PASSWORD} תווים"><button class="btn" id="change-pass">החלפה</button></div>
        </label>` : ""}
        ${store.slotToken ? "" : `<div><button class="btn ghost sm" id="admin-out">יציאה ממצב מנהל במכשיר הזה</button></div>`}
      </div>`}

      <div class="card stack">
        <h2>הגדרות ונתונים</h2>
        <label class="field">סכום כניסה ברירת מחדל (₪)
          <input type="number" id="buyin" value="${settings.buyIn ?? 50}">
        </label>
        <label class="field">כניסה אחת לסטטיסטיקה (₪)
          <input type="number" id="stat-unit" value="${settings.statUnit ?? 100}">
        </label>
        <p class="muted small" style="margin:0">ספירת הכניסות בסטטיסטיקה לפי סכום: ₪50 = חצי כניסה, ₪150 = כניסה וחצי, בלי קשר לסכום הכניסה של הסשן.</p>
        <p class="muted small" style="margin:0">${games.length} סשנים · ${players.length} שחקנים ואורחים</p>
        <label class="field">ייבוא מהאקסל (קובץ <code>seed.json</code> מהסקריפט, או גיבוי)
          <input type="file" id="seed-file" accept=".json,application/json">
        </label>
        <div><button class="btn" id="backup">⬇ הורדת גיבוי</button></div>
      </div>
    </div>`;

  const byId = (id) => players.find((x) => x.id === id);
  const savePlayer = (p) => act(() => store.savePlayer(p), "נשמר");

  $("#add-people", root).addEventListener("click", async () => {
    const ids = await addPeopleDialog({ title: "הוספת שחקנים ואורחים", defaultType: "regular" });
    if (ids.length) toast(`נוספו ${ids.length}`);
  });
  $$("[data-pname]", root).forEach((inp) => inp.addEventListener("change", () => {
    const p = byId(inp.dataset.pname); savePlayer({ ...p, name: inp.value.trim() || p.name });
  }));
  $$("[data-pphone]", root).forEach((inp) => inp.addEventListener("change", () => {
    const p = byId(inp.dataset.pphone); savePlayer({ ...p, phone: normPhone(inp.value) });
  }));
  $$("[data-ptype]", root).forEach((sel) => sel.addEventListener("change", () => {
    const p = byId(sel.dataset.ptype); savePlayer({ ...p, type: sel.value });
  }));
  $$("[data-pactive]", root).forEach((cb) => cb.addEventListener("change", () => {
    const p = byId(cb.dataset.pactive); savePlayer({ ...p, active: cb.checked });
  }));
  $$("[data-pdel]", root).forEach((b) => b.addEventListener("click", () => {
    const p = byId(b.dataset.pdel);
    if (confirm(`למחוק את ${p.name}? (אין לו סשנים)`)) act(async () => {
      if (store.userOf(p.id) && !isDemo()) await store.revokeUser(p.id); // never leave a login without an owner
      await store.deletePlayer(p.id);
    }, "נמחק");
  }));

  // creating keys takes a moment on a phone: lock the buttons and say so
  const busy = (fn) => async () => {
    const btns = $$("#users button, #change-pass", root);
    btns.forEach((b) => (b.disabled = true));
    toast("מעדכן הרשאות…");
    await act(fn);
    btns.forEach((b) => (b.disabled = false));
  };
  const create = (pids, role, token) => busy(async () => codesDialog(await store.createUsers(pids, role, token)))();
  $("#users-all", root)?.addEventListener("click", () => {
    const pids = sorted.filter((p) => p.active !== false && !store.userOf(p.id)).map((p) => p.id);
    if (confirm(`ליצור קוד לצפייה בלבד ל-${pids.length} שחקנים ואורחים?`)) create(pids);
  });
  $$("[data-ucreate]", root).forEach((b) => b.addEventListener("click", () => create([b.dataset.ucreate])));
  $$("[data-ucode]", root).forEach((b) => b.addEventListener("click", () => {
    const pid = b.dataset.ucode, role = store.userOf(pid).role || "viewer";
    if (role !== "viewer" && store.me?.id !== pid) return managerDialog(pid, (r, token) => create([pid], r, token));
    if (confirm(`להנפיק קוד חדש ל${playerName(pid)}? הקוד הקודם יפסיק לעבוד.`)) create([pid], role);
  }));
  $$("[data-umanager]", root).forEach((b) => b.addEventListener("click", () =>
    managerDialog(b.dataset.umanager, (role, token) => create([b.dataset.umanager], role, token))));
  $$("[data-urevoke]", root).forEach((b) => b.addEventListener("click", () => {
    const pid = b.dataset.urevoke;
    const extra = ROLE[store.userOf(pid).role] ? "\nאם היה לו מפתח נפרד, מחק אותו גם בגיטהאב." : "";
    if (!confirm(`לבטל את הכניסה של ${playerName(pid)}?${extra}`)) return;
    busy(async () => { await store.revokeUser(pid); toast("המשתמש בוטל"); })();
  }));

  $("#adj-add", root).addEventListener("click", () => {
    const pid = $("#adj-player", root).value;
    const amount = Number($("#adj-amount", root).value);
    const date = $("#adj-date", root).value;
    const note = $("#adj-note", root).value.trim();
    if (!amount) return toast("הקלד סכום (למשל -200)", true);
    if (!date) return toast("בחר תאריך", true);
    if (!confirm(`להוסיף תיקון יתרה של ₪${amount} ל${playerName(pid)} בתאריך ${dateFmt(date)}?`)) return;
    act(() => store.saveAdjustment({ id: "a" + Date.now().toString(36), pid, amount, date, note }), "התיקון נשמר").then((ok) => ok && syncDrive());
  });
  $$("[data-adel]", root).forEach((b) => b.addEventListener("click", () => {
    if (confirm("למחוק את תיקון היתרה?")) act(() => store.deleteAdjustment(b.dataset.adel), "נמחק").then((ok) => ok && syncDrive());
  }));

  $("#buyin", root).addEventListener("change", (e) =>
    act(() => store.saveSettings({ ...settings, buyIn: Number(e.target.value) || 50 }), "נשמר"));

  $("#stat-unit", root).addEventListener("change", (e) =>
    act(() => store.saveSettings({ ...settings, statUnit: Number(e.target.value) || 100 }), "נשמר"));

  $("#change-pass", root)?.addEventListener("click", () => {
    const pass = $("#new-pass", root).value.trim();
    if (pass.length < MIN_PASSWORD) return toast(`סיסמה קצרה מדי (לפחות ${MIN_PASSWORD} תווים)`, true);
    if (!confirm("לשמור סיסמת קבוצה חדשה? מי שנכנס עם הקודמת יצטרך להקליד את החדשה. קודים אישיים ממשיכים לעבוד.")) return;
    busy(async () => { await store.changePassword(pass); toast("סיסמת הקבוצה נשמרה"); })();
  });
  $("#admin-out", root)?.addEventListener("click", () => {
    if (confirm("לצאת ממצב מנהל? תצטרך להדביק שוב את המפתח כדי לערוך.")) store.adminLogout();
  });
  $("#reset", root)?.addEventListener("click", () => {
    if (confirm("לאפס את נתוני הדמו ולטעון מחדש מהאקסל?")) store.resetDemo();
  });

  $("#seed-file", root).addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const seed = JSON.parse(await file.text());
      if (!Array.isArray(seed.games) || !Array.isArray(seed.players)) throw new Error("קובץ לא תקין");
      if (seed.supplement) {
        const ids = {};
        for (const p of seed.players) {
          const twin = players.find((x) => x.id !== p.id && x.name.trim() === p.name);
          if (twin && !players.some((x) => x.id === p.id)
            && confirm(`כבר יש ${twin.type === "guest" ? "אורח" : "שחקן"} בשם ${p.name}. זה אותו אדם? אישור = לצרף את ההיסטוריה אליו, ביטול = שחקן נפרד.`)) ids[p.id] = twin.id;
        }
        if (!confirm(`להוסיף היסטוריה של ${seed.players.map((p) => p.name).join(", ")} ל-${seed.games.length} סשנים? שום נתון קיים לא ישתנה.`)) return;
        let res;
        if (await act(async () => { res = await store.supplement(seed, ids); })) {
          toast(`נוספו ${res.added} רשומות${res.missing ? ` · ${res.missing} סשנים לא נמצאו` : ""}`, !!res.missing);
          syncDrive();
        }
        return;
      }
      if (!confirm(`לייבא ${seed.games.length} סשנים ו-${seed.players.length} שחקנים? (רשומות עם אותו מזהה יוחלפו)`)) return;
      if (await act(() => store.importSeed(seed), "הייבוא הושלם")) syncDrive();
    } catch (err) { toast("שגיאה: " + err.message, true); }
    finally { e.target.value = ""; }
  });
  $("#xl-download", root).addEventListener("click", () => act(downloadExcel));
  $("#xl-sync", root)?.addEventListener("click", async (e) => {
    e.target.disabled = true;
    const res = await syncDrive();
    toast(res.ok ? "האקסל בדרייב עודכן" : "שגיאה: " + res.error, !res.ok);
    renderAdmin(root);
  });
  $("#xl-off", root)?.addEventListener("click", () => {
    if (confirm("לנתק את הקובץ בדרייב? הוא יישאר שם, אבל לא יתעדכן יותר.")) act(() => store.saveDrive(null), "נותק");
  });
  $("#xl-script", root)?.addEventListener("click", () => {
    const key = localStorage.getItem(DRIVE_KEY) || newDriveKey();
    localStorage.setItem(DRIVE_KEY, key);
    navigator.clipboard.writeText(driveScript(key)).then(() => toast("הסקריפט הועתק"), () => toast("ההעתקה נכשלה", true));
  });
  $("#xl-connect", root)?.addEventListener("click", async (e) => {
    const key = localStorage.getItem(DRIVE_KEY), url = $("#xl-url", root).value.trim();
    if (!key) return toast("קודם מעתיקים את הסקריפט מכאן", true);
    if (!confirm("הנתונים בקובץ המחובר יוחלפו בנתוני האפליקציה. זה העותק, ולא המקור?")) return;
    e.target.disabled = true;
    if (await act(() => connectDrive(url, key), "הקובץ חובר ועודכן")) localStorage.removeItem(DRIVE_KEY);
    else e.target.disabled = false;
  });
  $("#backup", root).addEventListener("click", () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(store.exportDb(), null, 1)], { type: "application/json" }));
    a.download = `poker-backup-${todayIso()}.json`;
    a.click();
  });
}
