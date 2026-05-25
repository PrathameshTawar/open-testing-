import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, test } from '@jest/globals';

let LocalMemoryStore;

beforeAll(async () => {
  ({ LocalMemoryStore } = await import('../dist/localMemoryStore.js'));
});

describe('LocalMemoryStore', () => {
  test('addEntry then loadEntries persists across new instances', async () => {
    const filePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lms-')), 'entries.json');
    const store = new LocalMemoryStore({ path: filePath });

    await store.addEntry({ id: '1', text: 'first' });
    const reloaded = new LocalMemoryStore({ path: filePath });

    await expect(reloaded.loadEntries()).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ id: '1' })]));
  });

  test('two instances race and end with 100 entries', async () => {
    const filePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lms-race-')), 'entries.json');
    const storeA = new LocalMemoryStore({ path: filePath });
    const storeB = new LocalMemoryStore({ path: filePath });

    await Promise.all(
      Array.from({ length: 100 }, (_, index) =>
        (index % 2 === 0 ? storeA : storeB).addEntry({ id: `${index}`, text: `entry-${index}` })
      )
    );

    const reloaded = new LocalMemoryStore({ path: filePath });
    const entries = await reloaded.loadEntries();

    expect(entries).toHaveLength(100);
  });

  test('maxEntries limit truncates to 100 entries', async () => {
    const filePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lms-limit-')), 'entries.json');
    const store = new LocalMemoryStore({ path: filePath, maxEntries: 100 });

    for (let i = 0; i < 500; i++) {
      await store.addEntry({ id: `${i}`, text: `entry-${i}` });
    }

    const reloaded = new LocalMemoryStore({ path: filePath, maxEntries: 100 });
    const entries = await reloaded.loadEntries();

    expect(entries).toHaveLength(100);
  });

  test('malformed JSON on disk returns [] without throwing', async () => {
    const filePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lms-malformed-')), 'entries.json');
    fs.writeFileSync(filePath, '{bad json');

    const store = new LocalMemoryStore({ path: filePath });

    await expect(store.loadEntries()).resolves.toEqual([]);
  });

  test('atomic writes keep the previous valid JSON if write fails mid-way', async () => {
    const filePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lms-atomic-')), 'entries.json');
    fs.writeFileSync(filePath, JSON.stringify([{ id: 'old', text: 'old' }]));

    const store = new LocalMemoryStore({ path: filePath });
    const originalWrite = fs.writeFileSync;
    fs.writeFileSync = (...args) => {
      if (args[0] === filePath) {
        throw new Error('simulated write failure');
      }
      return originalWrite.apply(fs, args);
    };

    await expect(store.addEntry({ id: 'new', text: 'new' })).rejects.toBeDefined();
    expect(JSON.parse(fs.readFileSync(filePath, 'utf8'))).toEqual([{ id: 'old', text: 'old' }]);

    fs.writeFileSync = originalWrite;
  });
});
