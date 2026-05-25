import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, test } from '@jest/globals';

const fsp = fs.promises;

let GitTracker;

beforeAll(async () => {
  ({ GitTracker } = await import('../dist/gitTracker.js'));
});

async function createTempRepo() {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gittracker-'));
  spawnSync('git', ['init'], { cwd: root, stdio: 'ignore' });
  spawnSync('git', ['config', 'user.name', 'Test User'], { cwd: root, stdio: 'ignore' });
  spawnSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root, stdio: 'ignore' });
  return root;
}

function commitAll(root, message) {
  spawnSync('git', ['add', '.'], { cwd: root, stdio: 'ignore' });
  spawnSync('git', ['commit', '-m', message], { cwd: root, stdio: 'ignore' });
}

describe('GitTracker', () => {
  test('isGitRepo returns true for an initialized repo', async () => {
    const root = await createTempRepo();
    const tracker = await GitTracker.tryCreate(root);

    expect(tracker).not.toBeNull();
  });

  test('for a non-git directory, getCurrentDiff returns null/false/empty without throwing', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'gittracker-nonrepo-'));
    const tracker = await GitTracker.tryCreate(root);

    expect(tracker).toBeNull();
  });

  test('after modifying a tracked file, getCurrentDiff contains the filename and new content', async () => {
    const root = await createTempRepo();
    await fsp.writeFile(path.join(root, 'tracked.txt'), 'before');
    commitAll(root, 'initial');
    await fsp.writeFile(path.join(root, 'tracked.txt'), 'after');

    const tracker = await GitTracker.tryCreate(root);
    const diff = await tracker.getCurrentDiff();

    expect(diff.ok).toBe(true);
    expect(diff.diff).toContain('tracked.txt');
    expect(diff.diff).toContain('after');
  });

  test('with a clean working tree, getCurrentDiff returns an empty diff', async () => {
    const root = await createTempRepo();
    await fsp.writeFile(path.join(root, 'tracked.txt'), 'clean');
    commitAll(root, 'initial');

    const tracker = await GitTracker.tryCreate(root);
    const diff = await tracker.getCurrentDiff();

    expect(diff.ok).toBe(true);
    expect(diff.diff).toBe('');
    expect(diff.changedFiles).toEqual([]);
  });

  test('an untracked new file appears somewhere in getCurrentDiff', async () => {
    const root = await createTempRepo();
    await fsp.writeFile(path.join(root, 'tracked.txt'), 'clean');
    commitAll(root, 'initial');
    await fsp.writeFile(path.join(root, 'new-untracked.txt'), 'created');

    const tracker = await GitTracker.tryCreate(root);
    const diff = await tracker.getCurrentDiff();

    expect(diff.ok).toBe(true);
    expect(diff.diff).toContain('new-untracked.txt');
  });

  test('getLatestCommit returns SHA + message + author for the most recent commit', async () => {
    const root = await createTempRepo();
    await fsp.writeFile(path.join(root, 'tracked.txt'), 'one');
    commitAll(root, 'initial');

    const tracker = await GitTracker.tryCreate(root);
    const result = await tracker.getLatestCommit();

    expect(result.ok).toBe(true);
    expect(result.commitSha).toMatch(/^[0-9a-f]{40}$/);
    expect(result.message).toBe('initial');
    expect(result.author).toBe('Test User');
  });

  test('on a repo with zero commits, getLatestCommit does not throw', async () => {
    const root = await createTempRepo();
    const tracker = await GitTracker.tryCreate(root);

    const result = await tracker.getLatestCommit();

    expect(result.ok).toBe(false);
  });

  test('path containing shell metacharacters does not create /tmp/pwned', async () => {
    const root = await createTempRepo();
    const evilPath = path.join('/tmp', 'evil; touch /tmp/pwned');

    const tracker = await GitTracker.tryCreate(evilPath);

    expect(tracker).toBeNull();
    expect(fs.existsSync('/tmp/pwned')).toBe(false);
  });

  test('getCurrentDiff returns the same shape on clean and dirty repos', async () => {
    const dirtyRoot = await createTempRepo();
    await fsp.writeFile(path.join(dirtyRoot, 'tracked.txt'), 'before');
    commitAll(dirtyRoot, 'init');
    await fsp.writeFile(path.join(dirtyRoot, 'tracked.txt'), 'after');

    const cleanRoot = await createTempRepo();
    await fsp.writeFile(path.join(cleanRoot, 'tracked.txt'), 'clean');
    commitAll(cleanRoot, 'init');

    const dirtyTracker = await GitTracker.tryCreate(dirtyRoot);
    const cleanTracker = await GitTracker.tryCreate(cleanRoot);

    const dirty = await dirtyTracker.getCurrentDiff();
    const clean = await cleanTracker.getCurrentDiff();

    expect(dirty.ok).toBe(true);
    expect(clean.ok).toBe(true);
    expect(Object.keys(dirty)).toEqual(Object.keys(clean));
  });
});
