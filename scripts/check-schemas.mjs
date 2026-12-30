#!/usr/bin/env node
// Checks every clip under examples/ and templates/ against the schemas of its files, captions included, and
// that its scenes' files belong together, so the files, the schema and docs/FORMAT.md cannot drift apart.
// The schema of a timeline is in canvas-design. The published versions of a clip, and the example of one in
// schemas/, have a schema of their own.
//
//   node scripts/check-schemas.mjs [folder...]
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv/dist/2020.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const schemas = path.join(root, 'schemas');
const schema = (name) =>
  new Ajv({ allErrors: true }).compile(read(path.join(schemas, `${name}.v1.schema.json`)));
const validate = schema('clip');
const validateCaptions = schema('captions');
const validateVersion = schema('published');
/** The files of the review, by their folder. */
const beside = { comments: schema('comment'), suggestions: schema('suggestion') };

const folders = ['examples', 'templates'].map((name) => path.join(root, name));
const inside = (folder) =>
  readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(folder, entry.name));
const given = process.argv.slice(2);
const clips = given.length ? given : folders.flatMap(inside);
const problems = [];

/** Hold the file of a published version to its schema. */
function checkVersion(file) {
  if (validateVersion(read(file))) return;
  for (const error of validateVersion.errors) {
    problems.push(`${file}${error.instancePath}: ${error.message}`);
  }
}

checkVersion(path.join(schemas, 'published.v1.example.json'));
for (const clip of clips) {
  const file = path.join(clip, 'clip.json');
  if (!existsSync(file)) {
    problems.push(`${file}: missing`);
    continue;
  }
  const manifest = read(file);
  if (!validate(manifest)) {
    for (const error of validate.errors) {
      problems.push(`${file}${error.instancePath}: ${error.message}`);
    }
    continue;
  }
  const ids = manifest.scenes.map((scene) => scene.id);
  for (const id of ids.filter((id, n) => ids.indexOf(id) !== n)) {
    problems.push(`${file}: two scenes have the id ${id}`);
  }
  const captions = path.join(clip, 'captions');
  for (const name of existsSync(captions) ? readdirSync(captions) : []) {
    const file = path.join(captions, name);
    const said = read(file);
    if (!validateCaptions(said)) {
      for (const error of validateCaptions.errors) {
        problems.push(`${file}${error.instancePath}: ${error.message}`);
      }
      continue;
    }
    for (const { scene } of said.cues) {
      if (!ids.includes(scene)) problems.push(`${file}: no scene has the id ${scene}`);
    }
  }
  const scenes = path.join(clip, 'scenes');
  for (const name of existsSync(scenes) ? readdirSync(scenes) : []) {
    const id = name.replace(/(\.timeline\.json|\.tsx)$/, '');
    if (!ids.includes(id)) problems.push(`${path.join(scenes, name)}: no scene has the id ${id}`);
  }
  for (const [folder, fits] of Object.entries(beside)) {
    const inside = path.join(clip, folder);
    for (const name of existsSync(inside) ? readdirSync(inside) : []) {
      const file = path.join(inside, name);
      if (fits(read(file))) continue;
      for (const error of fits.errors)
        problems.push(`${file}${error.instancePath}: ${error.message}`);
    }
  }
}
for (const clip of clips) {
  const published = path.join(clip, 'published');
  for (const name of existsSync(published) ? readdirSync(published) : []) {
    const file = path.join(published, name, 'clip.v1.json');
    if (existsSync(file)) checkVersion(file);
  }
}
if (problems.length || !clips.length) {
  console.error(problems.join('\n') || 'No clips to check.');
  process.exit(1);
}
console.log(`${clips.length} ${clips.length === 1 ? 'clip follows' : 'clips follow'} the schema.`);
