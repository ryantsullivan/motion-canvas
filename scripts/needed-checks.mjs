#!/usr/bin/env node
// @ts-check
/**
 * Says which checks a commit still needs, so that CI spends no time on what has passed already. It runs as
 * the first job of the CI workflow and writes two outputs:
 *
 *   quick  `run`, or `skip` when a commit with the same files has passed everything
 *   slow   `run`, `passed` when what passed everything differs only in words, or `wait` when the pull request
 *          has not got the label that says it is ready to merge
 *
 * It fails when a pull request is ready and main has commits that its branch lacks, before anything slow runs.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const READY = 'ready to merge';
/** The last job, which is green only when every check has passed. */
export const GATE = 'Everything passed';
/** Files that only people read, the text of the documentation site among them. The quick checks hold their format and links. */
const WORDS = [/^docs\//, /^(README|CLAUDE)\.md$/, /^assets\/readme\//, /^site\//];
/** How far back a commit that passed is looked for. */
const FAR = 30;

/**
 * @param {object} now
 * @param {boolean} now.ready
 * @param {boolean} now.current Whether it has everything that main has.
 * @param {string[] | null} now.changed The files in which it differs from the nearest commit that passed.
 * @returns {{ quick: 'run' | 'skip', slow: 'run' | 'passed' | 'wait' }}
 */
export function needed({ ready, current, changed }) {
  if (ready && !current)
    throw new Error('Main has newer commits. Merge main into the branch, and push that.');
  if (current && changed && onlyWords(changed))
    return { quick: changed.length ? 'run' : 'skip', slow: 'passed' };
  return { quick: 'run', slow: ready ? 'run' : 'wait' };
}

/** @param {string[]} files */
export const onlyWords = (files) =>
  files.every((file) => WORDS.some((pattern) => pattern.test(file)));

/** @param {...string} args */
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

/** @param {string} path */
async function ask(path) {
  const url = `${process.env.GITHUB_API_URL}/repos/${process.env.GITHUB_REPOSITORY}/${path}`;
  const answer = await fetch(url, {
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
    },
  });
  if (!answer.ok) throw new Error(`GitHub answered ${answer.status} to ${path}`);
  return answer.json();
}

/** @param {string} commit */
async function hasPassed(commit) {
  const name = encodeURIComponent(GATE);
  const { check_runs: runs } = await ask(`commits/${commit}/check-runs?check_name=${name}`);
  return runs.some(
    (/** @type {{ conclusion: string, app: { slug: string } }} */ run) =>
      run.conclusion === 'success' && run.app.slug === 'github-actions',
  );
}

async function main() {
  const event = JSON.parse(readFileSync(String(process.env.GITHUB_EVENT_PATH), 'utf8'));
  const pull = event.pull_request;
  const head = git('rev-parse', 'HEAD');
  let [ready, current] = [true, true];
  /** @type {string[]} */
  let before = [];
  if (pull) {
    const base = `origin/${pull.base.ref}`;
    ready = pull.labels.some((/** @type {{ name: string }} */ { name }) => name === READY);
    current = git('rev-list', '--count', `${head}..${base}`) === '0';
    const own = git('rev-list', `--max-count=${FAR}`, `${base}..${head}`).split('\n');
    before = [...own.filter(Boolean), git('rev-parse', base)];
  } else if (process.env.GITHUB_EVENT_NAME === 'push') {
    // What was merged has passed in its pull request, as another commit with the same files. GitHub can
    // take a moment to know which one that was.
    let pulls = [];
    for (let tries = 0; tries < 4 && !pulls.length; tries++) {
      if (tries) await new Promise((done) => setTimeout(done, 5000));
      pulls = await ask(`commits/${head}/pulls`);
    }
    for (const { number, head: from } of pulls) {
      git('fetch', '--quiet', 'origin', `refs/pull/${number}/head`);
      before.push(from.sha);
    }
  }
  // By hand, everything runs.
  let changed = null;
  for (const commit of before) {
    // Both names of a file that moved.
    const diff = git('diff', '--name-only', '--no-renames', commit, head);
    const files = diff.split('\n').filter(Boolean);
    if (!onlyWords(files) || !(await hasPassed(commit))) continue;
    changed = files;
    break;
  }
  const { quick, slow } = needed({ ready, current, changed });
  console.log(`Quick checks: ${quick}. Slow checks: ${slow}.`);
  appendFileSync(String(process.env.GITHUB_OUTPUT), `quick=${quick}\nslow=${slow}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.log(`::error::${error.message}`);
    process.exitCode = 1;
  });
}
