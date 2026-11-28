import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  decryptSecret,
  enableMasterPassword,
  encryptSecret,
  isVaultLocked,
  lockVault,
  setVaultSeedStoreForTests,
  unlockVaultWithPassword,
  VaultDecryptError,
  VaultLockedError,
} from '../src/lib/cryptoVault';
import type { ProviderConfig } from '../src/types';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

let nativeSeedMap: Map<string, string>;

beforeEach(() => {
  Object.defineProperty(globalThis, 'localStorage', {
    value: createMemoryStorage(),
    configurable: true,
    writable: true,
  });
  nativeSeedMap = new Map<string, string>();
  setVaultSeedStoreForTests({
    isNative: () => true,
    getNativeSeed: async (key: string) => nativeSeedMap.get(key) ?? null,
    setNativeSeed: async (key: string, value: string) => {
      nativeSeedMap.set(key, value);
    },
    removeNativeSeed: async (key: string) => {
      nativeSeedMap.delete(key);
    },
  });
  lockVault();
});

afterEach(() => {
  lockVault();
  setVaultSeedStoreForTests(null);
});

test('cryptoVault: PBKDF2 master-password mode encrypts, locks, unlocks, and round-trips secrets', async () => {
  let persisted: ProviderConfig[] = [
    {
      id: 'groq',
      name: 'Groq',
      kind: 'openai-compat',
      baseUrl: 'https://api.groq.com/openai/v1',
      defaultModel: 'llama-3.3-70b-versatile',
      models: ['llama-3.3-70b-versatile'],
      keyStrategy: 'round-robin',
      roundRobinIndex: 0,
      enabled: true,
      keys: [
        {
          id: 'k1',
          label: 'Primary',
          encryptedKey: await encryptSecret('gsk_initial_secret_12345'),
          maskedPreview: 'gsk_••••2345',
          enabled: true,
          healthStatus: 'untested',
          usageCount: 0,
        },
      ],
    },
  ];

  // Device seed existed in stubbed SecureStorage before enabling master password
  assert.equal(nativeSeedMap.size, 1);

  const res = await enableMasterPassword('correct-horse-battery', persisted, (next) => {
    persisted = next;
  });
  assert.equal(res.ok, true);
  assert.ok(persisted[0].keys[0].encryptedKey.startsWith('pbkdf2:'));
  // Enabling master password must wipe stored device seeds
  assert.equal(nativeSeedMap.size, 0);
  assert.equal(localStorage.getItem('9router_vault_device_seed_v1'), null);

  // Encrypt a brand-new secret while unlocked in PBKDF2 mode
  const freshCipher = await encryptSecret('sk-live-new-secret-9876');
  assert.ok(freshCipher.startsWith('pbkdf2:'));

  // Simulate cold start (lock vault)
  lockVault();
  assert.equal(isVaultLocked(), true);

  // Unlock with correct password and verify both migrated & freshly encrypted keys round-trip
  const unlocked = await unlockVaultWithPassword('correct-horse-battery');
  assert.equal(unlocked, true);
  assert.equal(isVaultLocked(), false);
  assert.equal(await decryptSecret(persisted[0].keys[0].encryptedKey), 'gsk_initial_secret_12345');
  assert.equal(await decryptSecret(freshCipher), 'sk-live-new-secret-9876');
});

test('cryptoVault: wrong master password keeps vault locked and rejects with VaultLockedError / VaultDecryptError (never empty string)', async () => {
  let persisted: ProviderConfig[] = [];
  const enableRes = await enableMasterPassword('my-strong-passphrase', persisted, (next) => {
    persisted = next;
  });
  assert.equal(enableRes.ok, true);

  const cipher = await encryptSecret('sk-secret-value-xyz');
  lockVault();
  assert.equal(isVaultLocked(), true);

  // Wrong password must return false and leave vault locked without crashing
  const wrongUnlock = await unlockVaultWithPassword('totally-wrong-password');
  assert.equal(wrongUnlock, false);
  assert.equal(isVaultLocked(), true);

  // Decrypting while locked must throw VaultLockedError, NOT return ''
  await assert.rejects(
    () => decryptSecret(cipher),
    (err: unknown) => err instanceof VaultLockedError
  );

  // Unlock with right password, then attempt to decrypt a ciphertext created under a different password
  assert.equal(await unlockVaultWithPassword('my-strong-passphrase'), true);
  const parts = cipher.split(':');
  const tampered = `${parts[0]}:${parts[1]}:${btoa('0123456789abcdef_corrupted_ciphertext')}`;
  await assert.rejects(
    () => decryptSecret(tampered),
    (err: unknown) => err instanceof VaultDecryptError
  );
});

test('cryptoVault: legacy device-seed aes: payload still decrypts cleanly', async () => {
  // Construct a real legacy v1 aes:<base64(iv12 + cipher)> payload using localStorage seed
  const legacySeed = new Uint8Array(32);
  crypto.getRandomValues(legacySeed);
  localStorage.setItem(
    '9router_vault_device_seed_v1',
    btoa(String.fromCharCode(...legacySeed))
  );

  const key = await crypto.subtle.importKey(
    'raw',
    legacySeed,
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = 'AIzaSyLegacyGeminiKey1234567890';
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plaintext)
  );
  const combined = new Uint8Array(iv.length + encrypted.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(encrypted), iv.length);
  const legacyPayload = `aes:${btoa(String.fromCharCode(...combined))}`;

  const decrypted = await decryptSecret(legacyPayload);
  assert.equal(decrypted, plaintext);
});
