// © 2026 לירון לנגר. כל הזכויות שמורות.
// Adding people from the phone: Contact Picker (Android Chrome), a shared contact
// card (.vcf – from WhatsApp "share contact" or iPhone Contacts), or by hand.
import { store, normPhone, BOOK_KEY } from "./store.js";
import { $, $$, esc, toast } from "./util.js";

export const contactPickerSupported = () => "contacts" in navigator && "ContactsManager" in window;

/** Parse one or more vCards → [{name, phone}] */
export function parseVcf(text) {
  // Android exports Hebrew names as quoted-printable, broken over lines that end with "="
  let unfolded = text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, ""), before;
  do { before = unfolded; unfolded = unfolded.replace(/^([^:\n]*QUOTED-PRINTABLE[^\n]*)=\n/gim, "$1"); } while (unfolded !== before);
  const qp = (s) => {
    const bytes = [];
    s.replace(/=\n/g, "").replace(/=([0-9A-F]{2})|([^=])/gi, (_, hex, ch) => {
      if (hex) bytes.push(parseInt(hex, 16));
      else bytes.push(...new TextEncoder().encode(ch));
      return "";
    });
    return new TextDecoder().decode(new Uint8Array(bytes));
  };
  const val = (line) => {
    const i = line.indexOf(":");
    const v = line.slice(i + 1).trim();
    return /QUOTED-PRINTABLE/i.test(line.slice(0, i)) ? qp(v) : v.replace(/\\,/g, ",").replace(/\\;/g, ";");
  };
  const out = [];
  for (const card of unfolded.split(/BEGIN:VCARD/i).slice(1)) {
    const lines = card.split("\n");
    const fn = lines.find((l) => /^FN[;:]/i.test(l));
    const n = lines.find((l) => /^N[;:]/i.test(l));
    const tels = lines.filter((l) => /^(item\d+\.)?TEL[;:]/i.test(l));
    const tel = tels.find((l) => /CELL|MOBILE|IPHONE/i.test(l.split(":")[0])) || tels[0];
    let name = fn ? val(fn) : "";
    if (!name && n) name = val(n).split(";").slice(0, 2).reverse().join(" ").trim();
    const phone = tel ? normPhone(val(tel)) : "";
    if (name || phone) out.push({ name: name || phone, phone });
  }
  return out;
}

/* The phone's contacts for name completion. A web page may not read the address book, so the
   manager loads an exported file once. It stays on this device and is never uploaded. */
const book = () => { try { return JSON.parse(localStorage.getItem(BOOK_KEY)) || []; } catch { return []; } };
function saveBook(cs) {
  const seen = new Set();
  const list = cs.filter((c) => c.name && !seen.has(c.name + c.phone) && seen.add(c.name + c.phone));
  if (list.length) localStorage.setItem(BOOK_KEY, JSON.stringify(list));
  return list.length;
}

/** Up to 6 people whose name has a word starting with the typed text (then: containing it). */
export function suggest(text) {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  const known = store.state.players.map((p) => ({ name: p.name, phone: p.phone || "", type: p.type || "regular" }));
  const rank = ({ name }) => {
    const n = name.toLowerCase();
    return n.startsWith(q) ? 0 : n.split(/\s+/).some((w) => w.startsWith(q)) ? 1 : n.includes(q) ? 2 : 3;
  };
  return [...known, ...book().filter((c) => !matchPlayer(c))]
    .map((c) => ({ c, r: rank(c) })).filter((x) => x.r < 3)
    .sort((a, b) => a.r - b.r).slice(0, 6).map((x) => x.c); // stable: players before contacts
}

/** Find an existing player for a contact (same phone, else same name). */
function matchPlayer(c) {
  const ps = store.state.players;
  return (c.phone && ps.find((p) => p.phone && normPhone(p.phone) === c.phone))
    || ps.find((p) => p.name.trim() === c.name.trim());
}

/**
 * Opens the "add people" dialog. Resolves with the ids of the chosen players
 * (new players are created as regular or guest, existing ones are reused).
 */
export function addPeopleDialog({ title = "הוספת שחקנים", defaultType = "regular" } = {}) {
  return new Promise((resolve) => {
    const list = []; // {name, phone, type, match}
    const wrap = document.createElement("div");
    wrap.className = "modal-backdrop";
    document.body.appendChild(wrap);

    const close = (ids) => {
      wrap.remove();
      resolve(ids);
      document.dispatchEvent(new Event("modal-closed")); // let deferred re-renders run
    };
    const push = (cs) => {
      for (const c of cs) {
        if (!c.name && !c.phone) continue;
        if (list.some((x) => (c.phone && x.phone === c.phone) || x.name === c.name)) continue;
        const m = matchPlayer(c);
        list.push({ ...c, type: m?.type || defaultType, match: m || null });
      }
      draw();
    };

    const draw = () => {
      wrap.innerHTML = `
        <div class="modal card">
          <div class="spread"><h2 style="margin:0">${esc(title)}</h2><button class="btn sm ghost" data-x>✕</button></div>
          <div class="stack section" style="margin-top:.8rem">
            <div class="row">
              ${contactPickerSupported() ? `<button class="btn primary" data-pick>📱 מאנשי הקשר</button>` : ""}
              <label class="btn">📎 כרטיס איש קשר
                <input type="file" accept=".vcf,text/vcard,text/x-vcard" multiple hidden data-vcf></label>
            </div>
            <p class="muted small" style="margin:0">${contactPickerSupported()
              ? "אפשר לבחור כמה אנשי קשר בבת אחת."
              : "באייפון: אנשי קשר ← איש קשר ← שיתוף ← שמירה בקבצים, ואז לבחור כאן את הקובץ. בווטסאפ: שיתוף איש קשר שולח קובץ כזה."}</p>
            <div class="row">
              <input type="text" placeholder="שם" data-mname autocomplete="off" style="flex:1;min-width:8rem">
              <input type="tel" placeholder="טלפון (לא חובה)" dir="ltr" data-mphone style="flex:1;min-width:8rem">
              <button class="btn" data-manual>הוספה</button>
            </div>
            <div class="pills" data-suggest></div>
            <div class="row small muted">
              ${book().length ? `השלמה מתוך ${book().length} אנשי קשר, שמורים רק במכשיר הזה.` : "כדי שיושלמו גם שמות מאנשי הקשר, טוענים פעם אחת קובץ אנשי קשר."}
              <label class="btn sm">${book().length ? "עדכון" : "טעינת אנשי קשר"}
                <input type="file" accept=".vcf,text/vcard,text/x-vcard" hidden data-book></label>
              ${book().length ? `<button class="btn sm ghost" data-bookdel>מחיקה</button>` : ""}
            </div>
          </div>
          ${list.length ? `
          <div class="table-wrap section"><table>
            <thead><tr><th>שם</th><th>טלפון</th><th>סוג</th><th></th></tr></thead>
            <tbody>${list.map((c, i) => `
              <tr>
                <td>${c.match ? `<b>${esc(c.match.name)}</b> <span class="tag">קיים</span>` : `<input type="text" data-name="${i}" value="${esc(c.name)}" style="width:9rem">`}</td>
                <td class="num small">${esc(c.phone || c.match?.phone || "")}</td>
                <td>${c.match ? (c.match.type === "guest" ? '<span class="tag">אורח</span>' : '<span class="tag gold">קבוע</span>') : `
                  <select data-type="${i}">
                    <option value="regular" ${c.type === "regular" ? "selected" : ""}>קבוע (נספר בסטטיסטיקה)</option>
                    <option value="guest" ${c.type === "guest" ? "selected" : ""}>אורח</option>
                  </select>`}</td>
                <td><button class="btn sm ghost" data-del="${i}">✕</button></td>
              </tr>`).join("")}
            </tbody></table></div>` : ""}
          <div class="row section" style="justify-content:flex-start">
            <button class="btn primary" data-ok ${list.length ? "" : "disabled"}>אישור${list.length ? ` (${list.length})` : ""}</button>
            <button class="btn ghost" data-x>ביטול</button>
          </div>
        </div>`;

      $$("[data-x]", wrap).forEach((b) => b.addEventListener("click", () => close([])));
      $("[data-pick]", wrap)?.addEventListener("click", async () => {
        try {
          const res = await navigator.contacts.select(["name", "tel"], { multiple: true });
          push(res.map((r) => ({ name: (r.name || [])[0] || "", phone: normPhone((r.tel || [])[0]) })));
        } catch (e) { if (e.name !== "AbortError") toast("לא ניתן לפתוח את אנשי הקשר", true); }
      });
      $("[data-vcf]", wrap).addEventListener("change", async (e) => {
        const found = [];
        for (const f of e.target.files) found.push(...parseVcf(await f.text()));
        if (!found.length) toast("לא נמצא איש קשר בקובץ", true);
        push(found);
      });
      $("[data-book]", wrap).addEventListener("change", async (e) => {
        try {
          const n = saveBook(parseVcf(await e.target.files[0].text()));
          toast(n ? `נטענו ${n} אנשי קשר` : "לא נמצאו אנשי קשר בקובץ", !n);
        } catch { toast("לא ניתן לטעון את הקובץ", true); }
        draw();
      });
      $("[data-bookdel]", wrap)?.addEventListener("click", () => { localStorage.removeItem(BOOK_KEY); draw(); });
      $("[data-mname]", wrap).addEventListener("input", (e) => {
        const found = suggest(e.target.value), box = $("[data-suggest]", wrap);
        box.innerHTML = found.map((c, i) => `<button type="button" class="pill" data-s="${i}">+ ${esc(c.name)}${
          c.type ? ` <span class="tag">${c.type === "guest" ? "אורח" : "קבוע"}</span>` : c.phone ? ` <span class="num">${esc(c.phone)}</span>` : ""}</button>`).join("");
        $$("[data-s]", box).forEach((b) => b.addEventListener("click", () => {
          const { name, phone } = found[+b.dataset.s];
          push([{ name, phone }]);
          $("[data-mname]", wrap).focus();
        }));
      });
      const manual = () => {
        const name = $("[data-mname]", wrap).value.trim();
        const rawPhone = $("[data-mphone]", wrap).value.trim();
        if (/BEGIN:VCARD/i.test(rawPhone + name)) return push(parseVcf(rawPhone + "\n" + name));
        if (!name) return toast("הקלד שם", true);
        push([{ name, phone: normPhone(rawPhone) }]);
      };
      $("[data-manual]", wrap).addEventListener("click", manual);
      $("[data-mphone]", wrap).addEventListener("keydown", (e) => e.key === "Enter" && manual());
      $("[data-mname]", wrap).addEventListener("keydown", (e) => e.key === "Enter" && manual());
      $$("[data-name]", wrap).forEach((inp) => inp.addEventListener("change", () => (list[+inp.dataset.name].name = inp.value.trim())));
      $$("[data-type]", wrap).forEach((s) => s.addEventListener("change", () => (list[+s.dataset.type].type = s.value)));
      $$("[data-del]", wrap).forEach((b) => b.addEventListener("click", () => { list.splice(+b.dataset.del, 1); draw(); }));
      $("[data-ok]", wrap).addEventListener("click", async () => {
        const ids = [];
        for (const c of list) {
          if (c.match) {
            // saves are applied locally at once; the push to GitHub runs in the background
            if (c.phone && !c.match.phone) store.savePlayer({ ...c.match, phone: c.phone }).catch(() => {});
            ids.push(c.match.id);
            continue;
          }
          const p = { id: "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: c.name || c.phone, phone: c.phone || "", type: c.type, active: true };
          store.savePlayer(p).catch(() => {});
          ids.push(p.id);
        }
        close(ids);
      });
    };
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close([]); });
    draw();
  });
}

/** wa.me link: to a specific number, or to "choose chat" when no phone. */
export function whatsappLink(text, phone = "") {
  const num = normPhone(phone).replace("+", "");
  return `https://wa.me/${num}?text=${encodeURIComponent(text)}`;
}
