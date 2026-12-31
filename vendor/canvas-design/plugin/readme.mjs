// @ts-check
/**
 * Whether somebody looked at the README since the plugin last changed. The documentation site and the page of the
 * suite are made from the README, so a release waits for this (publish.mjs).
 *
 *   node scripts/plugin.mjs readme                       what changed since the last release, to hold the README against
 *   node scripts/plugin.mjs readme --reviewed "<found>"  notes that the README was read and is right
 *   node scripts/plugin.mjs readme --check               fails when the plugin changed after that note
 *
 * The note is `docs/readme-review.json`, with a digest of the files that a person can notice a change of. It is
 * committed with the change, so it needs no history and no network. A canvas without a `scripts/plugin.mjs` that
 * passes this on runs `node vendor/canvas-design/plugin/readme.mjs <repository>` with the same options.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const REVIEW = 'docs/readme-review.json';
const README = 'README.md';
const VENDORED = 'vendor/canvas-design/';

/** What a person who uses a plugin does not notice, in a canvas and in its copy of this repository. */
const UNSEEN = [
  /(^|\/)\.(?!claude-plugin\/|mcp\.json$)/,
  /(^|\/)(tests?|engine-tests|e2e|evals|examples|fixtures|conformance|gallery|demo|mock|readme)\//,
  /\.(test|spec)\.\w+$/,
  /^(docs|scripts|site)\//,
  /(^|\/)(README|CLAUDE)\.md$/,
  /^(LICENSE|THIRD-PARTY-NOTICES\.txt|VENDORED\.json|consumers\.json)$/,
  /(^|\/)\w+(\.\w+)?\.config\.\w+$/,
  /(^|\/)tsconfig[\w.]*\.json$/,
];
/** In the copy of this repository: of the scripts that the plugins share, only one ships. */
const UNSHIPPED = /^(plugin\/(?!engine\.sh$)|plugin-icons\/)/;

/**
 * Whether a change of this file can be one that a person notices. What nobody thought of counts as such.
 * @param {string} path in the repository of a canvas
 */
export function noticeable(path) {
  const shared = path.startsWith(VENDORED);
  const own = shared ? path.slice(VENDORED.length) : path;
  return !(shared && UNSHIPPED.test(own)) && !UNSEEN.some((pattern) => pattern.test(own));
}

/**
 * The commit that a release was made from, by the message of its commit on the `release` branch.
 * @param {string} message
 */
export function releasedFrom(message) {
  return /\bfrom ([0-9a-f]{7,40})\b/.exec(message)?.[1];
}

/** How this is started, for what it says. */
const COMMAND = import.meta.main
  ? 'node vendor/canvas-design/plugin/readme.mjs .'
  : 'node scripts/plugin.mjs readme';

/** @param {string} repo */
const gitIn =
  (repo) =>
  /** @param {string[]} args @param {string} [input] */
  (args, input) =>
    execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
      cwd: repo,
      encoding: 'utf8',
      input,
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();

/** A digest of every tracked file whose change a person can notice. @param {string} repo */
function digest(repo) {
  const git = gitIn(repo);
  const files = git(['ls-files', '-z'])
    .split('\0')
    .filter(
      (path) => noticeable(path) && statSync(join(repo, path), { throwIfNoEntry: false })?.isFile(),
    )
    .sort();
  // As git stores them, so that the ends of lines on Windows make no difference.
  const hashes = files.length
    ? git(['hash-object', '--stdin-paths'], files.join('\n')).split('\n')
    : [];
  const list = files.map((path, at) => `${hashes[at]} ${path}\n`).join('');
  return createHash('sha256').update(list).digest('hex');
}

/**
 * Why the README still has to be looked at, or nothing when it was.
 * @param {string} repo
 * @returns {string | undefined}
 */
export function reviewProblem(repo) {
  const how = `Run "${COMMAND}" and follow what it says.`;
  let note;
  try {
    note = JSON.parse(readFileSync(join(repo, REVIEW), 'utf8'));
  } catch {
    return `${REVIEW}: missing or not valid JSON, so nobody has said that the README fits this version. ${how}`;
  }
  if (note?.plugin === digest(repo)) return undefined;
  return `The plugin changed after the README was last looked at. ${how}`;
}

/**
 * Notes that the README was read against the plugin as it is now.
 * @param {string} repo
 * @param {string} found
 */
export function noteReview(repo, found) {
  if (found.trim().split(/\s+/).length < 4) {
    throw new Error('Say in a sentence what you looked at and what you found or changed.');
  }
  const git = gitIn(repo);
  const missed = git(['ls-files', '-z', '--others', '--exclude-standard'])
    .split('\0')
    .filter((path) => path && noticeable(path));
  if (missed.length > 0) {
    throw new Error(`Run "git add" for these first, or they do not count: ${missed.join(', ')}`);
  }
  const file = join(repo, REVIEW);
  mkdirSync(dirname(file), { recursive: true });
  const note = { found: found.trim(), plugin: digest(repo) };
  writeFileSync(file, `${JSON.stringify(note, null, 2)}\n`);
}

/**
 * What a person can notice of what changed since the last release, and what to do about it.
 * @param {string} repo
 */
export function whatToReview(repo) {
  const git = gitIn(repo);
  const lines = [];
  /** @type {string | undefined} */
  let from;
  if (git(['ls-remote', '--heads', 'origin', 'refs/heads/release']) === '') {
    lines.push('There is no release yet, so read all of README.md against the plugin.');
  } else {
    git(['fetch', '-q', '--depth', '1', 'origin', 'refs/heads/release']);
    const message = git(['log', '-1', '--format=%B', 'FETCH_HEAD']);
    from = releasedFrom(message);
    try {
      git(['cat-file', '-e', `${from}^{commit}`]);
    } catch {
      from = undefined;
    }
    const release = message.split('\n')[0];
    lines.push(
      from
        ? `Since "${release}":`
        : `The commit of "${release}" is not here. Get the whole history with "git fetch --unshallow", or read all of README.md against the plugin.`,
    );
  }
  if (from) {
    const changed = git(['diff', '--name-only', '--no-renames', from]).split('\n').filter(Boolean);
    const seen = changed.filter(noticeable);
    /** @type {Map<string, number>} */
    const places = new Map();
    for (const path of seen) {
      const deep = path.startsWith(VENDORED) ? 3 : 2;
      const place = path.split('/').slice(0, deep).join('/');
      places.set(place, (places.get(place) ?? 0) + 1);
    }
    const commits = git([
      'log',
      '--format=%x00%h %s',
      '--name-only',
      '--no-renames',
      `${from}..HEAD`,
    ])
      .split('\0')
      .map((entry) => entry.trim().split('\n'))
      .filter(([, ...files]) => files.some((file) => file && noticeable(file)))
      .map(([subject]) => `- ${subject}`);
    if (seen.length === 0) {
      lines.push(
        'nothing changed that a person can notice, so the README only needs a note that says so.',
      );
    } else {
      lines.push(
        '',
        'Commits',
        ...(commits.length ? commits : ['- none, only changes not committed yet']),
      );
      lines.push(
        '',
        'Files',
        ...[...places].map(([place, n]) => `- ${place}${n > 1 ? ` (${n})` : ''}`),
      );
      lines.push('', `README.md ${changed.includes(README) ? 'changed too' : 'did not change'}.`);
      lines.push(`See a change with: git diff ${from} -- <file>`);
    }
  }
  lines.push(
    '',
    'Hold README.md against what changed: features, names on the screen, commands, keys, settings, limits,',
    'install steps and pictures. Correct what no longer fits, and site/site.json with it. Then note it with:',
    '',
    `  ${COMMAND} --reviewed "<what you looked at, and what you found or changed>"`,
    '',
    `and commit ${REVIEW}. Do this last: a later change of the plugin asks for it again.`,
  );
  return lines.join('\n');
}

/**
 * @param {string} repo
 * @param {string[]} args
 * @returns {boolean} whether all is well
 */
export function reviewReadme(repo, args) {
  const at = args.indexOf('--reviewed');
  if (at >= 0) {
    noteReview(repo, args[at + 1] ?? '');
    console.log(`Noted in ${REVIEW}. Commit it with the change.`);
    return true;
  }
  const problem = reviewProblem(repo);
  if (args.includes('--check')) {
    if (problem) console.error(problem);
    else console.log('The README was looked at since the plugin last changed.');
    return !problem;
  }
  if (problem) console.log(whatToReview(repo));
  else
    console.log('The README was looked at since the plugin last changed. There is nothing to do.');
  return true;
}

if (import.meta.main) {
  const [repo, ...args] = process.argv.slice(2);
  if (!repo || repo.startsWith('--')) throw new Error('Say which repository');
  if (!reviewReadme(resolve(repo), args)) process.exitCode = 1;
}
