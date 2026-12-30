#!/usr/bin/env node
// @ts-check
/**
 * Builds the module that finds a person in the camera's picture, for the blur of the background.
 *
 *   node scripts/build-person.mjs
 *
 * It needs the Rust target `wasm32-unknown-unknown`. The result, `canvas/src/person/person.wasm`, is
 * committed, so that nobody needs it to build the page. The model beside it, `person.onnx`, is Google's
 * selfie segmenter for landscape pictures (Apache-2.0), changed from TensorFlow Lite to ONNX with
 * the same weights.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const crate = path.join(root, 'canvas/person');
const target = 'wasm32-unknown-unknown';
execFileSync('cargo', ['build', '--release', '--locked', '--target', target], {
  cwd: crate,
  stdio: 'inherit',
  // Every browser of the last four years has these, and it is four times as slow without.
  env: { ...process.env, RUSTFLAGS: '-C target-feature=+simd128' },
});
const to = path.join(root, 'canvas/src/person/person.wasm');
copyFileSync(path.join(crate, 'target', target, 'release/person_mask.wasm'), to);
console.log(`canvas/src/person/person.wasm, ${Math.round(statSync(to).size / 1000)} KB`);
