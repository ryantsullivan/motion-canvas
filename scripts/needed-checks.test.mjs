import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GATE, READY, needed, onlyWords } from './needed-checks.mjs';

test('slow checks wait until a pull request is ready', () => {
  const now = { ready: false, current: true, changed: null };
  assert.deepEqual(needed(now), { quick: 'run', slow: 'wait' });
  assert.deepEqual(needed({ ...now, ready: true }), { quick: 'run', slow: 'run' });
});

test('one that is ready has everything of main first', () => {
  assert.throws(() => needed({ ready: true, current: false, changed: [] }), /Merge main/);
  // What passed did so without the newest of main.
  const early = needed({ ready: false, current: false, changed: [] });
  assert.deepEqual(early, { quick: 'run', slow: 'wait' });
});

test('what has passed is not checked again', () => {
  const now = { ready: true, current: true };
  assert.deepEqual(needed({ ...now, changed: [] }), { quick: 'skip', slow: 'passed' });
  const words = ['site/site.json', 'docs/PLAN.md', 'README.md', 'assets/readme/dark.png'];
  assert.deepEqual(needed({ ...now, changed: words }), { quick: 'run', slow: 'passed' });
});

test('only what people read counts as words', () => {
  for (const file of [
    'skills/new/SKILL.md',
    'assets/icon.png',
    'canvas/README.md',
    'crates/docs/a.rs',
    '.github/workflows/ci.yml',
  ])
    assert.ok(!onlyWords(['docs/PLAN.md', file]), file);
});

test('the workflow has the last job by the name that is looked for', () => {
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.ok(ci.includes(`name: ${GATE}\n`) && ci.includes(`"${READY}"`));
});
