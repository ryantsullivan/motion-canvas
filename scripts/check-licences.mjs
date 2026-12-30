#!/usr/bin/env node
// @ts-check
/**
 * Keeps every dependency under a licence that lets this plugin ship, and lists them in
 * docs/LICENCES.md.
 *
 *   node scripts/check-licences.mjs          fail on a licence that is not allowed, or a stale list
 *   node scripts/check-licences.mjs --write  write the list
 *
 * It reads what cargo links into the release binary, and every JavaScript package that is installed.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIST = 'docs/LICENCES.md';
const TARGETS = ['x86_64-unknown-linux-musl', 'x86_64-pc-windows-gnu'];

/**
 * Licences that allow shipping in a plugin. MPL-2.0 asks only that changed files stay open, and OFL-1.1
 * that fonts keep their licence.
 */
const ALLOWED = new Set([
  '0BSD',
  'Apache-2.0',
  'Apache-2.0 WITH LLVM-exception',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'BlueOak-1.0.0',
  'BSL-1.0',
  'CC0-1.0',
  'IJG',
  'ISC',
  'MIT',
  'MIT-0',
  'MPL-2.0',
  'OFL-1.1',
  'Python-2.0',
  'Unicode-3.0',
  'Unlicense',
  'Zlib',
]);

/** Data that a build tool reads, and that never reaches the plugin. */
const TOOLS = new Set(['caniuse-lite CC-BY-4.0']);

/** Packages whose own terms rule them out, whatever their manifest says. */
const BANNED = [/^gsap$/, /^@gsap\//, /^remotion$/, /^@remotion\//, /^@theatre\/studio$/];

/**
 * Whether an SPDX expression can be met with allowed licences only: one side of an OR, both of an AND.
 * @param {string | null | undefined} expression
 */
export function allowed(expression) {
  if (!expression) return false;
  // Older manifests write `MIT/Apache-2.0` for a choice.
  const tokens = expression.replace(/\//g, ' OR ').match(/\(|\)|[^\s()]+/g) ?? [];
  let at = 0;
  /** @returns {boolean} */
  const one = () => {
    if (tokens[at] === '(') {
      at++;
      const inside = or();
      if (tokens[at++] !== ')') throw new Error('unclosed');
      return inside;
    }
    let name = tokens[at++] ?? '';
    if (tokens[at] === 'WITH') {
      name += ` WITH ${tokens[at + 1]}`;
      at += 2;
    }
    return ALLOWED.has(name);
  };
  const and = () => {
    let ok = one();
    while (tokens[at] === 'AND') {
      at++;
      ok = one() && ok;
    }
    return ok;
  };
  const or = () => {
    let ok = and();
    while (tokens[at] === 'OR') {
      at++;
      ok = and() || ok;
    }
    return ok;
  };
  try {
    return or() && at === tokens.length;
  } catch {
    return false;
  }
}

/** @typedef {{ name: string, licence: string }} Package */

/** @param {Package[]} packages */
export function problems(packages) {
  return packages.flatMap(({ name, licence }) => {
    if (BANNED.some((re) => re.test(name))) return [`${name}: its terms rule it out here`];
    return allowed(licence) ? [] : [`${name}: the licence "${licence}" is not on the allowed list`];
  });
}

/** @param {Package[]} packages */
function table(packages) {
  const rows = new Map(packages.map((p) => [`${p.name} ${p.licence}`, p]));
  const cells = [...rows.values()].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : a.licence < b.licence ? -1 : 1,
  );
  const all = [{ name: 'Package', licence: 'Licence' }, ...cells];
  const wide = (/** @type {'name' | 'licence'} */ key) =>
    Math.max(...all.map((p) => p[key].length));
  const [n, l] = [wide('name'), wide('licence')];
  const line = (/** @type {Package} */ p) => `| ${p.name.padEnd(n)} | ${p.licence.padEnd(l)} |`;
  const [head, ...body] = all.map(line);
  return [head, `| ${'-'.repeat(n)} | ${'-'.repeat(l)} |`, ...body].join('\n');
}

/**
 * What cargo links for some targets.
 * @param {string} folder
 * @param {string[]} targets
 * @returns {Package[]}
 */
function crates(folder, targets) {
  const json = execFileSync(
    'cargo',
    [
      ...['metadata', '--locked', '--format-version', '1'],
      ...targets.flatMap((target) => ['--filter-platform', target]),
    ],
    { cwd: path.join(root, folder), encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
  );
  const { packages, resolve } = JSON.parse(json);
  const used = new Set(resolve.nodes.map((/** @type {{ id: string }} */ n) => n.id));
  // One without a source is ours or the vendored engine's, but for the copies of other people's crates
  // that the engine keeps with fixes.
  const patches = path.join(root, 'vendor/canvas-design/engine/patches') + path.sep;
  return packages
    .filter(
      (/** @type {any} */ p) => (p.source || p.manifest_path.startsWith(patches)) && used.has(p.id),
    )
    .map((/** @type {any} */ p) => ({
      name: p.name,
      licence: p.license ?? `file ${p.license_file ?? 'missing'}`,
    }));
}

/**
 * The installed JavaScript packages.
 * @param {string[]} args
 * @returns {Package[]}
 */
function scripts(...args) {
  const text = execFileSync('pnpm', ['licenses', 'list', '--json', ...args], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  // With nothing to list it says so in words.
  if (!text.trim().startsWith('{')) return [];
  return Object.entries(JSON.parse(text)).flatMap(([licence, list]) =>
    /** @type {any[]} */ (list).map(({ name }) => ({ name, licence })),
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const linked = crates('.', TARGETS);
  const person = crates('canvas/person', ['wasm32-unknown-unknown']);
  const shipped = scripts('--prod');
  const tools = scripts().filter(
    ({ name, licence }) =>
      !TOOLS.has(`${name} ${licence}`) || shipped.some((other) => other.name === name),
  );
  const found = problems([...linked, ...person, ...shipped, ...tools]);
  const list = `# Licences

What the plugin is built from, and under which licence. \`node scripts/check-licences.mjs --write\`
writes this list, and CI fails when it is out of date or names a licence that is not allowed.

The fonts of the starter kit are under the SIL Open Font License, which is beside them in
\`starter-kit/kit/fonts/\`. ffmpeg and Chromium are not part of the plugin.

## Models and word lists

| What                                                  | Licence    | Where it is                               |
| ----------------------------------------------------- | ---------- | ----------------------------------------- |
| Selfie segmenter, landscape (Google), changed to ONNX | Apache-2.0 | In the page, \`canvas/src/person/\`         |
| The tokens of Whisper (OpenAI)                        | MIT        | In the engine, \`crates/clip-speech/data/\` |
| The English pronunciations of misaki (hexgrad)        | Apache-2.0 | In the engine, \`crates/clip-speech/data/\` |
| Whisper base and small (OpenAI), as ONNX              | MIT        | Downloaded only when the person agrees    |
| Kokoro 82M and its voices (hexgrad), as ONNX          | Apache-2.0 | Downloaded only when the person agrees    |

## In the engine

${table(linked)}

## In what finds a person in the camera's picture

${table(person)}
${shipped.length ? `\n## In the canvas page\n\n${table(shipped)}\n` : ''}`;
  const file = path.join(root, LIST);
  if (process.argv.includes('--write')) writeFileSync(file, list);
  else if (readFileSync(file, 'utf8') !== list) {
    found.push(`${LIST}: out of date. Run \`node scripts/check-licences.mjs --write\``);
  }
  if (found.length) {
    console.error(found.join('\n'));
    process.exit(1);
  }
  console.log(`${linked.length} crates and ${shipped.length} shipped packages are allowed.`);
}
