// The free check of the eval suite, which canvases share: the suite here passes, and it catches each kind of
// mistake in the skills here.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkEvals } from '../vendor/canvas-design/plugin/evals.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The problems found in a copy of the suite after `change` has edited one of its files.
 * @param {import('node:test').TestContext} t
 * @param {string} file
 * @param {(text: string) => string} change
 */
function problemsAfter(t, file, change) {
  const copy = mkdtempSync(path.join(tmpdir(), 'motion-canvas-evals-'));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  for (const dir of ['skills', 'evals', '.claude-plugin']) {
    cpSync(path.join(root, dir), path.join(copy, dir), { recursive: true });
  }
  const before = readFileSync(path.join(copy, file), 'utf8');
  const after = change(before);
  assert.notEqual(after, before, `${file} did not change, so the test proves nothing`);
  writeFileSync(path.join(copy, file), after);
  return checkEvals(copy).problems.join('\n');
}

test('the suite passes', () => {
  const { problems, stats } = checkEvals(root);
  assert.deepEqual(problems, []);
  assert.ok(stats.cases >= 7);
});

test('a skill cannot name a tool that the engine does not have', (t) => {
  const file = 'skills/motion-canvas/SKILL.md';
  assert.match(
    problemsAfter(t, file, (s) => `${s}\nUse \`make_posters {path}\`.\n`),
    /names the tool "make_posters"/,
  );
});

test('a skill cannot offer a command that does not exist', (t) => {
  const file = 'skills/motion-canvas/SKILL.md';
  assert.match(
    problemsAfter(t, file, (s) => `${s}\nTry /motion-canvas:posters.\n`),
    /offers \/motion-canvas:posters/,
  );
});

test('a full tool name must exist too', (t) => {
  const file = 'skills/new/SKILL.md';
  assert.match(
    problemsAfter(t, file, (s) => `${s}\nmcp__plugin_motion-canvas_engine__stare\n`),
    /engine__stare, which is not in/,
  );
});

test('a mock cannot answer with an argument the tool does not take', (t) => {
  const file = 'evals/mocks/engine/edit_clip.md';
  assert.match(
    problemsAfter(t, file, (s) => `${s}{{input.zoom}}\n`),
    /zoom.* is not an argument of edit_clip/,
  );
});

test('a grader with a broken pattern is caught', (t) => {
  const file = 'evals/one-figure-changes/graders/set-the-cell.md';
  assert.match(
    problemsAfter(t, file, (s) => s.replace('"set', '("set')),
    /input_match does not compile/,
  );
});
