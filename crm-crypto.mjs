/* SHARMA360 book encryption.
   The key is PBKDF2-HMAC-SHA256 over UTF-8(label + NUL + passcode)
   and a random salt. AES-GCM then seals the JSON. Sign-in is
   passcode-only: the label is the fixed PASSCODE_USER constant and
   the passcode is used exactly as typed (case sensitive). A wrong
   passcode fails the authenticity check and yields no plaintext.
   The passcode is never written into the envelope. */
const AAD_LABEL = "sharma360-crm-v1";
/* Passcode-only sign-in (Sanjay, 2026-11-22): the app collects ONE
   passcode, case sensitive, and derives the key with this fixed
   internal label in the username slot. The label is not a secret and
   is never shown in the UI. */
export const PASSCODE_USER = "sharma-crm";
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const AAD = textEncoder.encode(AAD_LABEL);

/* 1,800,000 PBKDF2-SHA256 rounds is about 1.9 seconds on a current phone.
   A 2026 browser study put the mobile median at ~142,000 rounds in 150ms
   (iPhone 15, Pixel 8, iPhone SE). 1,800,000 / that rate is ~1.9s. */
export const KDF_ITERS = 1800000;
export const KDF_NAME = "PBKDF2-SHA-256";
export const MIN_ITERS = 100000;
export const MAX_ITERS = 2000000;

export function bytesToB64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s);
}

export function b64ToBytes(b64) {
  const s = atob(String(b64 || ""));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function normalizeUsername(username) {
  return String(username == null ? "" : username).trim();
}

export async function deriveKey(username, password, saltBytes, iterations, extractable) {
  const iters = Number(iterations);
  if (!Number.isFinite(iters) || iters < MIN_ITERS || iters > MAX_ITERS || Math.floor(iters) !== iters) {
    throw new Error("bad-kdf");
  }
  const user = normalizeUsername(username);
  if (!user || password == null || String(password).length === 0) throw new Error("auth");
  const ikm = textEncoder.encode(user + "\0" + String(password));
  const base = await crypto.subtle.importKey("raw", ikm, "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: saltBytes, iterations: iters, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    !!extractable,
    ["encrypt", "decrypt"]
  );
}

export async function encryptJson(username, password, value, opts) {
  const iterations = (opts && opts.iterations) || KDF_ITERS;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(username, password, salt, iterations, false);
  const pt = textEncoder.encode(JSON.stringify(value));
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv, additionalData: AAD }, key, pt
  ));
  return {
    v: 1,
    kdf: KDF_NAME,
    iter: iterations,
    salt: bytesToB64(salt),
    iv: bytesToB64(iv),
    ct: bytesToB64(ct)
  };
}

export async function decryptEnvelope(username, password, envelope) {
  if (!envelope || envelope.v !== 1 || envelope.kdf !== KDF_NAME) throw new Error("auth");
  const salt = b64ToBytes(envelope.salt);
  const iv = b64ToBytes(envelope.iv);
  const ct = b64ToBytes(envelope.ct);
  if (salt.length < 16 || iv.length !== 12 || ct.length < 16) throw new Error("auth");
  const key = await deriveKey(username, password, salt, envelope.iter, true);
  let pt;
  try {
    pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv, additionalData: AAD }, key, ct
    );
  } catch (e) {
    throw new Error("auth");
  }
  let data;
  try { data = JSON.parse(textDecoder.decode(pt)); }
  catch (e) { throw new Error("auth"); }
  return { data: data, key: key };
}

export async function encryptWithKey(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const pt = textEncoder.encode(JSON.stringify(value));
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv, additionalData: AAD }, key, pt
  ));
  return { v: 1, iv: bytesToB64(iv), ct: bytesToB64(ct) };
}

/* A device backup from encryptWithKey has no salt of its own. The salt
   is the one from the books file that was current when the backup was
   written. iterations defaults to the app's KDF count. */
export async function decryptBackupWithSalt(passcode, saltB64, blob, iterations) {
  const salt = b64ToBytes(saltB64);
  const iters = Number(iterations) || (blob && blob.iter) || KDF_ITERS;
  const key = await deriveKey(PASSCODE_USER, passcode, salt, iters, true);
  return decryptWithKey(key, blob);
}

export async function decryptWithKey(key, blob) {
  if (!blob || !blob.iv || !blob.ct) throw new Error("auth");
  const iv = b64ToBytes(blob.iv);
  const ct = b64ToBytes(blob.ct);
  let pt;
  try {
    pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv, additionalData: AAD }, key, ct
    );
  } catch (e) {
    throw new Error("auth");
  }
  try { return JSON.parse(textDecoder.decode(pt)); }
  catch (e) { throw new Error("auth"); }
}

/* Remember-this-device stores a random device key plus the book key
   wrapped by it. The password is not stored. Whoever can read both
   pieces from this browser can unwrap the book key. */
export async function wrapKeyForDevice(dataKey) {
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", dataKey));
  const deviceRaw = crypto.getRandomValues(new Uint8Array(32));
  const deviceKey = await crypto.subtle.importKey("raw", deviceRaw, { name: "AES-GCM" }, false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, deviceKey, raw));
  raw.fill(0);
  return {
    v: 1,
    deviceKeyB64: bytesToB64(deviceRaw),
    iv: bytesToB64(iv),
    wrapped: bytesToB64(wrapped)
  };
}

export async function unwrapDeviceKey(wrap) {
  if (!wrap || wrap.v !== 1 || !wrap.deviceKeyB64 || !wrap.iv || !wrap.wrapped) throw new Error("auth");
  const deviceRaw = b64ToBytes(wrap.deviceKeyB64);
  const iv = b64ToBytes(wrap.iv);
  const wrapped = b64ToBytes(wrap.wrapped);
  const deviceKey = await crypto.subtle.importKey("raw", deviceRaw, { name: "AES-GCM" }, false, ["decrypt"]);
  let raw;
  try {
    raw = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv }, deviceKey, wrapped));
  } catch (e) {
    throw new Error("auth");
  }
  const key = await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, true, ["encrypt", "decrypt"]);
  raw.fill(0);
  return key;
}

const api = {
  PASSCODE_USER: PASSCODE_USER,
  KDF_ITERS: KDF_ITERS,
  deriveKey: deriveKey,
  encryptJson: encryptJson,
  decryptEnvelope: decryptEnvelope,
  encryptWithKey: encryptWithKey,
  decryptWithKey: decryptWithKey,
  decryptBackupWithSalt: decryptBackupWithSalt,
  wrapKeyForDevice: wrapKeyForDevice,
  unwrapDeviceKey: unwrapDeviceKey,
  normalizeUsername: normalizeUsername
};
globalThis.CRMCrypto = api;
