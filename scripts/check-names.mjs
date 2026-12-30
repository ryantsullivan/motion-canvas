#!/usr/bin/env node
// Fails when the repository, or text given on stdin, names a company, brand or work environment
// that must never appear here. The list is private, so it is never in the repository: it comes from
// the variable FORBIDDEN_TERMS, one name on each line, as it is or as the SHA-256 of its lowercased
// words. Without a list nothing is checked, and it says so.
//
//   node scripts/check-names.mjs            check every tracked file (names and contents)
//   git log --format=%B | node scripts/check-names.mjs --stdin   check commit messages, PR text
//
// Run it before a push, since what is pushed is public. On GitHub, whose logs anyone can read, it says
// only how many places there are and not where.
//
// Words are runs of letters and digits, so `a-b`, `a_b` and `a b` are the same two words.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** @param {string} s */
export const sha = (s) => createHash('sha256').update(s).digest('hex');

/** The hashes of a list of names. @param {string} list */
export const readNames = (list) =>
  new Set(
    list
      .split('\n')
      .map((line) => (line.toLowerCase().match(/[a-z0-9]+/g) ?? []).join(' '))
      .filter(Boolean)
      .map((name) => {
        if (/^[0-9a-f]{64}$/.test(name)) return name;
        // Part of a hash, or two on one line, would never be found and look as if all is well.
        if (/[0-9a-f]{40}/.test(name)) {
          throw new Error('A line of the list of names is neither one name nor one whole hash.');
        }
        return sha(name);
      }),
  );

// Vendored code is checked in its own repository.
const SKIP = [
  /^vendor\//,
  /(^|\/)Cargo\.lock$/,
  /(^|\/)pnpm-lock\.yaml$/,
  /\.(png|jpg|jpeg|woff2?|ttf|otf|pptx|xlsx|wasm|ico)$/,
];

/**
 * The 1-based line numbers where a banned name starts. Words are runs of letters and digits, taken
 * across line breaks, so a two-word name wrapped onto the next line is still found. Each word,
 * and each run of two or three neighbouring words (joined by a space and run together), is checked.
 * Identifiers are also read with their parts apart, so `acmeButton` and `acme2` hold the word `acme`.
 * @param {string} text
 * @param {Set<string>} names as `readNames` gives them
 * @returns {number[]}
 */
export function findLines(text, names) {
  const apart = text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .replace(/([A-Za-z])([0-9])/g, '$1 $2')
    .replace(/([0-9])([A-Za-z])/g, '$1 $2');
  /** @type {Set<number>} */
  const hits = new Set();
  for (const form of [text, apart]) {
    /** @type {{ word: string, line: number }[]} */
    const words = [];
    form
      .toLowerCase()
      .split('\n')
      .forEach((line, i) => {
        for (const word of line.match(/[a-z0-9]+/g) ?? []) words.push({ word, line: i + 1 });
      });
    for (let i = 0; i < words.length; i++) {
      for (let n = 1; n <= 3 && i + n <= words.length; n++) {
        const run = words.slice(i, i + n).map((w) => w.word);
        if (names.has(sha(run.join(' '))) || (n > 1 && names.has(sha(run.join(''))))) {
          hits.add(words[i].line);
        }
      }
    }
  }
  return [...hits].sort((x, y) => x - y);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const names = readNames(process.env.FORBIDDEN_TERMS ?? '');
  if (names.size === 0) {
    const note = 'There is no list of names (FORBIDDEN_TERMS), so names were not checked.';
    process.stdout.write(process.env.GITHUB_ACTIONS ? `::warning::${note}\n` : `${note}\n`);
    process.exit(0);
  }
  process.stdout.write(`Looking for ${names.size} name(s).\n`);
  let failures = 0;
  /** @param {string} place */
  const found = (place) => {
    failures++;
    if (!process.env.GITHUB_ACTIONS) {
      process.stdout.write(`${place}: names something that must stay out of this repo\n`);
    }
  };
  if (process.argv.includes('--stdin')) {
    const text = readFileSync(0, 'utf8');
    for (const line of findLines(text, names)) found(`stdin:${line}`);
  } else {
    const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
      .split('\0')
      .filter(Boolean);
    for (const file of files) {
      if (findLines(file, names).length) found(`${file} (its path)`);
      if (SKIP.some((re) => re.test(file))) continue;
      let text;
      try {
        text = readFileSync(path.join(root, file), 'utf8');
      } catch {
        continue;
      }
      if (text.includes('\0')) continue;
      // Who holds a copyright has to be named as the license does, whatever else the name is.
      if (file === 'THIRD-PARTY-NOTICES.txt') text = text.replace(/^Copyright .*$/gm, '');
      for (const line of findLines(text, names)) found(`${file}:${line}`);
    }
  }
  if (failures) {
    process.stdout.write(
      `Found in ${failures} place(s). ` +
        'Use generic words instead, such as "a brand pack" or "a sandboxed, ephemeral cloud dev environment".\n',
    );
    process.exit(1);
  }
}
