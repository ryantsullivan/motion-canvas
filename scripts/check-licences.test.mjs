import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allowed, problems } from './check-licences.mjs';

test('reads licence expressions', () => {
  for (const ok of [
    'MIT',
    'MIT/Apache-2.0',
    'GPL-3.0 OR MIT',
    '(MIT OR Apache-2.0) AND Unicode-3.0',
    'Apache-2.0 WITH LLVM-exception',
  ]) {
    assert.equal(allowed(ok), true, ok);
  }
  for (const no of [
    'GPL-3.0',
    'MIT AND AGPL-3.0',
    '(MIT OR GPL-2.0) AND GPL-2.0',
    'SEE LICENSE IN LICENSE.md',
    '(MIT',
    '',
    null,
  ]) {
    assert.equal(allowed(no), false, String(no));
  }
});

test('names what rules a package out', () => {
  assert.deepEqual(
    problems([
      { name: 'fine', licence: 'MIT' },
      { name: '@remotion/player', licence: 'MIT' },
      { name: 'odd', licence: 'Custom' },
    ]),
    [
      '@remotion/player: its terms rule it out here',
      'odd: the licence "Custom" is not on the allowed list',
    ],
  );
});
