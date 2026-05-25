import path from 'node:path';
import { beforeAll, describe, expect, test } from '@jest/globals';
import { createTempRoot, makeConfig, writeFile } from './helpers.js';

let searchCode;

beforeAll(async () => {
  ({ searchCode } = await import('../dist/codeSearch.js'));
});

async function seedSearchFixture(root) {
  const files = [
    ['alpha.txt', 'foo bar\nsecond line\nfoo baz'],
    ['nested/beta.txt', 'barfoo\nFOO\nfoobar'],
    ['keep.md', 'literal (test) [ok] $100 \\path'],
    ['notes.txt', 'nothing here'],
    ['sub/charlie.txt', 'another foo line']
  ];

  for (const [rel, content] of files) {
    await writeFile(path.join(root, rel), content);
  }

  return root;
}

async function makeManyFiles(root, count = 100) {
  for (let i = 0; i < count; i++) {
    await writeFile(path.join(root, `file-${i}.txt`), `line-${i} hello world`);
  }
}

describe('codeSearch current behavior', () => {
  test('literal search finds the right lines with correct 1-indexed line numbers', async () => {
    const root = await createTempRoot('search-literal-');
    await seedSearchFixture(root);

    const result = await searchCode('foo', makeConfig({ allowedRoots: [root] }));

    expect(result.ok).toBe(true);
    expect(result.results.map((r) => ({ filePath: r.filePath, line: r.line, snippet: r.snippet }))).toEqual([
      expect.objectContaining({ line: 1, snippet: expect.stringContaining('foo') }),
      expect.objectContaining({ line: 3, snippet: expect.stringContaining('foo') }),
      expect.objectContaining({ line: 1, snippet: expect.stringContaining('foo') })
    ]);
  });

  test('caseSensitive true actually filters case', async () => {
    const root = await createTempRoot('search-case-');
    await seedSearchFixture(root);

    const result = await searchCode('FOO', makeConfig({ allowedRoots: [root] }), { caseSensitive: true });

    expect(result.ok).toBe(true);
    expect(result.results).toEqual([
      expect.objectContaining({ line: 2, filePath: expect.stringContaining('beta.txt') })
    ]);
  });

  test('wholeWord true matches foo but not foobar or barfoo', async () => {
    const root = await createTempRoot('search-wholeword-');
    await seedSearchFixture(root);

    const result = await searchCode('foo', makeConfig({ allowedRoots: [root] }), { wholeWord: true });

    expect(result.ok).toBe(true);
    expect(result.results.some((r) => r.snippet.includes('foobar'))).toBe(false);
    expect(result.results.some((r) => r.snippet.includes('barfoo'))).toBe(false);
    expect(result.results.some((r) => r.snippet.includes('foo'))).toBe(true);
  });

  test('regex metacharacters in literal mode do not crash and match literally', async () => {
    const root = await createTempRoot('search-meta-');
    await writeFile(path.join(root, 'meta.txt'), 'literal (test) [ok] $100 \\path');

    const result = await searchCode('literal (test) [ok] $100 \\path', makeConfig({ allowedRoots: [root] }));

    expect(result.ok).toBe(true);
    expect(result.results).toHaveLength(1);
  });

  test('catastrophic-backtrack regex does not hang the process', async () => {
    const root = await createTempRoot('search-redos-');
    const payload = 'a'.repeat(50) + '!';
    await writeFile(path.join(root, 'redos.txt'), payload);

    const started = Date.now();
    const result = await searchCode('(a+)+$', makeConfig({ allowedRoots: [root] }), { useRegex: true, pattern: '(a+)+$' });
    const elapsed = Date.now() - started;

    expect(elapsed).toBeLessThan(2000);
    expect(result.ok).toBe(true);
    expect(result.results).toEqual([]);
  });

  test('invalid regex like [unclosed throws a clear error, not a crash', async () => {
    const root = await createTempRoot('search-invalid-regex-');
    await writeFile(path.join(root, 'invalid.txt'), 'content');

    await expect(searchCode('[unclosed', makeConfig({ allowedRoots: [root] }), { useRegex: true })).resolves.toEqual(
      expect.objectContaining({ ok: false })
    );
  });

  test('node_modules and .git are skipped', async () => {
    const root = await createTempRoot('search-ignore-');
    await writeFile(path.join(root, 'visible.txt'), 'match me');
    await writeFile(path.join(root, 'node_modules', 'hidden.txt'), 'match me');
    await writeFile(path.join(root, '.git', 'hidden.txt'), 'match me');

    const result = await searchCode('match me', makeConfig({ allowedRoots: [root] }));

    expect(result.ok).toBe(true);
    expect(result.results).toHaveLength(1);
    expect(result.results[0].filePath).toContain('visible.txt');
  });

  test('searches outside allowed roots return zero results', async () => {
    const root = await createTempRoot('search-outside-');
    const outside = await createTempRoot('search-outside-other-');
    await writeFile(path.join(outside, 'other.txt'), 'matching');

    const result = await searchCode('matching', makeConfig({ allowedRoots: [root] }));

    expect(result.ok).toBe(true);
    expect(result.results).toEqual([]);
  });

  test('performance: searching across 100 files completes in under 5 seconds', async () => {
    const root = await createTempRoot('search-performance-');
    await makeManyFiles(root, 100);

    const started = Date.now();
    const result = await searchCode('hello', makeConfig({ allowedRoots: [root] }));
    const elapsed = Date.now() - started;

    expect(result.ok).toBe(true);
    expect(elapsed).toBeLessThan(5000);
  });
});
