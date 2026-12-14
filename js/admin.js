// Admin: players (regular / guest, phone), group access, settings, import / backup.
import { store, isDemo, normPhone } from "./store.js";
import { $, $$, esc, act, toast, todayIso, money, dateFmt, playerName } from "./util.js";
import { addPeopleDialog, whatsappLink } from "./contacts.js";

const appUrl = () => location.origin + location.pathname;

export function renderAdmin(root) {
  if (!store.isAdmin) { root.innerHTML = `<p class="muted">אין הרשאה.</p>`; return; }
  const { players, settings, games } = store.state;
  const adjustments = store.state.adjustments || [];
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
            <td><input type="tel" dir="ltr" data-pphone="${esc(p.id)}" value="${esc(p.phone || "")}" placeholder="—" style="width:9.5rem"></td>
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

    <div class="grid g2 section">
      ${isDemo() ? `
      <div class="card stack">
        <h2>מצב דמו</h2>
        <p class="muted small" style="margin:0">הנתונים נשמרים רק בדפדפן הזה. כדי לשתף עם הקבוצה צריך לחבר ריפו בגיטהאב (ראו README).</p>
        <div><button class="btn danger" id="reset">איפוס דמו</button></div>
      </div>` : `
      <div class="card stack">
        <h2>גישה לקבוצה</h2>
        <p class="muted small" style="margin:0">כל מי שיש לו את הקישור ואת סיסמת הקבוצה יכול לצפות. רק המכשיר הזה (עם מפתח המנהל) יכול לערוך.</p>
        <div class="row">
          <a class="btn" target="_blank" rel="noopener" href="${whatsappLink(`♠ אפליקציית הפוקר שלנו: ${appUrl()}`)}">שליחת קישור לקבוצה בווטסאפ</a>
        </div>
        <label class="field">סיסמת קבוצה חדשה
          <div class="row"><input type="text" id="new-pass" placeholder="לפחות 6 תווים"><button class="btn" id="change-pass">החלפה</button></div>
        </label>
        <div><button class="btn ghost sm" id="admin-out">יציאה ממצב מנהל במכשיר הזה</button></div>
      </div>`}

      <div class="card stack">
        <h2>הגדרות ונתונים</h2>
        <label class="field">סכום כניסה ברירת מחדל (₪)
          <input type="number" id="buyin" value="${settings.buyIn ?? 50}">
        </label>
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
    if (confirm(`למחוק את ${p.name}? (אין לו סשנים)`)) act(() => store.deletePlayer(p.id), "נמחק");
  }));

  $("#adj-add", root).addEventListener("click", () => {
    const pid = $("#adj-player", root).value;
    const amount = Number($("#adj-amount", root).value);
    const date = $("#adj-date", root).value;
    const note = $("#adj-note", root).value.trim();
    if (!amount) return toast("הקלד סכום (למשל -200)", true);
    if (!date) return toast("בחר תאריך", true);
    if (!confirm(`להוסיף תיקון יתרה של ₪${amount} ל${playerName(pid)} בתאריך ${dateFmt(date)}?`)) return;
    act(() => store.saveAdjustment({ id: "a" + Date.now().toString(36), pid, amount, date, note }), "התיקון נשמר");
  });
  $$("[data-adel]", root).forEach((b) => b.addEventListener("click", () => {
    if (confirm("למחוק את תיקון היתרה?")) act(() => store.deleteAdjustment(b.dataset.adel), "נמחק");
  }));

  $("#buyin", root).addEventListener("change", (e) =>
    act(() => store.saveSettings({ ...settings, buyIn: Number(e.target.value) || 50 }), "נשמר"));

  $("#change-pass", root)?.addEventListener("click", () => {
    const pass = $("#new-pass", root).value.trim();
    if (pass.length < 6) return toast("סיסמה קצרה מדי", true);
    if (!confirm("להחליף את סיסמת הקבוצה? כל החברים יצטרכו להקליד את החדשה.")) return;
    act(() => store.changePassword(pass), "הסיסמה הוחלפה");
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
      if (!confirm(`לייבא ${seed.games.length} סשנים ו-${seed.players.length} שחקנים? (רשומות עם אותו מזהה יוחלפו)`)) return;
      await act(() => store.importSeed(seed), "הייבוא הושלם");
    } catch (err) { toast("שגיאה: " + err.message, true); }
    e.target.value = "";
  });
  $("#backup", root).addEventListener("click", () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(store.exportDb(), null, 1)], { type: "application/json" }));
    a.download = `poker-backup-${todayIso()}.json`;
    a.click();
  });
}
