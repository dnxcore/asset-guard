// Key files are Node-only. They hold one Stellar secret (S…) and stay in keys/,
// which git ignores.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Keypair } from '@stellar/stellar-sdk';

export function loadKey(path) {
  return Keypair.fromSecret(readFileSync(path, 'utf8').trim());
}

/** Writes a new owner-only key file and refuses to overwrite one. */
export function createKey(path) {
  const key = Keypair.random();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${key.secret()}\n`, { flag: 'wx', mode: 0o600 });
  return key;
}

export function loadOrCreateKey(path) {
  try {
    return loadKey(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return createKey(path);
  }
}
