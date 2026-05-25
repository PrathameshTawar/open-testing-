import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export async function createTempRoot(prefix) {
  return fsp.mkdtemp(path.join(os.tmpdir(), prefix));
}

export async function writeFile(filePath, contents) {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  await fsp.writeFile(filePath, contents, 'utf8');
}

export function makeConfig(overrides = {}) {
  return {
    allowedRoots: overrides.allowedRoots ?? [],
    blockedFileNames: ['.env', '.pem', '.key', 'credentials.json', 'token.json', 'id_rsa'],
    blockedExts: ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.pdf', '.zip', '.7z', '.rar', '.exe', '.dll', '.so', '.dylib', '.bin'],
    ignoreDirs: ['node_modules', '.git', 'dist', 'build'],
    maxFileBytes: overrides.maxFileBytes ?? 1024 * 1024,
    maxSearchResults: overrides.maxSearchResults ?? 50,
    maxOutputChars: overrides.maxOutputChars ?? 32_000
  };
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
