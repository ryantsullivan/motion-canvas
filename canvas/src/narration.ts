// `script.md`: what is said in each scene, under a heading that is the scene's id. The engine reads and
// writes it in the same way (`crates/clip-model/src/script.rs`).

export const SCRIPT = 'script.md';

/** The scene that a line is the heading of. */
const heading = (line: string): string | undefined =>
  /^## \s*([a-z0-9][a-z0-9-]{0,63})\s*$/.exec(line)?.[1];

/** The script taken apart: what comes before the first scene, and each scene with its part. */
function parts(script: string): { before: string; scenes: [id: string, part: string][] } {
  const starts: [string, number][] = [];
  let at = 0;
  for (const line of script.split(/(?<=\n)/)) {
    const id = heading(line);
    if (id !== undefined) starts.push([id, at]);
    at += line.length;
  }
  return {
    before: script.slice(0, starts[0]?.[1] ?? script.length),
    scenes: starts.map(([id, from], i) => [id, script.slice(from, starts[i + 1]?.[1])]),
  };
}

/** The words of a part, without its heading. */
const words = (part: string) =>
  (part.includes('\n') ? part.slice(part.indexOf('\n') + 1) : '').replace(/\r\n/g, '\n').trim();

/** What is said, by scene. A scene in which nobody speaks is not in it. */
export function narrations(script: string): Record<string, string> {
  // Without what every object has, since a scene can have the id `constructor`.
  const out = Object.create(null) as Record<string, string>;
  const seen = new Set<string>();
  for (const [id, part] of parts(script).scenes) {
    const said = words(part);
    if (!seen.has(id) && said) out[id] = said;
    seen.add(id);
  }
  return out;
}

/** The words that are with none of `scenes`: before the first heading, or of a scene that is gone. */
export function unplaced(script: string, scenes: string[]): string {
  const all = parts(script);
  const before = all.before
    .split(/\r?\n/)
    .filter((line) => !line.startsWith('# '))
    .join('\n')
    .trim();
  const gone = all.scenes.filter(([id]) => !scenes.includes(id)).map(([, part]) => words(part));
  return [before, ...gone].filter(Boolean).join('\n\n');
}

/**
 * The script with other words for one scene, and everything else as it was. Without words, the scene's
 * part goes. A new part goes after that of the scene before it in `order`.
 */
export function withNarration(script: string, scene: string, said: string, order: string[]) {
  const { before, scenes: were } = parts(script);
  let scenes = were;
  const end = script.includes('\r\n') ? '\r\n' : '\n';
  // A line that reads as a heading would cut the words in two.
  const body = said
    .trim()
    .split(/\r?\n/)
    .map((line) => heading(line) ?? line)
    .join(end);
  const at = scenes.findIndex(([id]) => id === scene);
  const part: [string, string] = [scene, `## ${scene}${end}${end}${body}`];
  if (at >= 0 && body) scenes[at] = part;
  // A second part for the scene would be heard in its place, so it goes too.
  else if (at >= 0) scenes = scenes.filter(([id]) => id !== scene);
  else if (!body) return script;
  else {
    const mine = order.indexOf(scene);
    const earlier = ([id]: [string, string]) => {
      const place = order.indexOf(id);
      return place >= 0 && place < mine;
    };
    scenes.splice(scenes.findLastIndex(earlier) + 1, 0, part);
  }
  const all = [before, ...scenes.map(([, text]) => text)].map((text) => text.trimEnd());
  const kept = all.filter(Boolean);
  return kept.length ? kept.join(end + end) + end : '';
}

/** How many words a person says in a second, when they are not in a hurry. */
const PACE = 2.5;

/** About how many seconds the words take to say. */
export function secondsToSay(text: string): number {
  // Some languages put no spaces between words.
  const all = new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text);
  let count = 0;
  for (const { isWordLike } of all) if (isWordLike) count++;
  return count / PACE;
}
