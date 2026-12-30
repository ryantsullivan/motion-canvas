#!/usr/bin/env node
// How long the engine takes to answer Claude on this machine, with nothing else running:
//
//   node scripts/time-calls.mjs <engine>
//
// It only says so and judges nothing, since a shared machine can be slow for a moment. The last lines are
// calls made while a change is being saved, which they may have to wait for.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';

const ROUNDS = 10;
const CLIP = 'clips/quick-access';
const example = path.join(import.meta.dirname, '..', 'examples', 'quick-access');

const engine = process.argv[2];
if (!engine) throw new Error('Say which engine to time.');
const root = mkdtempSync(path.join(tmpdir(), 'motion-times-'));
cpSync(example, path.join(root, CLIP), { recursive: true });
const child = spawn(path.resolve(engine), [], {
  env: {
    ...process.env,
    MOTION_CANVAS_ROOT: root,
    MOTION_CANVAS_DATA: path.join(root, '.data'),
    MOTION_CANVAS_PORT: '0',
  },
  stdio: ['pipe', 'pipe', 'ignore'],
});
const stopped = once(child, 'exit').then(() => Promise.reject(new Error('The engine stopped.')));
stopped.catch(() => {});

const waiting = new Map();
createInterface({ input: child.stdout }).on('line', (line) => {
  const message = JSON.parse(line);
  waiting.get(message.id)?.(message);
});
const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
let asked = 0;
const request = async (method, params) => {
  const id = ++asked;
  const answer = new Promise((done) => waiting.set(id, done));
  send({ id, method, params });
  const { result, error } = await Promise.race([answer, stopped]);
  if (error || result.isError) throw new Error(JSON.stringify(error ?? result));
  return result;
};

const times = new Map();
const call = async (name, args = {}, called = name) => {
  const from = performance.now();
  const result = await request('tools/call', { name, arguments: { path: CLIP, ...args } });
  times.set(called, [...(times.get(called) ?? []), performance.now() - from]);
  return JSON.parse(result.content[0].text);
};

try {
  await request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'time-calls', version: '0' },
  });
  send({ method: 'notifications/initialized' });
  await call('open_clip', {}, 'open_clip, the first time');
  const [{ id: scene }] = JSON.parse(readFileSync(path.join(example, 'clip.json'), 'utf8')).scenes;
  for (let round = 0; round < ROUNDS; round++) {
    await call('open_clip');
    const { elements } = await call('read_scene', { scene });
    const { id: element } = elements.find((it) => it.text && !it.runs && !it.repeated);
    await call('set_text', { scene, element, text: `Words ${round}` });
    // The engine saves half a second after a change.
    await wait(450);
    for (const end = performance.now() + 250; performance.now() < end; await wait(5)) {
      await call('read_scene', { scene }, 'read_scene, during a save');
    }
  }
  for (const [name, all] of times) {
    all.sort((a, b) => a - b);
    const [middle, longest] = [all[all.length >> 1], all.at(-1)].map((ms) => ms.toFixed(1));
    console.log(`${name}: ${middle} ms, at most ${longest} ms (${all.length} calls)`);
  }
} finally {
  if (child.exitCode === null) {
    const gone = once(child, 'exit');
    child.stdin.end();
    child.kill();
    await gone;
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
