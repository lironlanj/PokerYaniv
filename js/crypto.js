// © 2026 לירון לנגר. כל הזכויות שמורות.
// Encryption of the database. v1 files: AES-GCM with a key derived from the group password.
// v2 files (personal logins) are described further down.
const te = new TextEncoder();
const td = new TextDecoder();

export const b64 = (bytes) => {
  let s = "";
  const a = new Uint8Array(bytes);
  for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000));
  return btoa(s);
};
export const unb64 = (str) => Uint8Array.from(atob(str.replace(/\s/g, "")), (c) => c.charCodeAt(0));
export const utf8ToB64 = (str) => b64(te.encode(str));
export const b64ToUtf8 = (str) => td.decode(unb64(str));

export async function deriveKey(password, salt, iter) {
  const base = await crypto.subtle.importKey("raw", te.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
}

export async function encrypt(obj, { key, salt, iter }) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, te.encode(JSON.stringify(obj)));
  return JSON.stringify({ v: 1, kdf: "PBKDF2-SHA256", iter, salt: b64(salt), iv: b64(iv), ct: b64(ct) });
}

/** Decrypts a file; throws "bad-password" when the password is wrong. */
export async function decrypt(text, password, cached) {
  const f = JSON.parse(text);
  const salt = unb64(f.salt);
  let keyInfo = cached;
  if (!keyInfo || b64(keyInfo.salt) !== f.salt) {
    keyInfo = { key: await deriveKey(password, salt, f.iter), salt, iter: f.iter };
  }
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(f.iv) }, keyInfo.key, unb64(f.ct));
    return { data: JSON.parse(td.decode(pt)), keyInfo };
  } catch {
    throw new Error("bad-password");
  }
}

/* ------------------------------------------------------------ v2: personal access
   The data is encrypted with a random data key. Every login (a personal code, or the
   shared group password) has a "slot" holding its own key pair:
     priv – the private key, encrypted with a key derived from the code / password
     dek  – the data key, sealed to the slot's public key
     adk  – managers only: the key of the "private" box (phone numbers), sealed the same way
     tok  – managers only: the GitHub key they save with, so it is never shown or typed
   Replacing the data key therefore needs only the public keys, so one login can be
   cancelled without knowing or changing anybody else's code. */
const ITER2 = 600000;
const EC = { name: "ECDH", namedCurve: "P-256" };
export const GROUP_SLOT = "GROUP";
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L

const seal = async (key, bytes) => {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv: b64(iv), ct: b64(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes)) };
};
const open = async (key, box) =>
  new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(box.iv) }, key, unb64(box.ct)));
const importDek = (dek) => crypto.subtle.importKey("raw", dek, "AES-GCM", false, ["encrypt", "decrypt"]);

export const newDataKey = () => crypto.getRandomValues(new Uint8Array(32));

/** 16 random characters: 4 identify the slot, 12 (~59 bits) are the secret. */
export function newCode() {
  let out = "";
  while (out.length < 16) {
    for (const b of crypto.getRandomValues(new Uint8Array(32))) {
      if (b < 248 && out.length < 16) out += ALPHABET[b % 31]; // 248 = 8*31, keeps it unbiased
    }
  }
  return out;
}
export const formatCode = (code) => code.match(/.{4}/g).join("-");
/** "abcd-efgh-…" as typed → canonical code, or null when it is not a personal code. */
export function parseCode(text) {
  const c = String(text || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return c.length === 16 && [...c].every((ch) => ALPHABET.includes(ch)) ? c : null;
}

async function agree(priv, pub, salt) {
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, priv, 256);
  const base = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: te.encode("poker-yaniv data key") },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
const importPub = ({ x, y }) => crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x, y }, EC, false, []);

export async function sealTo(pub, bytes) {
  const eph = await crypto.subtle.generateKey(EC, true, ["deriveBits"]);
  const { x, y } = await crypto.subtle.exportKey("jwk", eph.publicKey);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await agree(eph.privateKey, await importPub(pub), salt);
  return { epk: { x, y }, salt: b64(salt), ...(await seal(key, bytes)) };
}
export const openSealed = async (session, box) =>
  open(await agree(session.priv, await importPub(box.epk), unb64(box.salt)), box);
export const textBytes = (s) => te.encode(s);
export const bytesText = (b) => td.decode(b);

/** Creates a login. Returns the public slot and the session that can open it. */
export async function makeSlot(id, secret, dek) {
  const pair = await crypto.subtle.generateKey(EC, true, ["deriveBits"]);
  const { x, y, d } = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const priv = await seal(await deriveKey(secret, salt, ITER2), te.encode(d));
  const pub = { x, y };
  return {
    slot: { id, iter: ITER2, salt: b64(salt), pub, priv, dek: await sealTo(pub, dek) },
    session: { id, priv: pair.privateKey },
  };
}

/** Same logins, new keys. */
export const reseal = (slots, dek, adk) =>
  Promise.all(slots.map(async (s) => ({ ...s, dek: await sealTo(s.pub, dek), ...(s.adk && adk ? { adk: await sealTo(s.pub, adk) } : {}) })));

/** Personal code or group password → session. Throws "bad-password". */
export async function openSlot(slots, secret) {
  const code = parseCode(secret);
  const personal = code && slots.find((s) => s.id === code.slice(0, 4));
  const slot = personal || slots.find((s) => s.id === GROUP_SLOT);
  if (!slot) throw new Error("bad-password");
  const kek = await deriveKey(personal ? code.slice(4) : secret, unb64(slot.salt), slot.iter);
  let d;
  try { d = td.decode(await open(kek, slot.priv)); } catch { throw new Error("bad-password"); }
  const jwk = { kty: "EC", crv: "P-256", ...slot.pub, d };
  return { id: slot.id, priv: await crypto.subtle.importKey("jwk", jwk, EC, false, ["deriveBits"]) };
}

/** Something only managers may read. */
export const sealBox = async (adk, obj) => seal(await importDek(adk), te.encode(JSON.stringify(obj)));
export const openBox = async (adk, box) => JSON.parse(td.decode(await open(await importDek(adk), box)));

export async function encryptV2(obj, slots, dek, box) {
  return JSON.stringify({ v: 2, slots, box, ...(await seal(await importDek(dek), te.encode(JSON.stringify(obj)))) });
}

/** Throws "revoked" when this login was cancelled or its code / password replaced. */
export async function decryptV2(file, session) {
  const slot = file.slots.find((s) => s.id === session.id);
  if (!slot) throw new Error("revoked");
  let dek;
  try {
    dek = await openSealed(session, slot.dek);
  } catch { throw new Error("revoked"); }
  return { data: JSON.parse(td.decode(await open(await importDek(dek), file))), dek, slot };
}

/** The sha git gives a file with this content (what the GitHub API reports). */
export async function gitSha(text) {
  const body = te.encode(text), head = te.encode(`blob ${body.length}\0`);
  const all = new Uint8Array(head.length + body.length);
  all.set(head); all.set(body, head.length);
  return [...new Uint8Array(await crypto.subtle.digest("SHA-1", all))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
