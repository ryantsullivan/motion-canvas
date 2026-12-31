import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// The check is shared, and one that finds nothing looks as if all is well. So made-up names are planted here, with
// a list like that of the secret, which holds hashes.
const script = fileURLToPath(new URL('../vendor/canvas-design/plugin/names.mjs', import.meta.url));
const sha = (/** @type {string} */ name) => createHash('sha256').update(name).digest('hex');
const hashes = `${sha('acme')}\r\n${sha('blue harbor')}\r\n`;

/** @param {string[]} args @param {string} list @param {string} [input] */
function run(args, list, input = '') {
  const env = { ...process.env, FORBIDDEN_TERMS: list };
  delete env.GITHUB_ACTIONS;
  const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], {
    env,
    input,
    encoding: 'utf8',
  });
  return { status, said: stdout + stderr };
}

test('finds planted names in commit messages from a list of hashes', () => {
  for (const text of ['Acme', 'acmeButton', 'ACMEButton', 'acme2', 'my_acme-kit', 'BlueHarbor']) {
    const { status, said } = run(['--stdin'], hashes, `one\n${text}\n`);
    assert.equal(status, 1, text);
    assert.match(said, /stdin:2 /, text);
  }
  assert.match(run(['--stdin'], hashes, 'the blue\nharbor kit').said, /stdin:1 /);
  assert.equal(run(['--stdin'], hashes, 'acmeology, a blue boat in a harbor').status, 0);
});

test('finds planted names in files and in their paths', () => {
  const repo = mkdtempSync(join(tmpdir(), 'names-'));
  try {
    mkdirSync(join(repo, 'docs'));
    writeFileSync(join(repo, 'docs/fine.md'), 'Nothing here.\nOnly Blue Harbor.\n');
    writeFileSync(join(repo, 'acme-plan.md'), 'Fine.\n');
    execFileSync('git', ['init', '-q'], { cwd: repo });
    execFileSync('git', ['add', '.'], { cwd: repo });
    const { status, said } = run([repo], hashes);
    assert.equal(status, 1);
    assert.match(said, /docs\/fine\.md:2 /);
    assert.match(said, /tracked file 1: its path/);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('refuses a list with a broken hash', () => {
  for (const list of [`${sha('acme')} ${sha('blue harbor')}`, sha('acme').slice(0, 60)]) {
    assert.equal(run(['--stdin'], list, 'Acme').status, 1);
    assert.match(run(['--stdin'], list, 'Acme').said, /neither one name nor one SHA-256/);
  }
});
