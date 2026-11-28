const DEVICE_SECRET_KEY = '9router_vault_device_seed_v1';

function getOrCreateDeviceSeed(): Uint8Array {
  let raw = localStorage.getItem(DEVICE_SECRET_KEY);
  if (!raw) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    raw = btoa(String.fromCharCode(...bytes));
    localStorage.setItem(DEVICE_SECRET_KEY, raw);
  }
  const binary = atob(raw);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function getAesKey(): Promise<CryptoKey> {
  const seed = getOrCreateDeviceSeed();
  return crypto.subtle.importKey(
    'raw',
    seed.buffer as ArrayBuffer,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptSecret(plaintext: string): Promise<string> {
  if (!plaintext) return '';
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return `plain:${btoa(unescape(encodeURIComponent(plaintext)))}`;
  }
  const key = await getAesKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  const combined = new Uint8Array(iv.length + cipher.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(cipher), iv.length);
  return `aes:${btoa(String.fromCharCode(...combined))}`;
}

export async function decryptSecret(payload: string): Promise<string> {
  if (!payload) return '';
  if (payload.startsWith('plain:')) {
    return decodeURIComponent(escape(atob(payload.slice(6))));
  }
  if (!payload.startsWith('aes:') || typeof crypto === 'undefined' || !crypto.subtle) {
    return '';
  }
  try {
    const binary = atob(payload.slice(4));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const iv = bytes.slice(0, 12);
    const data = bytes.slice(12);
    const key = await getAesKey();
    const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
    return new TextDecoder().decode(decrypted);
  } catch {
    return '';
  }
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}
