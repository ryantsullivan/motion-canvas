#!/usr/bin/env node
// @ts-check
/**
 * Puts the letters that a kit's fonts may lack into `letters/`: open fonts for the scripts of the world, for
 * symbols and for emoji, each in small files by the characters in them, so that a clip takes only what it needs.
 * They come from the npm registry at the versions below. Run it again after changing the list:
 *
 *   node scripts/build-letters.mjs
 */
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const V = '@fontsource-variable';
const S = '@fontsource';
/** In the order they are tried. Of Chinese, Japanese and Korean the engine picks the one that a clip is in. */
const FONTS = /** @type {const} */ ([
  [V, 'noto-sans'],
  ...[
    'arabic',
    'hebrew',
    'thai',
    'bengali',
    'gujarati',
    'gurmukhi',
    'kannada',
    'malayalam',
    'tamil',
    'telugu',
    'sinhala',
    'armenian',
    'georgian',
    'ethiopic',
    'khmer',
    'lao',
    'myanmar',
    'sc',
    'jp',
    'kr',
    'symbols',
  ].map((script) => [V, `noto-sans-${script}`]),
  [S, 'noto-sans-symbols-2'],
  [S, 'noto-sans-math'],
  // The other packages have emoji that a browser cannot draw.
  ['@infolektuell', 'noto-color-emoji'],
]);
/** What the first font has for all of them. */
const ALREADY = /^(latin|latin-ext|cyrillic|cyrillic-ext|greek|greek-ext|vietnamese)$/;

/** A file and its characters in a stylesheet. */
const RULE = /files\/(\w+)\.woff2[^}]*unicode-range: ([^;]+);/g;

const VERSIONS = join(
  fileURLToPath(new URL('..', import.meta.url)),
  'scripts/letters.versions.json',
);
const out = fileURLToPath(new URL('../letters/', import.meta.url));
/** @type {Record<string, string>} */
const versions = JSON.parse(readFileSync(VERSIONS, 'utf8'));
const aside = mkdtempSync(join(tmpdir(), 'letters-'));
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
const sheets = [];
let licences = '';
for (const [scope, name] of FONTS) {
  const whole = `${scope}/${name}`;
  const version = versions[whole];
  if (!version) throw new Error(`${whole} has no version in ${VERSIONS}.`);
  const packed = execFileSync('npm', ['pack', '--silent', `${whole}@${version}`], { cwd: aside });
  const folder = join(aside, name);
  mkdirSync(folder);
  execFileSync('tar', ['xzf', join(aside, packed.toString().trim()), '-C', folder]);
  const from = join(folder, 'package');
  licences += `${name}\n\n${readFileSync(join(from, 'LICENSE'), 'utf8').trim()}\n\n\n`;
  const fontsource = scope === V || scope === S;
  /** @type {Record<string, string>} */
  const ranges = fontsource
    ? JSON.parse(readFileSync(join(from, 'unicode.json'), 'utf8'))
    : Object.fromEntries(
        [...readFileSync(join(from, 'index.css'), 'utf8').matchAll(RULE)].map((rule) =>
          rule.slice(1),
        ),
      );
  for (const [key, range] of Object.entries(ranges)) {
    const part = key.replace(/[[\]]/g, '');
    if (name !== 'noto-sans' && name !== 'noto-sans-math' && ALREADY.test(part)) continue;
    const file = `${name}-${part}.woff2`;
    copyFileSync(
      join(
        from,
        'files',
        fontsource
          ? `${name}-${part}-${scope === V ? 'wght' : '400'}-normal.woff2`
          : `${part}.woff2`,
      ),
      join(out, file),
    );
    // The list for the signs of mathematics says only which Latin letters it has, so all of them are named here.
    const signs = 'U+2190-21FF,U+2200-22FF,U+2300-23FF,U+27C0-27EF,U+27F0-27FF,U+2900-2AFF';
    const has = (name === 'noto-sans-math' ? signs : range).split(/, */).map((one) => {
      const [first, last = first] = one.replace('U+', '').split('-');
      return [
        parseInt(/** @type {string} */ (first), 16),
        parseInt(/** @type {string} */ (last), 16),
      ];
    });
    sheets.push({ file, script: name.replace(/^noto-(sans-|color-)?/, ''), has });
  }
}
rmSync(aside, { recursive: true, force: true });
writeFileSync(join(out, 'letters.json'), `${JSON.stringify(sheets).replace(/\},/g, '},\n')}\n`);
writeFileSync(join(out, 'LICENSE'), licences.trimEnd() + '\n');
const bytes = sheets.reduce((sum, { file }) => sum + statSync(join(out, file)).size, 0);
console.log(`${sheets.length} files, ${(bytes / 1e6).toFixed(1)} MB`);
