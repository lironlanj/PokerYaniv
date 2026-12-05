// AES-GCM encryption of the database with a key derived from the group password.
const ITER = 250000;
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

export async function deriveKey(password, salt, iter = ITER) {
  const base = await crypto.subtle.importKey("raw", te.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
}

/** Returns { key, salt } for a brand-new password. */
export async function newKey(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { key: await deriveKey(password, salt), salt, iter: ITER };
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
