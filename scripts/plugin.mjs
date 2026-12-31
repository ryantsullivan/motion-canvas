#!/usr/bin/env node
// @ts-check
/**
 * What is done for the plugin with the shared scripts of canvas-design.
 *
 *   node scripts/plugin.mjs evals [plugin-root]   check for free that the eval suite would load
 *   node scripts/plugin.mjs names [--stdin]       look for names that must stay out, from FORBIDDEN_TERMS
 *   node scripts/plugin.mjs notices               write THIRD-PARTY-NOTICES.txt
 *   node scripts/plugin.mjs notices --check       fail when it is out of date (CI)
 *   node scripts/plugin.mjs readme [--check]      whether the README was looked at since the plugin changed
 *   node scripts/plugin.mjs advisories            fail when a security notice is out for something built in
 *   node scripts/plugin.mjs check <folder>        install the assembled plugin with Claude Code, and use it
 *   node scripts/plugin.mjs publish <folder>      only for the release workflow
 *
 * The notices hold the licence of everything by others that the plugin or this repository has.
 *
 * The shared script in canvas-design finds what the engines and the page contain. Its own file cannot be used,
 * since it stops at a crate that comes without its licence and has none beside it, as those of swc. This adds
 * those, the models and word lists, and what is committed as built files, such as fonts. Run `pnpm install` first.
 */
import {
  cpSync,
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkAdvisories } from '../vendor/canvas-design/plugin/advisories.mjs';
import { run } from '../vendor/canvas-design/plugin/canvas.mjs';
import { runEvalCheck } from '../vendor/canvas-design/plugin/evals.mjs';
import { checkNames } from '../vendor/canvas-design/plugin/names.mjs';
import { crates, npm } from '../vendor/canvas-design/plugin/notices.mjs';

/** @import { Canvas } from '../vendor/canvas-design/plugin/canvas.mjs' */
/** @import { Package } from '../vendor/canvas-design/plugin/notices.mjs' */

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = join(repo, 'THIRD-PARTY-NOTICES.txt');
const RULE = `\n\n${'-'.repeat(96)}\n\n`;
const DESIGN = 'vendor/canvas-design';
const LOOK = `${DESIGN}/engine/crates/canvas-look/fonts`;

/** Packages in files that are built from outside the page: the renderers of the engine. */
const BUILT_IN = [{ from: DESIGN, names: ['linkedom', 'esbuild', 'react', 'react-dom'] }];

/** What is not a package, with the file that has its licence. */
const PARTS = [
  { what: 'Inter, in the engine', file: `${LOOK}/LICENSE-inter.txt` },
  { what: 'JetBrains Mono, in the engine', file: `${LOOK}/LICENSE-jetbrains-mono.txt` },
  { what: 'Noto Sans Symbols 2, in the engine', file: `${LOOK}/LICENSE-noto-sans-symbols-2.txt` },
  { what: 'Twemoji, in the engine', file: `${LOOK}/LICENSE-twemoji.txt` },
  {
    what: 'Geist and Geist Mono, in the starter kit',
    file: 'starter-kit/kit/fonts/geist-LICENSE.txt',
  },
  {
    what: 'Source Serif 4, in the starter kit',
    file: 'starter-kit/kit/fonts/source-serif-4-LICENSE.txt',
  },
  { what: 'The Noto fonts for other scripts, symbols and emoji', file: 'letters/LICENSE' },
  { what: 'The tokens of Whisper (OpenAI), in the engine', file: 'scripts/notices/whisper.txt' },
  {
    what: `The English pronunciations of misaki (hexgrad), in the engine, packed into another form
Selfie segmenter for landscape pictures (Google, MediaPipe), in the page, changed from TensorFlow Lite to ONNX`,
    file: 'scripts/notices/apache-2.0.txt',
  },
];

/** The licence of crates that come without it: a file here, or the package that has the same one. */
const WITHOUT = [
  { crate: /^swc_sourcemap$/, file: 'scripts/notices/swc-sourcemap.txt' },
  { crate: /^Inflector$/, file: 'scripts/notices/inflector.txt' },
  { crate: /^selectors$/, like: 'cssparser' },
  { crate: /^lightningcss-derive$/, like: 'lightningcss' },
  {
    crate: /^(swc_.+|bytes-str|from_variant|better_scoped_tls|ast_node|string_enum|par-core)$/,
    file: 'scripts/notices/swc.txt',
  },
];
/** What the compilers themselves link in, which canvas-design keeps by hand. */
const COMPILERS = ['rust.txt', 'musl.txt', 'mingw.txt'];
/** What is built, from which folder and for what. */
const BUILDS = [
  { from: repo, crate: 'motion-canvas', target: 'x86_64-unknown-linux-musl' },
  { from: repo, crate: 'motion-canvas', target: 'x86_64-pc-windows-gnu' },
  { from: join(repo, 'canvas/person'), crate: 'person-mask', target: 'wasm32-unknown-unknown' },
];
const LICENCE = /^(licen[cs]e|copying|copyright|notice|unlicense)/i;

/**
 * The folder of a package, as Node finds it from another.
 * @param {string} name
 * @param {string} from
 */
function folderOf(name, from) {
  for (let dir = from; ; dir = dirname(dir)) {
    const at = join(dir, 'node_modules', name);
    if (existsSync(at)) return realpathSync(at);
    if (dir === dirname(dir)) throw new Error(`${name}, used by ${from}, is not installed`);
  }
}

/** The packages of {@link BUILT_IN} and all they depend on. */
function builtIn() {
  /** @type {Map<string, Package>} */
  const found = new Map();
  /** @type {(name: string, from: string) => void} */
  const visit = (name, from) => {
    const dir = folderOf(name, from);
    if (found.has(dir)) return;
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const author = manifest.author?.name ?? manifest.author;
    found.set(dir, {
      name: manifest.name,
      version: manifest.version,
      licence: manifest.license ?? 'see below',
      authors: author ? [author] : [],
      dir,
    });
    const optional = Object.keys(manifest.peerDependenciesMeta ?? {});
    const needs = [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.peerDependencies ?? {}).filter((peer) => !optional.includes(peer)),
    ];
    for (const next of needs) if (!next.startsWith('@types/')) visit(next, dir);
  };
  for (const { from, names } of BUILT_IN) for (const name of names) visit(name, join(repo, from));
  return [...found.values()];
}

/** @param {string} path */
const read = (path) =>
  readFileSync(path, 'utf8')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/^\n+|\n+$/g, '');

/** The licence files of a package. Vite's goes on to list its own tools, which are not in the page. @param {string} dir */
const filesOf = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter(({ name }) => LICENCE.test(name) && !/\.(html|rs|js)$/i.test(name))
    // Some have a folder of them.
    .flatMap((at) =>
      at.isDirectory()
        ? readdirSync(join(dir, at.name)).map((file) => join(at.name, file))
        : [at.name],
    )
    .sort()
    .map((file) => ({
      file,
      text: read(join(dir, file)).split('\n# Licenses of bundled dependencies')[0] ?? '',
    }));

/**
 * @param {Package} p
 * @param {Package[]} all
 */
function licenceOf(p, all) {
  const own = filesOf(p.dir);
  // MIT is taken where it is one of several. Files that name other people's work stay.
  const mit = !/ AND /.test(p.licence) && /\bMIT\b(?!-)/.test(p.licence);
  const taken =
    mit && own.some(({ file }) => /mit/i.test(file))
      ? own.filter(({ file }) => /mit|notice|copyright|third.?party/i.test(file))
      : own;
  if (taken.length > 0) return taken.map(({ text }) => text).join('\n\n');
  const known = WITHOUT.find(({ crate }) => crate.test(p.name));
  if (known?.file) return read(join(repo, known.file));
  const like = known && all.find(({ name }) => name === known.like);
  if (like) return licenceOf(like, all);
  if (!mit) {
    throw new Error(
      `${p.name} ${p.version} (${p.licence}) has no licence file. Add it to WITHOUT.`,
    );
  }
  const by = p.authors.map((author) => author.replace(/\s*<[^>]*>/, '')).join(', ');
  const [, terms] = read(join(repo, 'scripts/notices/mit.txt')).split(/^Copyright .*\n+/m);
  return `MIT License\n\nCopyright (c) ${by || `the ${p.name} authors`}\n\n${terms}`;
}

const INTRO = `Third-party notices

motion-canvas includes the software, fonts, models and word lists below, each part under its own license. This file is
written by scripts/plugin.mjs. Where a part may be used under one of several licenses, MIT is taken, or
else any but the GPL. The parts under the Mozilla Public License 2.0 are used unchanged. Their source is at
https://crates.io/crates/<name>/<version>.
The emoji of Twemoji are used in the form of a font, under CC BY 4.0.`;

export function notices() {
  const all = [
    ...BUILDS.flatMap(({ from, crate, target }) => crates(from, crate, target)),
    ...npm(join(repo, 'canvas')),
    ...builtIn(),
  ];
  /** @type {Map<string, Set<string>>} */
  const byText = new Map();
  for (const p of all) {
    const text = licenceOf(p, all);
    const names = byText.get(text) ?? new Set();
    byText.set(text, names.add(`${p.name} ${p.version} (${p.licence})`));
  }
  const packages = [...byText]
    .map(([text, names]) => `${[...names].sort().join('\n')}\n\n${text}`)
    .sort((a, b) => (a < b ? -1 : 1));
  const parts = PARTS.map(({ what, file }) => `${what}\n\n${read(join(repo, file))}`);
  const compilers = COMPILERS.map((file) => read(join(repo, DESIGN, 'plugin/notices', file)));
  return [INTRO, ...packages, ...parts, ...compilers].join(RULE) + '\n';
}

/** What the shared scripts have to know of this plugin. @type {Canvas} */
export const canvas = {
  repo,
  name: 'motion-canvas',
  needs: ['LICENSE', 'starter-kit/kit/kit.json', 'templates/templates.json', 'letters/LICENSE'],
  builds: BUILDS.filter(({ from }) => from === repo).map(({ crate, target }) => [crate, target]),
  check: {
    // A clip in which a comment waits for the AI.
    prepare: (project) =>
      cpSync(join(repo, 'examples/in-review'), join(project, 'clips/in-review'), {
        recursive: true,
      }),
    says: /get_feedback returns what they say/,
    // The notes are in the project, which is beside the home folder. Their names begin with the process.
    listeners: (home) => {
      const notes = join(dirname(home), 'project/.motion-canvas/listeners');
      const files = existsSync(notes) ? readdirSync(notes) : [];
      return files.filter((file) => file.endsWith('.json')).map((file) => parseInt(file, 10));
    },
    use: async ({ engine, project, expect }) => {
      const clip = { path: 'clips/check' };
      await engine.call('new_clip', { ...clip, title: 'Check', template: 'animated-chart' });
      const { link } = await engine.call('open_clip', clip);
      const page = await fetch(link);
      const has = page.ok && /<script[^>]+src=/.test(await page.text());
      expect(has, 'the installed engine serves the canvas page');
      const [{ id: scene }] = JSON.parse(
        readFileSync(join(project, clip.path, 'clip.json'), 'utf8'),
      ).scenes;
      const { content } = await engine.ask('tools/call', {
        name: 'look',
        arguments: { ...clip, scene },
      });
      const drawn = content.some((/** @type {{ type: string }} */ part) => part.type === 'image');
      expect(drawn, 'it draws a frame');
      await engine.call('export', { ...clip, format: 'html' });
      const built = join(project, clip.path, 'build');
      const made = readdirSync(built).find((file) => file.endsWith('.html'));
      expect(made && statSync(join(built, made)).size > 10_000, 'it exports a web page');
    },
  },
};

/** Security notices for the engines and the page, and for what finds a person in a picture. */
async function advisories() {
  const engines = await checkAdvisories(canvas);
  const person = BUILDS.filter(({ from }) => from !== repo);
  let others = true;
  for (const { from, crate, target } of person) {
    const one = { ...canvas, repo: from, page: '..', builds: [[crate, target]] };
    others = (await checkAdvisories(/** @type {Canvas} */ (one))) && others;
  }
  return engines && others;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [script, ...args] = process.argv.slice(2);
  if (script === 'evals') process.exit(runEvalCheck(resolve(args[0] ?? repo)) ? 0 : 1);
  if (script === 'names') process.exit(checkNames(repo, args) ? 0 : 1);
  if (script === 'advisories') process.exit((await advisories()) ? 0 : 1);
  if (['readme', 'check', 'publish'].includes(script ?? '')) {
    await run(canvas);
    process.exit();
  }
  if (script !== 'notices') {
    console.error(
      'Say what to do: evals, names, notices, readme, advisories, check or publish. The top of this file explains them.',
    );
    process.exit(1);
  }
  const text = notices();
  if (!args.includes('--check')) {
    writeFileSync(FILE, text);
    console.log(`Wrote THIRD-PARTY-NOTICES.txt (${Math.round(text.length / 1024)} KB)`);
  } else if (!existsSync(FILE) || readFileSync(FILE, 'utf8') !== text) {
    console.error('THIRD-PARTY-NOTICES.txt is out of date. Run: node scripts/plugin.mjs notices');
    process.exit(1);
  }
}
