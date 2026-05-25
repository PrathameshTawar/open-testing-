import simpleGit from 'simple-git';
import path from 'node:path';
function toError(e) {
    return e instanceof Error ? e.message : 'Unknown error';
}
export class GitTracker {
    repoRoot;
    git;
    constructor(repoRoot) {
        this.repoRoot = repoRoot;
        this.git = simpleGit(repoRoot);
    }
    static async tryCreate(repoRoot) {
        try {
            const git = simpleGit(repoRoot);
            const isRepo = await git.checkIsRepo();
            if (!isRepo)
                return null;
            return new GitTracker(repoRoot);
        }
        catch {
            return null;
        }
    }
    async getLatestCommit() {
        try {
            const log = await this.git.log({ maxCount: 1 });
            const item = log.latest;
            if (!item)
                return { ok: false, error: 'No git commits found' };
            return { ok: true, commitSha: item.hash, date: item.date, message: item.message, author: item.author_name };
        }
        catch (e) {
            return { ok: false, error: toError(e) };
        }
    }
    async getChangedFiles() {
        try {
            const diff = await this.git.diff(['--name-only']);
            return diff
                .split(/\r?\n/)
                .map((s) => s.trim())
                .filter(Boolean);
        }
        catch (e) {
            return { ok: false, error: toError(e) };
        }
    }
    async getCurrentDiff(maxChars = 60_000) {
        try {
            const diffText = await this.git.diff();
            const status = await this.git.status();
            const untracked = status.not_added;
            let fullDiff = diffText;
            if (untracked && untracked.length > 0) {
                fullDiff += '\nUntracked files:\n' + untracked.join('\n') + '\n';
            }
            const changedFiles = await this.getChangedFiles();
            const files = Array.isArray(changedFiles) ? changedFiles : [];
            return {
                ok: true,
                diff: fullDiff.length > maxChars ? fullDiff.slice(0, maxChars) + '\n...[truncated]' : fullDiff,
                changedFiles: files.map((f) => path.normalize(f))
            };
        }
        catch (e) {
            return { ok: false, error: toError(e) };
        }
    }
}
