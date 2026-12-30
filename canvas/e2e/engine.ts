// The real engine for end-to-end tests: started over stdio the way Claude Code starts it, on a copy
// of the example clip in a fresh project, serving the built page from canvas/dist.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { test as base, expect } from '@playwright/test';

const repo = fileURLToPath(new URL('../..', import.meta.url));
export const CLIP = 'clips/quick-access';

export interface Engine {
  root: string;
  /** The canvas link that Claude gives the person. */
  url: string;
  /** Where the page is, without a clip. */
  home: string;
  /** Call one of the engine's tools, as Claude does. */
  call(name: string, args: object): Promise<string>;
  /** A file of the clip, as it is on disk. */
  file(path: string): string;
  /** Write a file of the clip, as another program does. */
  put(path: string, content: string): void;
  stop(): Promise<void>;
}

/** Start it on a project that holds the example clip, or on an empty one. */
export async function startEngine({ empty = false } = {}): Promise<Engine> {
  const root = mkdtempSync(join(tmpdir(), 'motion-engine-'));
  if (!empty) cpSync(join(repo, 'examples/quick-access'), join(root, CLIP), { recursive: true });
  const name = process.platform === 'win32' ? 'motion-canvas-engine.exe' : 'motion-canvas-engine';
  // `cargo build -p motion-canvas` builds this binary.
  const binary = process.env.MOTION_CANVAS_ENGINE ?? join(repo, 'target/debug', name);
  const child = spawn(binary, [], {
    env: {
      ...process.env,
      MOTION_CANVAS_ROOT: root,
      MOTION_CANVAS_DATA: join(root, '.data'),
      MOTION_CANVAS_WEB: join(repo, 'canvas/dist'),
      MOTION_CANVAS_PORT: '0',
      // Not the models that whoever runs the tests may have.
      CANVAS_MODELS: join(root, '.models'),
      // Who the comments are from, whoever runs this.
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'user.name',
      GIT_CONFIG_VALUE_0: 'Ada',
    },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const waiting = new Map<number, (message: { result?: unknown; error?: unknown }) => void>();
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line) as { id?: number; result?: unknown };
    if (message.id !== undefined) waiting.get(message.id)?.(message);
  });
  // A binary that is missing or stops fails at once instead of hanging the test.
  const stopped = new Promise<never>((_, fail) => {
    child.on('error', (e) => fail(new Error(`The engine could not start: ${e.message}`)));
    child.on('exit', (code, signal) => fail(new Error(`The engine stopped (${signal ?? code}).`)));
  });
  stopped.catch(() => {});
  const send = (message: object) =>
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  let next = 0;
  const request = async (method: string, params: object) => {
    const id = ++next;
    const answer = new Promise<{ result?: unknown; error?: unknown }>((done) =>
      waiting.set(id, done),
    );
    send({ id, method, params });
    const { result, error } = await Promise.race([answer, stopped]);
    if (error) throw new Error(JSON.stringify(error));
    return JSON.stringify(result);
  };
  const call = async (name: string, args: object) => {
    const asked = Date.now();
    const answer = await request('tools/call', { name, arguments: args });
    const took = Date.now() - asked;
    if (took > 500) console.warn(`${name} took ${took} ms`);
    if ((JSON.parse(answer) as { isError?: boolean }).isError) throw new Error(answer);
    return answer;
  };
  await request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'e2e', version: '0' },
  });
  send({ method: 'notifications/initialized' });
  const opened = empty
    ? await call('new_clip', { path: 'clips/first', title: 'First clip' })
    : await call('open_clip', { path: CLIP });
  const url = /http:\/\/[^\s"\\)]+/.exec(opened)?.[0];
  if (!url) throw new Error(`The engine gave no link: ${opened}`);
  return {
    root,
    url,
    home: (() => {
      const home = new URL(url);
      home.searchParams.delete('doc');
      return home.href;
    })(),
    call,
    file: (path) => readFileSync(join(root, CLIP, path), 'utf8'),
    put(path, content) {
      const file = join(root, CLIP, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
    },
    async stop() {
      if (child.exitCode === null && child.signalCode === null) {
        const gone = once(child, 'exit');
        // As Claude Code does. The engine then ends what it had started. On Windows a kill leaves it no time
        // for that, and a video that is still being written slows down the tests that follow.
        child.stdin.end();
        const late = setTimeout(() => {
          console.warn('The engine had to be killed.');
          child.kill();
        }, 10_000);
        await gone;
        clearTimeout(late);
      }
      // What scans new files on Windows can hold the folder for a moment. Each try waits longer than the
      // one before, for 12 seconds in all.
      rmSync(root, { recursive: true, force: true, maxRetries: 15, retryDelay: 100 });
    },
  };
}

/** A sound file in which nothing is heard. */
export function silence(seconds: number): Buffer {
  const rate = 24_000;
  const bytes = seconds * rate * 2;
  const wav = Buffer.alloc(44 + bytes);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + bytes, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(bytes, 40);
  return wav;
}

/**
 * What the browser says when a test stops the engine. A lost connection has several names, and a look at the
 * drawn scenes that is under way is told that the clip is closed.
 */
export const STOPPED = /WebSocket|ERR_|404 .*\/api\/motion\/findings/;

/** A test with an engine of its own, whose page may say nothing on the console. */
export const test = base.extend<{
  engine: Engine;
  /** What a test knows that the browser will say. */
  told: { expected?: RegExp };
  quiet: void;
}>({
  // eslint-disable-next-line no-empty-pattern
  told: async ({}, give) => give({}),
  // eslint-disable-next-line no-empty-pattern
  engine: async ({}, give) => {
    const engine = await startEngine();
    await give(engine);
    await engine.stop();
  },
  quiet: [
    async ({ page, engine: _, told }, give) => {
      // The engine is asked for so that it is still there when this looks.
      const said: string[] = [];
      page.on('pageerror', (e) => said.push(e.message));
      page.on('console', (m) => {
        // A file that is missing is named only by where the message comes from.
        if (['error', 'warning'].includes(m.type())) said.push(`${m.text()} ${m.location().url}`);
      });
      await give();
      expect(said.filter((line) => !told.expected?.test(line))).toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };
