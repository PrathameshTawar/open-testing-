import fg from 'fast-glob';
import vm from 'node:vm';
import { safeReadFile } from './safeFs.js';
function isTextLikely(content) {
    // crude heuristic; still relying on safeReadFile binary blocking
    return true;
}
export async function searchCode(query, cfg, opts) {
    const q = query.trim();
    if (!q)
        return { ok: false, error: 'Empty query' };
    const limit = opts?.limit ?? cfg.maxSearchResults;
    const roots = opts?.roots ?? cfg.allowedRoots;
    const useRegex = opts?.useRegex ?? false;
    const caseSensitive = opts?.caseSensitive ?? false;
    const wholeWord = opts?.wholeWord ?? false;
    let patternStr = q;
    if (!useRegex) {
        patternStr = patternStr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    if (wholeWord) {
        patternStr = `\\b${patternStr}\\b`;
    }
    const flags = caseSensitive ? 'g' : 'gi';
    let pattern;
    try {
        pattern = new RegExp(patternStr, flags);
    }
    catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : 'Invalid regex pattern' };
    }
    const ignoreDirs = new Set(cfg.ignoreDirs);
    try {
        const patterns = ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx', '**/*.json', '**/*.md', '**/*.txt'];
        const found = [];
        // Pre-compile the VM script for safe execution
        const script = new vm.Script(`
      const regexPattern = new RegExp(patternStr, flags);
      const lines = content.split(/\\r?\\n/);
      const matches = [];
      for (let i = 0; i < lines.length; i++) {
        regexPattern.lastIndex = 0;
        const m = regexPattern.exec(lines[i]);
        if (m) {
          matches.push({ lineIndex: i, index: m.index, matchLength: m[0].length, lineText: lines[i] });
        }
      }
      result = matches;
    `);
        for (const root of roots) {
            if (found.length >= limit)
                break;
            const globbed = await fg(patterns, {
                cwd: root,
                ignore: ['node_modules/**', '.git/**', 'dist/**', 'build/**', ...Array.from(ignoreDirs).map((d) => `${d}/**`)],
                onlyFiles: true,
                absolute: true
            });
            for (const absFile of globbed) {
                if (found.length >= limit)
                    break;
                const read = await safeReadFile(absFile, cfg);
                if (!read.ok)
                    continue;
                if (!isTextLikely(read.content))
                    continue;
                if (!useRegex && !wholeWord) {
                    const lines = read.content.split(/\\r?\\n/);
                    const searchQ = caseSensitive ? q : q.toLowerCase();
                    for (let i = 0; i < lines.length; i++) {
                        const lineText = caseSensitive ? lines[i] : lines[i].toLowerCase();
                        const idx = lineText.indexOf(searchQ);
                        if (idx !== -1) {
                            const start = Math.max(0, idx - 40);
                            const end = Math.min(lines[i].length, idx + q.length + 60);
                            found.push({
                                filePath: absFile,
                                line: i + 1,
                                snippet: lines[i].slice(start, end)
                            });
                            if (found.length >= limit)
                                break;
                        }
                    }
                    continue;
                }
                const context = vm.createContext({
                    content: read.content,
                    patternStr: patternStr,
                    flags: flags,
                    result: null
                });
                try {
                    script.runInContext(context, { timeout: 100 });
                }
                catch (e) {
                    // ReDoS timeout or error -> skip this file
                    continue;
                }
                const matches = context.result;
                if (Array.isArray(matches)) {
                    for (const m of matches) {
                        const start = Math.max(0, m.index - 40);
                        const end = Math.min(m.lineText.length, m.index + m.matchLength + 60);
                        found.push({
                            filePath: absFile,
                            line: m.lineIndex + 1,
                            snippet: m.lineText.slice(start, end)
                        });
                        if (found.length >= limit)
                            break;
                    }
                }
            }
        }
        return { ok: true, results: found.slice(0, limit) };
    }
    catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : 'Unknown error' };
    }
}
