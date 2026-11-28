import { Capacitor } from '@capacitor/core';
import { SecureStoragePlugin } from 'capacitor-secure-storage-plugin';
import type { ProviderConfig } from '../types';

/**
 * 9Router Key Vault — Two-Layer Protection
 *
 * Layer 1 (Device Seed):
 * - Native (Android/iOS via Capacitor): stores the 32-byte random AES-GCM seed inside
 *   `capacitor-secure-storage-plugin` (Android Keystore-backed EncryptedSharedPreferences),
 *   NOT in `localStorage`.
 * - Web / PWA fallback: browsers do not expose a hardware-backed Keystore without user
 *   interaction, so device-seed convenience mode stores the random seed in `localStorage`.
 *   For stronger protection on web (or shared devices), users can enable Layer 2 below.
 *
 * Layer 2 (Optional Master Password):
 * - Derives a 256-bit AES-GCM key via PBKDF2-HMAC-SHA-256 with 310,000 iterations and a
 *   fresh random 16-byte salt per ciphertext (stored alongside the ciphertext, never the
 *   password itself).
 * - Enabling a master password wipes any stored device seed from both native SecureStorage
 *   and `localStorage`, and requires unlocking on cold start.
 */

const LEGACY_DEVICE_SEED_KEY = '9router_vault_device_seed_v1';
const NATIVE_SECURE_SEED_KEY = '9router_vault_device_seed_v2';
const VAULT_META_KEY = '9router_vault_meta_v2';

export const PBKDF2_ITERATIONS = 310_000;
const PBKDF2_SALT_BYTES = 16;
const AES_GCM_IV_BYTES = 12;
const VERIFIER_PLAINTEXT = '9router-vault-verifier-v2';

export type VaultMode = 'device-seed' | 'master-password';

export interface VaultMetadata {
  version: 2;
  mode: VaultMode;
  verifier?: string;
  nativeSeedMigrated?: boolean;
  migrationWarnings?: string[];
}

export class VaultLockedError extends Error {
  constructor(message = 'Vault is locked. Unlock with your master password first.') {
    super(message);
    this.name = 'VaultLockedError';
  }
}

export class VaultDecryptError extends Error {
  constructor(message = 'Failed to decrypt stored key.') {
    super(message);
    this.name = 'VaultDecryptError';
  }
}

/** In-memory unlocked master password for the active session only (cleared on cold start). */
let unlockedMasterPassword: string | null = null;

export interface VaultSeedStoreAdapter {
  isNative(): boolean;
  getNativeSeed(key: string): Promise<string | null>;
  setNativeSeed(key: string, value: string): Promise<void>;
  removeNativeSeed(key: string): Promise<void>;
}

const defaultSeedStoreAdapter: VaultSeedStoreAdapter = {
  isNative: () => Capacitor.isNativePlatform(),
  getNativeSeed: async (key: string) => {
    const { value } = await SecureStoragePlugin.get({ key });
    return value ?? null;
  },
  setNativeSeed: async (key: string, value: string) => {
    await SecureStoragePlugin.set({ key, value });
  },
  removeNativeSeed: async (key: string) => {
    await SecureStoragePlugin.remove({ key });
  },
};

let seedStoreAdapter: VaultSeedStoreAdapter = defaultSeedStoreAdapter;

/** Test-only hook to stub Capacitor platform detection and SecureStoragePlugin in Node tests. */
export function setVaultSeedStoreForTests(adapter: VaultSeedStoreAdapter | null): void {
  seedStoreAdapter = adapter ?? defaultSeedStoreAdapter;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function readVaultMetadata(): VaultMetadata {
  try {
    const raw = localStorage.getItem(VAULT_META_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<VaultMetadata>;
      if (parsed.mode === 'master-password' || parsed.mode === 'device-seed') {
        return {
          version: 2,
          mode: parsed.mode,
          verifier: parsed.verifier,
          nativeSeedMigrated: parsed.nativeSeedMigrated,
          migrationWarnings: Array.isArray(parsed.migrationWarnings)
            ? parsed.migrationWarnings
            : [],
        };
      }
    }
  } catch {
    // Fall through to default metadata
  }
  return { version: 2, mode: 'device-seed', migrationWarnings: [] };
}

function writeVaultMetadata(meta: VaultMetadata): void {
  localStorage.setItem(VAULT_META_KEY, JSON.stringify(meta));
}

function recordMigrationWarnings(warnings: string[]): void {
  const meta = readVaultMetadata();
  writeVaultMetadata({
    ...meta,
    migrationWarnings: warnings,
  });
}

export function getVaultMode(): VaultMode {
  return readVaultMetadata().mode;
}

export function isVaultLocked(): boolean {
  return getVaultMode() === 'master-password' && unlockedMasterPassword === null;
}

export function lockVault(): void {
  unlockedMasterPassword = null;
}

export function getVaultStorageBackendLabel():
  | 'master-password'
  | 'android-keystore'
  | 'web-local-storage' {
  if (getVaultMode() === 'master-password') return 'master-password';
  return seedStoreAdapter.isNative() ? 'android-keystore' : 'web-local-storage';
}

export function getVaultMigrationWarnings(): string[] {
  return readVaultMetadata().migrationWarnings ?? [];
}

export function clearVaultMigrationWarnings(): void {
  recordMigrationWarnings([]);
}

function assertWebCryptoAvailable(): void {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('WebCrypto API (crypto.subtle) is unavailable in this environment.');
  }
}

async function importRawAesKey(seedBytes: Uint8Array): Promise<CryptoKey> {
  assertWebCryptoAvailable();
  return crypto.subtle.importKey(
    'raw',
    seedBytes.buffer.slice(seedBytes.byteOffset, seedBytes.byteOffset + seedBytes.byteLength) as ArrayBuffer,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt']
  );
}

async function derivePbkdf2AesKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  assertWebCryptoAvailable();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt.buffer.slice(salt.byteOffset, salt.byteOffset + salt.byteLength) as ArrayBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptAesGcmWithKey(plaintext: string, key: CryptoKey): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(AES_GCM_IV_BYTES));
  const encoded = new TextEncoder().encode(plaintext);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  const combined = new Uint8Array(iv.length + cipher.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(cipher), iv.length);
  return toBase64(combined);
}

async function decryptAesGcmWithKey(combinedB64: string, key: CryptoKey): Promise<string> {
  const bytes = fromBase64(combinedB64);
  if (bytes.length <= AES_GCM_IV_BYTES) {
    throw new VaultDecryptError('Encrypted payload is truncated.');
  }
  const iv = bytes.slice(0, AES_GCM_IV_BYTES);
  const data = bytes.slice(AES_GCM_IV_BYTES);
  const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
  return new TextDecoder().decode(decrypted);
}

async function encryptWithPassword(plaintext: string, password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(PBKDF2_SALT_BYTES));
  const key = await derivePbkdf2AesKey(password, salt);
  const combinedB64 = await encryptAesGcmWithKey(plaintext, key);
  return `pbkdf2:${toBase64(salt)}:${combinedB64}`;
}

async function decryptWithPassword(payload: string, password: string): Promise<string> {
  if (!payload.startsWith('pbkdf2:')) {
    throw new VaultDecryptError('Unsupported master-password payload format.');
  }
  const rest = payload.slice('pbkdf2:'.length);
  const sep = rest.indexOf(':');
  if (sep <= 0) {
    throw new VaultDecryptError('Malformed PBKDF2 payload.');
  }
  const saltB64 = rest.slice(0, sep);
  const combinedB64 = rest.slice(sep + 1);
  try {
    const salt = fromBase64(saltB64);
    if (salt.length !== PBKDF2_SALT_BYTES) {
      throw new VaultDecryptError('Invalid PBKDF2 salt length.');
    }
    const key = await derivePbkdf2AesKey(password, salt);
    return await decryptAesGcmWithKey(combinedB64, key);
  } catch (err) {
    if (err instanceof VaultDecryptError) throw err;
    throw new VaultDecryptError('Incorrect master password or corrupted vault entry.');
  }
}

async function readNativeSeed(): Promise<Uint8Array | null> {
  if (!seedStoreAdapter.isNative()) return null;
  try {
    const value = await seedStoreAdapter.getNativeSeed(NATIVE_SECURE_SEED_KEY);
    if (!value) return null;
    const bytes = fromBase64(value);
    return bytes.length === 32 ? bytes : null;
  } catch {
    return null;
  }
}

async function writeNativeSeed(bytes: Uint8Array): Promise<void> {
  const encoded = toBase64(bytes);
  await seedStoreAdapter.setNativeSeed(NATIVE_SECURE_SEED_KEY, encoded);
  // Verify readback to guarantee Android Keystore persisted the seed safely
  const readback = await seedStoreAdapter.getNativeSeed(NATIVE_SECURE_SEED_KEY);
  if (readback !== encoded) {
    throw new Error('SecureStorage seed verification failed.');
  }
}

function readLegacyWebSeed(): Uint8Array | null {
  const raw = localStorage.getItem(LEGACY_DEVICE_SEED_KEY);
  if (!raw) return null;
  try {
    const bytes = fromBase64(raw);
    return bytes.length === 32 ? bytes : null;
  } catch {
    return null;
  }
}

function getOrCreateWebSeed(): Uint8Array {
  // Honest note: browsers have no non-interactive hardware Keystore, so on web
  // device-seed convenience mode stores the random AES-GCM seed in localStorage.
  const existing = readLegacyWebSeed();
  if (existing) return existing;
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  localStorage.setItem(LEGACY_DEVICE_SEED_KEY, toBase64(bytes));
  return bytes;
}

async function getOrCreateActiveDeviceSeed(): Promise<Uint8Array> {
  if (seedStoreAdapter.isNative()) {
    const existing = await readNativeSeed();
    if (existing) return existing;
    const fresh = new Uint8Array(32);
    crypto.getRandomValues(fresh);
    await writeNativeSeed(fresh);
    return fresh;
  }
  return getOrCreateWebSeed();
}

async function wipeDeviceSeeds(): Promise<void> {
  localStorage.removeItem(LEGACY_DEVICE_SEED_KEY);
  if (seedStoreAdapter.isNative()) {
    try {
      await seedStoreAdapter.removeNativeSeed(NATIVE_SECURE_SEED_KEY);
    } catch {
      // Seed may not exist; safe to ignore
    }
  }
}

/**
 * Unlocks master-password mode on cold start.
 * Returns `true` if password matches the stored verifier, `false` if wrong.
 * Never crashes and never wipes or resets stored keys on a wrong password.
 */
export async function unlockVaultWithPassword(password: string): Promise<boolean> {
  const meta = readVaultMetadata();
  if (meta.mode !== 'master-password') return true;
  if (!password) return false;
  if (!meta.verifier) {
    throw new VaultDecryptError('Vault verifier metadata is missing.');
  }
  try {
    const verified = await decryptWithPassword(meta.verifier, password);
    if (verified === VERIFIER_PLAINTEXT) {
      unlockedMasterPassword = password;
      return true;
    }
    return false;
  } catch {
    unlockedMasterPassword = null;
    return false;
  }
}

export async function encryptSecret(plaintext: string): Promise<string> {
  if (!plaintext) return '';
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return `plain:${btoa(unescape(encodeURIComponent(plaintext)))}`;
  }

  const mode = getVaultMode();
  if (mode === 'master-password') {
    if (!unlockedMasterPassword) {
      throw new VaultLockedError();
    }
    return encryptWithPassword(plaintext, unlockedMasterPassword);
  }

  const seed = await getOrCreateActiveDeviceSeed();
  const key = await importRawAesKey(seed);
  const combinedB64 = await encryptAesGcmWithKey(plaintext, key);
  return `aes2:${combinedB64}`;
}

export async function decryptSecret(payload: string): Promise<string> {
  if (!payload) return '';
  if (payload.startsWith('plain:')) {
    return decodeURIComponent(escape(atob(payload.slice(6))));
  }

  assertWebCryptoAvailable();

  if (payload.startsWith('pbkdf2:')) {
    if (!unlockedMasterPassword) {
      throw new VaultLockedError();
    }
    return decryptWithPassword(payload, unlockedMasterPassword);
  }

  if (isVaultLocked()) {
    throw new VaultLockedError();
  }

  if (payload.startsWith('aes2:')) {
    const combinedB64 = payload.slice(5);
    const activeSeed = await getOrCreateActiveDeviceSeed();
    try {
      const key = await importRawAesKey(activeSeed);
      return await decryptAesGcmWithKey(combinedB64, key);
    } catch {
      // Fallback to legacy seed if a partial migration left legacy seed intact
      const legacy = readLegacyWebSeed();
      if (legacy) {
        const legacyKey = await importRawAesKey(legacy);
        return await decryptAesGcmWithKey(combinedB64, legacyKey);
      }
      throw new VaultDecryptError('Unable to decrypt key with active vault seed.');
    }
  }

  if (payload.startsWith('aes:')) {
    const combinedB64 = payload.slice(4);
    const legacy = readLegacyWebSeed();
    if (legacy) {
      try {
        const legacyKey = await importRawAesKey(legacy);
        return await decryptAesGcmWithKey(combinedB64, legacyKey);
      } catch {
        // Try active seed below
      }
    }
    const activeSeed = await getOrCreateActiveDeviceSeed();
    try {
      const key = await importRawAesKey(activeSeed);
      return await decryptAesGcmWithKey(combinedB64, key);
    } catch {
      throw new VaultDecryptError('Unable to decrypt legacy AES key.');
    }
  }

  throw new VaultDecryptError('Unrecognized vault ciphertext format.');
}

/**
 * Transparently migrates legacy localStorage-seed keys to Android Keystore-backed
 * SecureStorage on native launch.
 * If ANY key fails to decrypt or re-encrypt, leaves old data and legacy seed completely
 * untouched and surfaces a visible warning in Settings.
 */
export async function migrateVaultOnStartup(
  providers: ProviderConfig[],
  persistProviders: (next: ProviderConfig[]) => void
): Promise<{ migrated: boolean; warnings: string[] }> {
  const meta = readVaultMetadata();
  if (meta.mode === 'master-password') {
    return { migrated: false, warnings: meta.migrationWarnings ?? [] };
  }
  if (!seedStoreAdapter.isNative()) {
    return { migrated: false, warnings: meta.migrationWarnings ?? [] };
  }

  const legacySeed = readLegacyWebSeed();
  const hasLegacyCiphertext = providers.some((p) =>
    p.keys.some((k) => k.encryptedKey.startsWith('aes:') || k.encryptedKey.startsWith('plain:'))
  );

  if (!legacySeed && !hasLegacyCiphertext) {
    // Ensure native Keystore seed is ready for fresh installs
    try {
      await getOrCreateActiveDeviceSeed();
      if (!meta.nativeSeedMigrated) {
        writeVaultMetadata({ ...meta, nativeSeedMigrated: true });
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? `Android Keystore initialization warning: ${err.message}`
          : 'Android Keystore initialization warning.';
      recordMigrationWarnings([msg]);
      return { migrated: false, warnings: [msg] };
    }
    return { migrated: false, warnings: meta.migrationWarnings ?? [] };
  }

  const warnings: string[] = [];
  let nativeSeed: Uint8Array;
  try {
    nativeSeed = await getOrCreateActiveDeviceSeed();
  } catch (err) {
    const msg =
      err instanceof Error
        ? `Could not initialize Android Keystore seed; legacy keys left untouched (${err.message}).`
        : 'Could not initialize Android Keystore seed; legacy keys left untouched.';
    recordMigrationWarnings([msg]);
    return { migrated: false, warnings: [msg] };
  }

  let nativeAesKey: CryptoKey;
  try {
    nativeAesKey = await importRawAesKey(nativeSeed);
  } catch (err) {
    const msg =
      err instanceof Error
        ? `Keystore AES key import failed; legacy keys left untouched (${err.message}).`
        : 'Keystore AES key import failed; legacy keys left untouched.';
    recordMigrationWarnings([msg]);
    return { migrated: false, warnings: [msg] };
  }

  const reEncryptedProviders: ProviderConfig[] = [];

  for (const prov of providers) {
    const nextKeys = [];
    for (const entry of prov.keys) {
      if (!entry.encryptedKey) {
        nextKeys.push(entry);
        continue;
      }
      try {
        const plaintext = await decryptSecret(entry.encryptedKey);
        if (!plaintext) {
          throw new Error('Decrypted key was empty.');
        }
        const nextCombined = await encryptAesGcmWithKey(plaintext, nativeAesKey);
        nextKeys.push({
          ...entry,
          encryptedKey: `aes2:${nextCombined}`,
        });
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Unknown error';
        warnings.push(
          `Skipped Keystore migration for ${prov.name} (${entry.label}): ${reason}. Original encrypted data was kept untouched.`
        );
      }
    }
    reEncryptedProviders.push({ ...prov, keys: nextKeys });
  }

  if (warnings.length > 0) {
    // Do NOT overwrite providers or delete legacy seed if ANY key failed
    recordMigrationWarnings(warnings);
    return { migrated: false, warnings };
  }

  // All keys re-encrypted cleanly under Android Keystore seed: persist first, then delete legacy seed
  persistProviders(reEncryptedProviders);
  localStorage.removeItem(LEGACY_DEVICE_SEED_KEY);
  writeVaultMetadata({
    version: 2,
    mode: 'device-seed',
    nativeSeedMigrated: true,
    migrationWarnings: [],
  });

  return { migrated: true, warnings: [] };
}

/**
 * Enables optional Master Password mode (PBKDF2-HMAC-SHA-256, 310,000 iterations, random 16-byte salt).
 * Decrypts all existing keys first, re-encrypts every key under the new password,
 * persists providers, and wipes stored device seeds. If any key fails, leaves everything untouched.
 */
export async function enableMasterPassword(
  newPassword: string,
  providers: ProviderConfig[],
  persistProviders: (next: ProviderConfig[]) => void
): Promise<{ ok: boolean; error?: string }> {
  if (newPassword.length < 6) {
    return { ok: false, error: 'Master password must be at least 6 characters.' };
  }
  if (isVaultLocked()) {
    return { ok: false, error: 'Unlock the vault before changing protection mode.' };
  }

  const warnings: string[] = [];
  const nextProviders: ProviderConfig[] = [];

  for (const prov of providers) {
    const nextKeys = [];
    for (const entry of prov.keys) {
      if (!entry.encryptedKey) {
        nextKeys.push(entry);
        continue;
      }
      try {
        const plaintext = await decryptSecret(entry.encryptedKey);
        const reEncrypted = await encryptWithPassword(plaintext, newPassword);
        nextKeys.push({ ...entry, encryptedKey: reEncrypted });
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Decryption failed';
        warnings.push(
          `Could not migrate key "${entry.label}" (${prov.name}) to master password: ${reason}. Old keys left untouched.`
        );
      }
    }
    nextProviders.push({ ...prov, keys: nextKeys });
  }

  if (warnings.length > 0) {
    recordMigrationWarnings(warnings);
    return { ok: false, error: warnings[0] };
  }

  const verifier = await encryptWithPassword(VERIFIER_PLAINTEXT, newPassword);

  // Persist re-encrypted providers BEFORE updating metadata & wiping device seeds
  persistProviders(nextProviders);
  unlockedMasterPassword = newPassword;
  writeVaultMetadata({
    version: 2,
    mode: 'master-password',
    verifier,
    nativeSeedMigrated: seedStoreAdapter.isNative(),
    migrationWarnings: [],
  });
  await wipeDeviceSeeds();

  return { ok: true };
}

/**
 * Changes the Master Password by verifying the current password, decrypting all keys,
 * re-encrypting every key + verifier with fresh 16-byte salts, and persisting atomically.
 */
export async function changeMasterPassword(
  currentPassword: string,
  newPassword: string,
  providers: ProviderConfig[],
  persistProviders: (next: ProviderConfig[]) => void
): Promise<{ ok: boolean; error?: string }> {
  if (newPassword.length < 6) {
    return { ok: false, error: 'New master password must be at least 6 characters.' };
  }
  const verified = await unlockVaultWithPassword(currentPassword);
  if (!verified) {
    return { ok: false, error: 'Current master password is incorrect.' };
  }

  const warnings: string[] = [];
  const nextProviders: ProviderConfig[] = [];

  for (const prov of providers) {
    const nextKeys = [];
    for (const entry of prov.keys) {
      if (!entry.encryptedKey) {
        nextKeys.push(entry);
        continue;
      }
      try {
        const plaintext = await decryptWithPassword(entry.encryptedKey, currentPassword);
        const reEncrypted = await encryptWithPassword(plaintext, newPassword);
        nextKeys.push({ ...entry, encryptedKey: reEncrypted });
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Decryption failed';
        warnings.push(
          `Could not re-encrypt key "${entry.label}" (${prov.name}): ${reason}. Password was not changed.`
        );
      }
    }
    nextProviders.push({ ...prov, keys: nextKeys });
  }

  if (warnings.length > 0) {
    recordMigrationWarnings(warnings);
    return { ok: false, error: warnings[0] };
  }

  const verifier = await encryptWithPassword(VERIFIER_PLAINTEXT, newPassword);
  persistProviders(nextProviders);
  unlockedMasterPassword = newPassword;
  writeVaultMetadata({
    version: 2,
    mode: 'master-password',
    verifier,
    nativeSeedMigrated: seedStoreAdapter.isNative(),
    migrationWarnings: [],
  });
  await wipeDeviceSeeds();

  return { ok: true };
}

/**
 * Disables Master Password mode after verifying the current password:
 * generates a fresh device seed (Android Keystore on native, localStorage on web),
 * re-encrypts all keys cleanly, and returns to device-seed convenience mode.
 */
export async function disableMasterPassword(
  currentPassword: string,
  providers: ProviderConfig[],
  persistProviders: (next: ProviderConfig[]) => void
): Promise<{ ok: boolean; error?: string }> {
  const verified = await unlockVaultWithPassword(currentPassword);
  if (!verified) {
    return { ok: false, error: 'Current master password is incorrect.' };
  }

  const decryptedMap = new Map<string, string>();
  const warnings: string[] = [];

  for (const prov of providers) {
    for (const entry of prov.keys) {
      if (!entry.encryptedKey) continue;
      try {
        const plaintext = await decryptWithPassword(entry.encryptedKey, currentPassword);
        decryptedMap.set(`${prov.id}:${entry.id}`, plaintext);
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Decryption failed';
        warnings.push(
          `Could not decrypt key "${entry.label}" (${prov.name}): ${reason}. Master password was kept enabled.`
        );
      }
    }
  }

  if (warnings.length > 0) {
    recordMigrationWarnings(warnings);
    return { ok: false, error: warnings[0] };
  }

  const freshSeed = await getOrCreateActiveDeviceSeed();
  const aesKey = await importRawAesKey(freshSeed);

  const nextProviders: ProviderConfig[] = [];
  for (const prov of providers) {
    const nextKeys = [];
    for (const entry of prov.keys) {
      if (!entry.encryptedKey) {
        nextKeys.push(entry);
        continue;
      }
      const plaintext = decryptedMap.get(`${prov.id}:${entry.id}`) ?? '';
      const combinedB64 = await encryptAesGcmWithKey(plaintext, aesKey);
      nextKeys.push({ ...entry, encryptedKey: `aes2:${combinedB64}` });
    }
    nextProviders.push({ ...prov, keys: nextKeys });
  }

  persistProviders(nextProviders);
  unlockedMasterPassword = null;
  writeVaultMetadata({
    version: 2,
    mode: 'device-seed',
    nativeSeedMigrated: seedStoreAdapter.isNative(),
    migrationWarnings: [],
  });

  return { ok: true };
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}
