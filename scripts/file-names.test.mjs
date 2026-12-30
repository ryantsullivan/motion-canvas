// Windows does not tell `Rows.tsx` from `rows.ts` when code imports either without its ending, so a page with
// both builds on Linux only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

test('no two files differ only in upper and lower case', () => {
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0');
  const known = new Map();
  const alike = [];
  for (const file of files) {
    const name = file.replace(/(\.d)?\.[cm]?[jt]sx?$/, '');
    const had = known.get(name.toLowerCase());
    if (had && had !== name) alike.push(`${had} and ${name}`);
    known.set(name.toLowerCase(), name);
  }
  assert.deepEqual(alike, []);
});
