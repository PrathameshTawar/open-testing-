import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, test } from '@jest/globals';
import { createTempRoot, makeConfig, writeFile } from './helpers.js';

const fsp = fs.promises;

let WorkspaceWatcher;
let WorkspaceChangeStore;

beforeAll(async () => {
  ({ WorkspaceWatcher } = await import('../dist/workspaceWatcher.js'));
  ({ WorkspaceChangeStore } = await import('../dist/changeStore.js'));
});

async function waitForEvent(watcher, type, timeout = 2000) {
  const inner = watcher['watcher'];
  if (!inner) {
    throw new Error('watcher not started');
  }

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${type}`)), timeout);
    inner.once(type, (filePath) => {
      clearTimeout(timer);
      resolve(filePath);
    });
  });
}

async function waitForChange(changes, predicate, timeout = 3000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const records = changes.getAll();
    if (records.some(predicate)) return records.filter(predicate);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return [];
}

describe('WorkspaceWatcher behavior', () => {
  test('detect file add', async () => {
    const root = await createTempRoot('watch-add-');
    const changes = new WorkspaceChangeStore();
    const watcher = new WorkspaceWatcher({ cfg: makeConfig({ allowedRoots: [root] }), changes });

    await watcher.start();
    const addPromise = waitForEvent(watcher, 'add');
    await writeFile(path.join(root, 'new.txt'), 'hello');
    await addPromise;

    const records = await waitForChange(changes, (r) => r.eventType === 'add');
    expect(records.length).toBeGreaterThan(0);
    await watcher.stop();
  });

  test('detect file change', async () => {
    const root = await createTempRoot('watch-change-');
    const changes = new WorkspaceChangeStore();
    const watcher = new WorkspaceWatcher({ cfg: makeConfig({ allowedRoots: [root] }), changes });

    await watcher.start();
    const filePath = path.join(root, 'change.txt');
    await writeFile(filePath, 'before');
    await waitForChange(changes, (r) => r.eventType === 'add');

    const changePromise = waitForEvent(watcher, 'change');
    await writeFile(filePath, 'after');
    await changePromise;

    const records = await waitForChange(changes, (r) => r.eventType === 'change');
    expect(records.length).toBeGreaterThan(0);
    await watcher.stop();
  });

  test('detect file delete', async () => {
    const root = await createTempRoot('watch-delete-');
    const changes = new WorkspaceChangeStore();
    const watcher = new WorkspaceWatcher({ cfg: makeConfig({ allowedRoots: [root] }), changes });

    await watcher.start();
    const filePath = path.join(root, 'delete.txt');
    await writeFile(filePath, 'bye');
    await waitForChange(changes, (r) => r.eventType === 'add');

    const deletePromise = waitForEvent(watcher, 'unlink');
    await fsp.unlink(filePath);
    await deletePromise;

    const records = await waitForChange(changes, (r) => r.eventType === 'unlink');
    expect(records.length).toBeGreaterThan(0);
    await watcher.stop();
  });

  test('files inside node_modules emit zero events', async () => {
    const root = await createTempRoot('watch-node-mod-');
    const changes = new WorkspaceChangeStore();
    const watcher = new WorkspaceWatcher({ cfg: makeConfig({ allowedRoots: [root] }), changes });

    await watcher.start();
    const filePath = path.join(root, 'node_modules', 'pkg', 'index.js');
    await writeFile(filePath, 'ignored');
    await new Promise((resolve) => setTimeout(resolve, 500));

    expect(changes.getAll()).toEqual([]);
    await watcher.stop();
  });

  test('files inside .git emit zero events', async () => {
    const root = await createTempRoot('watch-git-');
    const changes = new WorkspaceChangeStore();
    const watcher = new WorkspaceWatcher({ cfg: makeConfig({ allowedRoots: [root] }), changes });

    await watcher.start();
    const filePath = path.join(root, '.git', 'config');
    await writeFile(filePath, 'ignored');
    await new Promise((resolve) => setTimeout(resolve, 500));

    expect(changes.getAll()).toEqual([]);
    await watcher.stop();
  });

  test('debounce test: repeated writes should not exceed 2 change events', async () => {
    const root = await createTempRoot('watch-debounce-');
    const changes = new WorkspaceChangeStore();
    const watcher = new WorkspaceWatcher({ cfg: makeConfig({ allowedRoots: [root] }), changes });

    await watcher.start();
    const filePath = path.join(root, 'debounce.txt');

    for (let i = 0; i < 5; i++) {
      await writeFile(filePath, `value-${i}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    await new Promise((resolve) => setTimeout(resolve, 800));
    const changeEvents = changes.getAll().filter((r) => r.eventType === 'change');
    expect(changeEvents.length).toBeLessThanOrEqual(2);
    await watcher.stop();
  });

  test('start is idempotent and does not double emit', async () => {
    const root = await createTempRoot('watch-idempotent-');
    const changes = new WorkspaceChangeStore();
    const watcher = new WorkspaceWatcher({ cfg: makeConfig({ allowedRoots: [root] }), changes });

    await watcher.start();
    await watcher.start();
    const filePath = path.join(root, 'idempotent.txt');

    await writeFile(filePath, 'one');
    await waitForChange(changes, (r) => r.eventType === 'add');

    expect(changes.getAll().filter((r) => r.eventType === 'add')).toHaveLength(1);
    await watcher.stop();
  });

  test('stop releases the watcher and no events are recorded after stop', async () => {
    const root = await createTempRoot('watch-stop-');
    const changes = new WorkspaceChangeStore();
    const watcher = new WorkspaceWatcher({ cfg: makeConfig({ allowedRoots: [root] }), changes });

    await watcher.start();
    await watcher.stop();
    const filePath = path.join(root, 'after-stop.txt');

    await writeFile(filePath, 'nope');
    await new Promise((resolve) => setTimeout(resolve, 500));

    expect(changes.getAll()).toEqual([]);
  });

  test('start with a non-existent path resolves cleanly', async () => {
    const missing = path.join(await createTempRoot('watch-missing-parent-'), 'missing');
    const changes = new WorkspaceChangeStore();
    const watcher = new WorkspaceWatcher({ cfg: makeConfig({ allowedRoots: [missing] }), changes });

    await expect(watcher.start()).resolves.toBeUndefined();
    await watcher.stop();
  });

  test('watching workspace A does not emit events when files in workspace B change', async () => {
    const a = await createTempRoot('watch-a-');
    const b = await createTempRoot('watch-b-');
    const changes = new WorkspaceChangeStore();
    const watcher = new WorkspaceWatcher({ cfg: makeConfig({ allowedRoots: [a, b] }), changes });

    await watcher.start();
    const filePath = path.join(b, 'other.txt');
    await writeFile(filePath, 'ignored');
    await new Promise((resolve) => setTimeout(resolve, 500));

    expect(changes.getAll()).toEqual([]);
    await watcher.stop();
  });
});
