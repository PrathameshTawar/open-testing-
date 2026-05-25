import Database from 'better-sqlite3';
import path from 'node:path';
import fs from 'node:fs';
export class CursorDiscoverer {
    workspaceRoot;
    constructor(workspaceRoot) {
        this.workspaceRoot = workspaceRoot;
    }
    async discoverWorkspace() {
        const dbPath = path.join(this.workspaceRoot, 'state.vscdb');
        if (!fs.existsSync(dbPath)) {
            return { recentPrompts: [] };
        }
        let db;
        try {
            db = new Database(dbPath, { readonly: true, timeout: 500 });
            const stmt = db.prepare('SELECT value FROM ItemTable WHERE key = ?');
            const row = stmt.get('workbench.panel.aichat.view.aichat.chatdata');
            if (!row || !row.value) {
                return { recentPrompts: [] };
            }
            let parsed;
            try {
                parsed = JSON.parse(row.value);
            }
            catch {
                return { recentPrompts: [], error: 'Malformed JSON' };
            }
            const prompts = [];
            let lastTimestamp = 0;
            const tabs = parsed.tabs || [];
            for (const tab of tabs) {
                const bubbles = tab.bubbles || [];
                for (const bubble of bubbles) {
                    if (bubble.text && typeof bubble.timestamp === 'number') {
                        prompts.push(bubble.text);
                        if (bubble.timestamp > lastTimestamp) {
                            lastTimestamp = bubble.timestamp;
                        }
                    }
                }
            }
            return { recentPrompts: prompts, timestamp: lastTimestamp > 0 ? lastTimestamp : undefined };
        }
        catch (e) {
            if (e && e.code === 'SQLITE_BUSY') {
                return { recentPrompts: [], error: 'Database is busy' };
            }
            return { recentPrompts: [], error: e instanceof Error ? e.message : 'Unknown DB error' };
        }
        finally {
            if (db) {
                try {
                    db.close();
                }
                catch { }
            }
        }
    }
}
