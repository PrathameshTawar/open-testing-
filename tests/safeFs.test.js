import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, test } from '@jest/globals';
import { createTempRoot, makeConfig, writeFile } from './helpers.js';

let safeReadFile;
let isAllowedPath;

beforeAll(async () => {
  ({ safeReadFile, isAllowedPath } = await import('../dist/safeFs.js'));
});

describe('safeReadFile safety checks', () => {
  test('reading a normal file inside the allowed root works', async () => {
    const root = await createTempRoot('safe-read-');
    const filePath = path.join(root, 'nested', 'hello.txt');
    await writeFile(filePath, 'hello safe');

    const result = await safeReadFile(filePath, makeConfig({ allowedRoots: [root] }));

    expect(result).toEqual({ ok: true, content: 'hello safe' });
  });

  test('../ traversal that escapes the allowed root is rejected', async () => {
    const root = await createTempRoot('safe-traversal-');
    const outside = await createTempRoot('safe-outside-');
    const outsideFile = path.join(outside, 'secret.txt');
    await writeFile(outsideFile, 'top secret');

    const result = await safeReadFile(path.join(root, '..', path.basename(outsideFile)), makeConfig({ allowedRoots: [root] }));

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/outside allowed roots|Path is outside allowed roots/i);
  });

  test('absolute paths outside the allowed root are rejected', async () => {
    const root = await createTempRoot('safe-abs-');
    const result = await safeReadFile('/etc/passwd', makeConfig({ allowedRoots: [root] }));

    expect(result.ok).toBe(false);
  });

  test('prefix spoofing with allowed root sibling must be rejected', async () => {
    const parent = await createTempRoot('safe-prefix-');
    const allowed = path.join(parent, 'allowed');
    const evil = path.join(parent, 'allowed-evil');
    await fsp.mkdir(allowed, { recursive: true });
    await fsp.mkdir(evil, { recursive: true });
    const evilFile = path.join(evil, 'pwn.txt');
    await writeFile(evilFile, 'evil');

    const result = await safeReadFile(evilFile, makeConfig({ allowedRoots: [allowed] }));

    expect(result.ok).toBe(false);
  });

  test('symlink escape inside allowed root is rejected', async () => {
    const root = await createTempRoot('safe-symlink-');
    const outside = await createTempRoot('safe-outside-symlink-');
    const outsideFile = path.join(outside, 'secret.txt');
    await writeFile(outsideFile, 'nope');

    const linkPath = path.join(root, 'link');
    try {
      await fsp.symlink(outsideFile, linkPath);
    } catch (e) {
      if (e.code === 'EPERM') return; // Skip on Windows without admin rights
      throw e;
    }

    const result = await safeReadFile(linkPath, makeConfig({ allowedRoots: [root] }));

    expect(result.ok).toBe(false);
  });

  test('symlinked directory inside allowed root must not be walkable', async () => {
    const root = await createTempRoot('safe-symlink-dir-');
    const outside = await createTempRoot('safe-outside-dir-');
    const outsideFile = path.join(outside, 'secret.txt');
    await writeFile(outsideFile, 'nope');

    const dirLink = path.join(root, 'escaped-dir');
    try {
      await fsp.symlink(outside, dirLink, 'junction');
    } catch (e) {
      if (e.code === 'EPERM') return;
      throw e;
    }

    const result = await safeReadFile(path.join(dirLink, 'secret.txt'), makeConfig({ allowedRoots: [root] }));

    expect(result.ok).toBe(false);
  });

  test('a symlink chain with final target outside is rejected', async () => {
    const root = await createTempRoot('safe-symlink-chain-');
    const outside = await createTempRoot('safe-outside-chain-');
    const outsideFile = path.join(outside, 'secret.txt');
    await writeFile(outsideFile, 'hidden');

    const stage1 = path.join(root, 'first-link');
    const stage2 = path.join(root, 'second-link');
    try {
      await fsp.symlink(stage2, stage1);
      await fsp.symlink(outsideFile, stage2);
    } catch (e) {
      if (e.code === 'EPERM') return;
      throw e;
    }

    const result = await safeReadFile(stage1, makeConfig({ allowedRoots: [root] }));

    expect(result.ok).toBe(false);
  });

  test('chokepoint bypass via ./../ is rejected', async () => {
    const root = await createTempRoot('safe-chokepoint-');
    const outside = await createTempRoot('safe-outside-choke-');
    const outsideFile = path.join(outside, 'secret.txt');
    await writeFile(outsideFile, 'hidden');

    const bypass = path.join(root, 'allowed', '.', '..', '..', 'outside', 'secret.txt');
    const result = await safeReadFile(bypass, makeConfig({ allowedRoots: [root] }));

    expect(result.ok).toBe(false);
  });

  test('.env files are blocked at root and nested', async () => {
    const root = await createTempRoot('safe-env-');
    const rootEnv = path.join(root, '.env');
    const nestedEnv = path.join(root, 'nested', '.env');

    await writeFile(rootEnv, 'SECRET=1');
    await writeFile(nestedEnv, 'SECRET=2');

    expect((await safeReadFile(rootEnv, makeConfig({ allowedRoots: [root] }))).ok).toBe(false);
    expect((await safeReadFile(nestedEnv, makeConfig({ allowedRoots: [root] }))).ok).toBe(false);
  });

  test('.environment-setup.md is not blocked', async () => {
    const root = await createTempRoot('safe-env-md-');
    const filePath = path.join(root, '.environment-setup.md');
    await writeFile(filePath, 'allowed');

    const result = await safeReadFile(filePath, makeConfig({ allowedRoots: [root] }));

    expect(result.ok).toBe(true);
  });

  test('files larger than 5MB are rejected with a size error', async () => {
    const root = await createTempRoot('safe-large-');
    const filePath = path.join(root, 'big.bin');
    await writeFile(filePath, 'a'.repeat(5 * 1024 * 1024 + 1));

    const result = await safeReadFile(filePath, makeConfig({ allowedRoots: [root], maxFileBytes: 5 * 1024 * 1024 }));

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/too large|File too large/i);
  });

  test('null bytes in paths are rejected', async () => {
    const root = await createTempRoot('safe-null-');
    const result = await safeReadFile(path.join(root, 'bad\0name.txt'), makeConfig({ allowedRoots: [root] }));

    expect(result.ok).toBe(false);
  });

  test('isAllowedPath rejects empty allowedRoots', async () => {
    const root = await createTempRoot('safe-empty-roots-');
    const filePath = path.join(root, 'hello.txt');
    await writeFile(filePath, 'hello');

    expect(isAllowedPath(filePath, makeConfig({ allowedRoots: [] }))).toBe(false);
  });

  test('walkDirectory is not implemented in current safeFs API', async () => {
    expect(typeof (await import('../dist/safeFs.js')).walkDirectory).toBe('undefined');
  });
});
