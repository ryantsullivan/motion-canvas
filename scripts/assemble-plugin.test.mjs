import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  ENGINE,
  ENGINE_WINDOWS,
  START,
  assemble,
  checkTree,
  namesFolders,
} from './assemble-plugin.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const work = mkdtempSync(join(tmpdir(), 'motion-canvas-'));
after(() => rmSync(work, { recursive: true, force: true }));

test('assembles a tree without problems, and again over itself', () => {
  const out = join(work, 'plugin');
  assert.deepEqual(assemble(repo, out), []);
  assert.deepEqual(assemble(repo, out, { build: '57' }), []);
  const manifest = JSON.parse(readFileSync(join(out, '.claude-plugin/plugin.json'), 'utf8'));
  assert.match(manifest.version, /^\d+\.\d+\.57$/);
});

test('never empties a folder of something else', () => {
  const out = join(work, 'papers');
  mkdirSync(out);
  writeFileSync(join(out, 'letter.txt'), 'Dear Sam');
  assert.throws(() => assemble(repo, out), /Refusing to empty/);
});

test('reports what is named or needed but not shipped', () => {
  const out = join(work, 'broken');
  assemble(repo, out);
  rmSync(join(out, 'assets'), { recursive: true });
  rmSync(join(out, 'starter-kit'), { recursive: true });
  rmSync(join(out, 'templates/explainer'), { recursive: true });
  writeFileSync(join(out, '.mcp.json'), '{');
  const problems = checkTree(out);
  for (const problem of [
    'starter-kit/kit/kit.json: missing',
    'templates/explainer/clip.json: missing',
    './assets/icon.png: the icon the manifest names is not shipped',
    '.mcp.json: missing, not valid JSON, or without a server',
  ]) {
    assert.ok(problems.includes(problem), `${problem} is not in ${problems.join('\n')}`);
  }
});

test('ships an engine for each system', () => {
  const out = join(work, 'engines');
  const [linux, windows] = [join(work, 'engine'), join(work, 'engine.exe')];
  writeFileSync(linux, 'linux');
  writeFileSync(windows, 'windows');
  const problems = assemble(repo, out, { requireBuilt: true, engines: [linux] });
  assert.ok(problems.includes(`${ENGINE_WINDOWS}: the engine is missing`));
  assemble(repo, out, { engines: [windows, linux] });
  assert.equal(readFileSync(join(out, ENGINE), 'utf8'), 'linux');
  assert.equal(readFileSync(join(out, ENGINE_WINDOWS), 'utf8'), 'windows');
  assert.match(readFileSync(join(out, START), 'utf8'), /^#!\/bin\/sh/);
});

test('notices the folders of the machine that built an engine', () => {
  assert.ok(namesFolders(Buffer.from('panicked at /home/runner/.cargo/registry/src/a.rs')));
  assert.ok(namesFolders(Buffer.from(`panicked at ${join(homedir(), 'motion-canvas/a.rs')}`)));
  assert.ok(!namesFolders(Buffer.from('panicked at cargo/registry/src/a.rs /api/home/ask')));
  assert.ok(!namesFolders(Buffer.from('The module is not linked.cargo/registry/src/a.rs')));
});
