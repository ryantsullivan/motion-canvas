#!/usr/bin/env node
// @ts-check
/**
 * Assembles the installable plugin tree: the plugin files from the repo root plus the built engine for
 * Linux and for Windows (`scripts/motion-canvas-engine-linux` and `scripts/motion-canvas-engine.exe`) and canvas page (`web/`),
 * and nothing a developer needs (sources, tests, CLAUDE.md, node_modules, vendor). CI validates this tree with
 * `claude plugin validate --strict`.
 *
 *   node scripts/assemble-plugin.mjs [--out out/plugin] [--engine <binary>]... [--web <dir>]
 *                                    [--require-built] [--build <n>]
 *
 * `--engine` can be given twice, once for each system. A name that ends with `.exe` is for Windows.
 *
 * `--build` sets the patch number of the manifest version to the release build number (`0.1.0`
 * becomes `0.1.57`), so each release compares as newer and installs update.
 */
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** What ships, relative to the repo root. Directories are copied whole, minus {@link EXCLUDE}. */
export const SHIPPED = [
  '.claude-plugin',
  '.mcp.json',
  'assets',
  'skills',
  'agents',
  'hooks',
  'starter-kit/kit',
  'templates',
  'letters',
  'evals',
  'README.md',
  'LICENSE',
  'THIRD-PARTY-NOTICES.txt',
];

/**
 * Where the built engines and canvas page go in the plugin. Never a top-level bin/. The plugin starts
 * `START` on every system, a few lines of shell that all canvases share. Windows runs only programs with an
 * extension, and starts the `.exe` beside it instead.
 */
export const START = 'scripts/motion-canvas-engine';
export const ENGINE = `${START}-linux`;
export const ENGINE_WINDOWS = `${START}.exe`;
export const WEB = 'web';
/** Paths inside shipped folders that stay behind. */
export const EXCLUDE = [/^hooks\/test(\/|$)/, /^evals\/results(\/|$)/, /(^|\/)\.DS_Store$/];

/** A single shipped file larger than this is a mistake (the static engine is tens of MB at most). */
const MAX_FILE_BYTES = 100 * 1024 * 1024;

/**
 * Copies the plugin into `out` and returns the problems found in the result (empty when it is fine).
 * @param {string} repo
 * @param {string} out
 * @param {{ requireBuilt?: boolean, build?: string, engines?: string[], web?: string }} [options]
 * @returns {string[]}
 */
export function assemble(repo, out, options = {}) {
  // The output folder is emptied first, so it must be outside the repo or under its out/ folder.
  const fromOut = relative(out, repo);
  const fromRepo = relative(repo, out);
  const holdsRepo = fromOut === '' || (!fromOut.startsWith('..') && !isAbsolute(fromOut));
  const inRepo = !fromRepo.startsWith('..') && !isAbsolute(fromRepo);
  if (holdsRepo || (inRepo && !/^out([\\/]|$)/.test(fromRepo))) {
    throw new Error(
      `Refusing to assemble into ${out}: use a folder under out/ or outside the repo.`,
    );
  }
  // Outside the repo, replace only an earlier plugin tree, never a folder of something else.
  if (
    !inRepo &&
    existsSync(out) &&
    readdirSync(out).length > 0 &&
    (existsSync(join(out, '.git')) ||
      readJson(join(out, '.claude-plugin/plugin.json'))?.name !== 'motion-canvas')
  ) {
    throw new Error(`Refusing to empty ${out}: it is not a plugin tree this script made.`);
  }
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const entry of SHIPPED) {
    const from = join(repo, entry);
    if (!existsSync(from)) continue;
    cpSync(from, join(out, entry), {
      recursive: true,
      filter: (source) => {
        const rel = relative(repo, source).split('\\').join('/');
        return !EXCLUDE.some((pattern) => pattern.test(rel));
      },
    });
  }
  mkdirSync(join(out, dirname(START)), { recursive: true });
  cpSync(join(repo, 'vendor/canvas-design/plugin/engine.sh'), join(out, START));
  chmodSync(join(out, START), 0o755);
  const readme = join(out, 'README.md');
  if (existsSync(readme)) {
    // What only developers need stays in the source.
    const text = readFileSync(readme, 'utf8');
    const mine = /\n*<!-- source-only -->[\s\S]*?<!-- \/source-only -->\n*/g;
    writeFileSync(readme, text.replace(mine, '\n\n'));
  }
  for (const engine of options.engines ?? []) {
    const to = join(out, engine.endsWith('.exe') ? ENGINE_WINDOWS : ENGINE);
    cpSync(engine, to);
    chmodSync(to, 0o755);
  }
  // Git for Windows would otherwise change the ends of lines in every text file as it installs this.
  writeFileSync(join(out, '.gitattributes'), '* -text\n');
  if (options.web) cpSync(options.web, join(out, WEB), { recursive: true });
  if (options.build) stampVersion(out, options.build);
  return checkTree(out, options);
}

/**
 * @param {string} out
 * @param {string} build
 */
function stampVersion(out, build) {
  if (!/^\d+$/.test(build)) throw new Error(`Bad build number "${build}"`);
  const path = join(out, '.claude-plugin/plugin.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  const [major = '0', minor = '0'] = String(manifest.version ?? '0.0.0').split(/[.+-]/);
  manifest.version = `${major}.${minor}.${build}`;
  writeFileSync(path, JSON.stringify(manifest, null, 2) + '\n');
}

/**
 * Whether a built program holds the paths of the machine that built it, which can have a person's name in them. The
 * compiler leaves them out with `--remap-path-prefix`, as CI does.
 * @param {Buffer} program
 */
export function namesFolders(program) {
  const home = homedir();
  // With what stands before it, since a message that ends with a full stop can lie right before `cargo/registry`.
  const paths = ['/.cargo/', '\\.cargo\\', '/home/runner/', `${home}/`, `${home}\\`];
  return paths.some((path) => program.includes(path));
}

/**
 * Checks an assembled tree: no node_modules, links or oversized files, no top-level bin/, no network
 * host but that of the speech models, and every file the MCP config and hooks run is present.
 * @param {string} root
 * @param {{ requireBuilt?: boolean }} [options]
 * @returns {string[]}
 */
export function checkTree(root, options = {}) {
  const problems = [];
  for (const file of walk(root)) {
    const rel = relative(root, file).split('\\').join('/');
    const stat = lstatSync(file);
    if (rel.split('/').includes('node_modules'))
      problems.push(`${rel}: node_modules must not ship`);
    else if (stat.isSymbolicLink()) problems.push(`${rel}: symbolic links do not survive install`);
    else if (stat.size > MAX_FILE_BYTES) problems.push(`${rel}: ${stat.size} bytes is too large`);
  }
  if (existsSync(join(root, 'bin'))) problems.push('bin/: a top-level bin/ folder is not allowed');
  if (!existsSync(join(root, 'starter-kit/kit/kit.json'))) {
    problems.push('starter-kit/kit/kit.json: missing');
  }
  const templates = readJson(join(root, 'templates/templates.json'))?.templates;
  if (!templates?.length) problems.push('templates/templates.json: missing or empty');
  for (const { id } of templates ?? []) {
    if (!existsSync(join(root, 'templates', id, 'clip.json'))) {
      problems.push(`templates/${id}/clip.json: missing`);
    }
  }
  for (const engine of options.requireBuilt ? [ENGINE, ENGINE_WINDOWS] : []) {
    if (!existsSync(join(root, engine))) problems.push(`${engine}: the engine is missing`);
    else if (namesFolders(readFileSync(join(root, engine)))) {
      problems.push(`${engine}: names folders of the machine that built it`);
    }
  }
  if (options.requireBuilt && !existsSync(join(root, WEB, 'index.html'))) {
    problems.push(`${WEB}/index.html: the canvas page is missing`);
  }

  const readme = join(root, 'README.md');
  if (existsSync(readme)) {
    const text = readFileSync(readme, 'utf8');
    for (const [, target] of text.matchAll(/(?:\]\(|src=")(?!https?:|#)([^)#"]+)/g)) {
      if (!existsSync(join(root, target)))
        problems.push(`${target}: the README leads there but it is not shipped`);
    }
  }

  const manifest = readJson(join(root, '.claude-plugin/plugin.json'));
  if (!manifest) problems.push('.claude-plugin/plugin.json: missing or not valid JSON');
  else if (JSON.stringify(manifest.network?.hosts) !== '["huggingface.co"]') {
    // Only a speech model is ever fetched, from there, and only after the person agreed.
    problems.push('.claude-plugin/plugin.json: network.hosts must name huggingface.co alone');
  }
  if (manifest?.icon && !existsSync(join(root, manifest.icon))) {
    problems.push(`${manifest.icon}: the icon the manifest names is not shipped`);
  }

  /** @type {string[]} */
  const runs = [];
  const mcp = readJson(join(root, '.mcp.json'));
  if (!Object.keys(mcp?.mcpServers ?? {}).length) {
    problems.push('.mcp.json: missing, not valid JSON, or without a server');
  }
  for (const server of Object.values(mcp?.mcpServers ?? {})) {
    runs.push(server.command, ...(server.args ?? []));
  }
  const hooks = readJson(join(root, 'hooks/hooks.json'));
  if (!hooks && existsSync(join(root, 'hooks/hooks.json'))) {
    problems.push('hooks/hooks.json: not valid JSON');
  }
  for (const groups of Object.values(hooks?.hooks ?? {})) {
    for (const group of /** @type {any[]} */ (groups)) {
      for (const hook of group.hooks ?? []) runs.push(hook.command, ...(hook.args ?? []));
    }
  }
  for (const arg of runs) {
    if (typeof arg !== 'string') continue;
    // A path ends at the closing quote when it is quoted, and otherwise at a space.
    const path = /"\$\{CLAUDE_PLUGIN_ROOT\}\/?([^"]+)"|\$\{CLAUDE_PLUGIN_ROOT\}"?\/?([^\s"]*)/.exec(
      arg,
    );
    if (!path) continue;
    const rel = path[1] ?? path[2] ?? '';
    const built = rel === WEB || rel.startsWith(`${WEB}/`);
    if (built && !options.requireBuilt) continue;
    if (!existsSync(join(root, rel))) problems.push(`${rel}: run by the plugin but not shipped`);
  }
  return problems;
}

/**
 * @param {string} dir
 * @returns {Generator<string>}
 */
function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    yield path;
    if (entry.isDirectory()) yield* walk(path);
  }
}

/**
 * @param {string} path
 * @returns {any}
 */
function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  /** @param {string} flag */
  const value = (flag) => {
    const i = args.indexOf(flag);
    if (i < 0) return undefined;
    const given = args[i + 1];
    if (!given || given.startsWith('--')) {
      console.error(`${flag} needs a value`);
      process.exit(1);
    }
    return given;
  };
  const out = resolve(value('--out') ?? 'out/plugin');
  const engines = args.flatMap((arg, i) => (arg === '--engine' ? [args[i + 1] ?? ''] : []));
  if (engines.some((engine) => !engine || engine.startsWith('--'))) {
    console.error('--engine needs a value');
    process.exit(1);
  }
  const web = value('--web');
  const problems = assemble(repo, out, {
    requireBuilt: args.includes('--require-built'),
    build: value('--build'),
    engines: engines.map((engine) => resolve(engine)),
    web: web && resolve(web),
  });
  if (problems.length > 0) {
    console.error(`The plugin tree in ${out} has ${problems.length} problem(s):`);
    for (const problem of problems) console.error(`- ${problem}`);
    process.exit(1);
  }
  console.log(`Assembled the plugin in ${out}`);
}
