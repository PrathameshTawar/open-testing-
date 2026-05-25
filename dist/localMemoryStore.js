import { promises as fsp } from 'node:fs';
import path from 'node:path';
const fileLocks = new Map();
export class LocalMemoryStore {
    filePath;
    maxEntries;
    constructor(options) {
        this.filePath = options.path;
        this.maxEntries = options.maxEntries ?? 100;
    }
    async loadEntries() {
        try {
            const data = await fsp.readFile(this.filePath, 'utf8');
            const parsed = JSON.parse(data);
            return Array.isArray(parsed) ? parsed : [];
        }
        catch {
            return [];
        }
    }
    async addEntry(entry) {
        const abs = path.resolve(this.filePath);
        let lock = fileLocks.get(abs) || Promise.resolve();
        const operation = lock.then(async () => {
            const entries = await this.loadEntries();
            entries.push(entry);
            if (entries.length > this.maxEntries) {
                entries.splice(0, entries.length - this.maxEntries);
            }
            const tmpPath = `${this.filePath}.${Math.random().toString(36).slice(2)}.tmp`;
            await fsp.mkdir(path.dirname(this.filePath), { recursive: true }).catch(() => { });
            await fsp.writeFile(tmpPath, JSON.stringify(entries), 'utf8');
            await fsp.rename(tmpPath, this.filePath);
        });
        // Make sure failures don't break the queue
        fileLocks.set(abs, operation.catch(() => { }));
        return operation;
    }
}
