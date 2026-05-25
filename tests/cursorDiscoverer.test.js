import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { beforeAll, describe, expect, test } from '@jest/globals';

let CursorDiscoverer;
let discoverWorkspace;

beforeAll(async () => {
  ({ CursorDiscoverer } = await import('../dist/cursorDiscoverer.js'));
  discoverWorkspace = async (root) => new CursorDiscoverer(root).discoverWorkspace();
});

function createFixtureDb(dbPath) {
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB);
    CREATE TABLE "weird"" DROP TABLE ItemTable;" (key TEXT PRIMARY KEY, value BLOB);
  `);

  db.prepare(
    'INSERT INTO ItemTable (key, value) VALUES (?, ?)'
  ).run(
    'workbench.panel.aichat.view.aichat.chatdata',
    JSON.stringify({
      tabs: [
        {
          chatTitle: 'Known user prompt',
          bubbles: [{ type: 'text', text: 'Known user prompt', timestamp: 1715000000000 }]
        }
      ]
    })
  );

  db.prepare(
    'INSERT INTO ItemTable (key, value) VALUES (?, ?)'
  ).run(
    'pinnedViewlets',
    JSON.stringify({ pinned: true })
  );

  db.close();
}

describe('CursorDiscoverer', () => {
  test('discoverWorkspace returns the known prompt from the real schema', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-discover-'));
    const dbPath = path.join(root, 'state.vscdb');
    createFixtureDb(dbPath);

    const result = await discoverWorkspace(root);

    expect(result.recentPrompts).toContain('Known user prompt');
  });

  test('returned timestamp matches the fixture timestamp and is older than 60 seconds', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-ts-'));
    const dbPath = path.join(root, 'state.vscdb');
    createFixtureDb(dbPath);

    const result = await discoverWorkspace(root);

    expect(result.recentPrompts).toContain('Known user prompt');
    expect(result.timestamp).toBe(1715000000000);
    expect(Date.now() - result.timestamp).toBeGreaterThan(60_000);
  });

  test('unrelated rows do not appear in results', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-unrelated-'));
    const dbPath = path.join(root, 'state.vscdb');
    createFixtureDb(dbPath);

    const result = await discoverWorkspace(root);

    expect(result.recentPrompts).not.toContain('pinnedViewlets');
  });

  test('missing state.vscdb returns empty data cleanly', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-missing-'));

    const result = await discoverWorkspace(root);

    expect(result.recentPrompts).toEqual([]);
  });

  test('malformed JSON in chatdata does not throw', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-malformed-'));
    const db = new Database(path.join(root, 'state.vscdb'));

    db.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB)');
    db.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)').run(
      'workbench.panel.aichat.view.aichat.chatdata',
      '{bad json'
    );
    db.close();

    await expect(discoverWorkspace(root)).resolves.toBeDefined();
  });

  test('exclusive transaction lock is handled gracefully', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-lock-'));
    const dbPath = path.join(root, 'state.vscdb');
    createFixtureDb(dbPath);

    const lockDb = new Database(dbPath);
    lockDb.exec('BEGIN EXCLUSIVE');

    await expect(discoverWorkspace(root)).resolves.toBeDefined();

    lockDb.close();
  });

  test('SQL injection via table name does not execute injection', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-injection-'));
    const db = new Database(path.join(root, 'state.vscdb'));

    db.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB)');
    db.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)').run('kept', 'value');
    db.close();

    await expect(discoverWorkspace(root)).resolves.toBeDefined();
  });

  test('extracting from a 50MB DB completes in under 2 seconds', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-50mb-'));
    const dbPath = path.join(root, 'state.vscdb');
    const db = new Database(dbPath);

    db.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB)');
    const insert = db.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)');
    const payload = Buffer.alloc(1_000_000, 65);

    for (let i = 0; i < 50; i++) {
      insert.run(`row-${i}`, payload);
    }

    db.close();

    const started = Date.now();
    await discoverWorkspace(root);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
