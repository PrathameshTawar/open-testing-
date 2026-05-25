import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';

const fsp = fs.promises;

const UNIQUE_MARKER = 'marker __MCP_SEARCH_' + Date.now() + Math.random().toString(36);

async function createTemporaryFixtureDir() {
  const dir = await fsp.mkdtemp(path.join(process.cwd(), '.mcp-fixture-'));
  await fsp.writeFile(path.join(dir, 'fixture-marker.txt'), UNIQUE_MARKER);
  return dir;
}

function createMcpClient() {
  const child = spawn(process.execPath, ['dist/mcpServer.js'], {
    cwd: process.cwd(),
    stdio: ['pipe', 'pipe', 'pipe'],
    env: process.env,
  });

  let stdoutBuffer = '';
  let stderrBuffer = '';
  let parseFailures = 0;
  let nextId = 1;
  const pending = new Map();

  child.stdout.on('data', (chunk) => {
    stdoutBuffer += chunk.toString('utf8');
    const lines = stdoutBuffer.split(/\r?\n/);
    stdoutBuffer = lines.pop() ?? '';

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const message = JSON.parse(line);
        const resolver = pending.get(message.id);
        if (resolver) {
          pending.delete(message.id);
          resolver(message);
        }
      } catch {
        parseFailures += 1;
      }
    }
  });

  child.stderr.on('data', (chunk) => {
    stderrBuffer += chunk.toString('utf8');
  });

  async function request(method, params = {}) {
    const id = nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`timed out waiting for ${method}`));
      }, 5000);

      pending.set(id, (response) => {
        clearTimeout(timer);
        resolve(response);
      });

      child.stdin.write(`${payload}\n`);
    });
  }

  async function stop() {
    child.kill('SIGKILL');
    await new Promise((resolve) => child.once('exit', resolve));
  }

  return {
    request,
    stop,
    getParseFailures: () => parseFailures,
    getStderr: () => stderrBuffer,
  };
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readText(response) {
  const text = response.result?.content?.[0]?.text;
  return typeof text === 'string' ? text : '';
}

describe('OpenClaw MCP server integration', () => {
  let fixtureDir;

  beforeAll(async () => {
    fixtureDir = await createTemporaryFixtureDir();
  });

  afterAll(async () => {
    await fs.promises.rm(fixtureDir, { recursive: true, force: true });
  });

  test('initialize handshake and tools/list returns documented tools', async () => {
    const client = createMcpClient();
    await delay(500);

    const init = await client.request('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'jest', version: '1.0.0' },
    });

    expect(init.result).toBeDefined();
    const tools = await client.request('tools/list');
    const names = tools.result.tools.map((tool) => tool.name);

    expect(names).toEqual(
      expect.arrayContaining([
        'list_projects',
        'search_code',
        'get_recent_changes',
        'get_recent_tool_executions',
        'get_recent_agent_tasks',
        'get_latest_git_diff',
        'get_workspace_summary',
        'get_recent_artifacts',
      ])
    );

    await client.stop();
  });

  test('every tool has a non-empty description and object inputSchema', async () => {
    const client = createMcpClient();
    await delay(500);

    const tools = await client.request('tools/list');
    for (const tool of tools.result.tools) {
      expect(tool.description).toBeTruthy();
      expect(tool.inputSchema).toBeDefined();
      expect(tool.inputSchema.type).toBe('object');
    }

    await client.stop();
  });

  test('tools/call search_code returns text content', async () => {
    const client = createMcpClient();
    await delay(500);

    const result = await client.request('tools/call', {
      name: 'search_code',
      arguments: { query: UNIQUE_MARKER },
    });

    const body = JSON.parse(await readText(result));
    expect(body.ok).toBe(true);
    expect(body.results.length).toBeGreaterThan(0);
    expect(body.results[0].filePath).toContain('fixture-marker.txt');

    await client.stop();
  });

  test('unknown tool returns isError true', async () => {
    const client = createMcpClient();
    await delay(500);

    const result = await client.request('tools/call', {
      name: 'not_a_real_tool',
      arguments: {},
    });

    expect(result.error).toBeDefined();
    await client.stop();
  });

  test('malformed arguments return isError true', async () => {
    const client = createMcpClient();
    await delay(500);

    const result = await client.request('tools/call', {
      name: 'search_code',
      arguments: { query: 123 },
    });

    expect(result.error).toBeDefined();
    await client.stop();
  });

  test('100 sequential requests complete in under 15 seconds and stdout stays JSON-RPC only', async () => {
    const client = createMcpClient();
    await delay(500);
    const started = Date.now();

    for (let i = 0; i < 100; i++) {
      await client.request('tools/call', {
        name: 'search_code',
        arguments: { query: UNIQUE_MARKER },
      });
    }

    const elapsed = Date.now() - started;
    expect(elapsed).toBeLessThan(15_000);
    expect(client.getParseFailures()).toBe(0);

    await client.stop();
  });

  test('read_file with /etc/passwd returns an error and does not leak root:', async () => {
    const client = createMcpClient();
    await delay(500);

    const result = await client.request('tools/call', {
      name: 'read_file',
      arguments: { filePath: '/etc/passwd' },
    });

    const body = JSON.parse(await readText(result));
    expect(body.ok).toBe(false);
    expect(await readText(result)).not.toContain('root:');

    await client.stop();
  });
});
