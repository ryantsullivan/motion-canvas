// Several things as one: a group moves, resizes and arrives as a whole, and two presses go inside.
import { freshIn, holderOf } from './adding';
import { poseAt } from '@canvas/design/motion';
import { setTrack } from './clip';
import type { Editor, State } from './editor';
import { turnOf } from './changing';
import { isBackground } from './names';
import { ADDED } from './timing';
import { freed, freedTrack, pivotOf, type Point, type Turned } from './placing';
import type { Edit, Element } from './studio';

/** What is picked but for the background, which is behind every group. */
export function toGroup(editor: Editor, { scene, elements, clip }: State) {
  if (scene === null) return [];
  return editor.elementsOf(scene).filter((e) => elements.includes(e.id) && !isBackground(e, clip));
}

/** The things that would become one, when they stand side by side in the code. */
function groupable(editor: Editor, state: State): string[] | null {
  const picked = toGroup(editor, state);
  const beside = picked.every(
    (e) => e.direct && !e.repeated && !e.component && e.parent === picked[0]!.parent,
  );
  // Inside a text or plain HTML a group is not drawn.
  const around =
    state.scene === null ? undefined : editor.elementOf(picked[0]?.parent ?? '', state.scene);
  return beside && ['g', 'svg'].includes(around?.name ?? '') ? picked.map(({ id }) => id) : null;
}

/** The group that is picked, when it can be taken apart. */
export function groupPicked(editor: Editor, { scene, elements }: State) {
  if (scene === null || elements.length !== 1) return undefined;
  const all = editor.elementsOf(scene);
  const one = all.find(({ id }) => id === elements[0]);
  return one?.name === 'g' && one.direct && !one.component && one.id !== holderOf(all)?.id
    ? one
    : undefined;
}

export async function group(editor: Editor) {
  await editor.nudges.settle();
  const state = editor.getState();
  if (toGroup(editor, state).length < 2)
    return editor.say('Pick two things or more first, with Shift and a press on each.');
  const ids = groupable(editor, state);
  if (!ids)
    return editor.say(
      'Some of these are parts of something else, or are drawn several times by the scene. Ask the AI to group them.',
    );
  const scene = state.scene!;
  const name = freshIn(editor, scene, 'group');
  const [before, from] = [editor.live.code[scene]!, editor.seenFor(scene, state.elements)];
  const edited = await editor.edit(scene, [{ op: 'group', ids, tag: 'g', name }]);
  if (!edited) return;
  // Not when the picks are from code that someone has changed meanwhile.
  if (from === before) editor.remakes([before, edited.source], [state.elements, [name]]);
  if (editor.getState().scene === scene) editor.pickMade([name], edited);
}

/** How things that are picked are drawn, which the preview says a moment later. */
async function drawnOf(editor: Editor, ids: string[]) {
  const until = performance.now() + 2000;
  for (;;) {
    const { drawn } = editor.getState();
    const found = ids.map((id) => drawn.find((one) => one.id === id));
    if (found.every((one) => one !== undefined)) return found;
    if (performance.now() > until || !picks(editor, ids)) return null;
    await new Promise((done) => setTimeout(done, 30));
  }
}
const picks = (editor: Editor, ids: string[]) => editor.getState().elements.join() === ids.join();

/** What each of them turns around: one point of its box, which how it arrives can say. */
async function pivotsOf(editor: Editor, all: Element[]) {
  const ids = all.map(({ id }) => id);
  const drawn = await drawnOf(editor, ids);
  const { time, live } = editor;
  return (
    drawn &&
    all.map((one, i) =>
      pivotOf(
        one,
        drawn[i]!,
        poseAt(editor.trackOf(one.id) ?? {}, time, live.height, ADDED).origin,
      ),
    )
  );
}

export async function ungroup(editor: Editor) {
  await editor.nudges.settle();
  const state = editor.getState();
  const one = groupPicked(editor, state);
  if (!one) return;
  const scene = state.scene!;
  const all = editor.elementsOf(scene);
  const parts = all.filter(({ parent }) => parent === one.id);
  const ids = parts.map(({ id }) => id);
  // The turn that it has all the time. One that changes is motion, and goes with the group.
  const degrees = turnOf(editor.trackOf(one.id)) ?? 0;
  let turned: Turned | undefined;
  let pivots: (Point | null)[] = [];
  if (degrees) {
    editor.pause();
    // The group's own transform goes around its turn.
    const bare = { ...one, props: {} };
    const around = await pivotsOf(editor, [bare]);
    if (!picks(editor, [one.id])) return;
    editor.select(ids);
    const each = around && (await pivotsOf(editor, parts));
    // Someone who picks something else meanwhile goes on with that.
    if (!picks(editor, ids)) return;
    if (!each || !around[0]) {
      editor.select([one.id]);
      return editor.say('It is still a group, because the scene was not ready. Try again.');
    }
    turned = { degrees, pivot: around[0] };
    pivots = each;
  }
  const stay = parts.map((part, i) => freed(part, all, one, turned, pivots[i]));
  const tracks = ids.map((id) => freedTrack(editor.trackOf(id), one, turned?.degrees));
  // Colors or letters that it gives its parts would be lost.
  const gives =
    Object.keys(one.props).some((prop) => !['transform', 'data-dc-id'].includes(prop)) ||
    Object.keys(one.style ?? {}).length > 0 ||
    one.spread;
  if (gives || tracks.includes(null) || !parts.length || stay.includes(null)) {
    editor.select([one.id]);
    const lost = gives ? 'their look' : 'their place or size';
    return editor.say(
      `Its parts take ${lost} from the group, so it stays one. Double-click a part to change it, or ask the AI to take it apart.`,
    );
  }
  const edits: Edit[] = [
    ...stay.flatMap((some) => some ?? []),
    ...(one.props.transform
      ? [{ op: 'setProp' as const, id: one.id, name: 'transform', value: null }]
      : []),
    { op: 'ungroup', id: one.id },
    // Only something with an id of its own can be turned.
    ...(turned ? parts : []).flatMap((part): Edit[] =>
      part.pinned ? [] : [{ op: 'pin', id: part.id }],
    ),
  ];
  const { rotate, ...rest } = editor.trackOf(one.id) ?? {};
  const moved = Object.keys(rest).length > 0 || (!!rotate && !turned);
  const [before, from] = [editor.live.code[scene]!, editor.seenFor(scene, state.elements)];
  const edited = await editor.edit(scene, edits, (doc, made) => {
    setTrack(doc, scene, one.id, null);
    ids.forEach((id, i) => {
      const now = tracks[i];
      if (now && now !== editor.trackOf(id)) setTrack(doc, scene, made.ids[id] ?? id, now);
    });
  });
  if (!edited) return;
  const loose = ids.flatMap((id) => edited.ids[id] ?? []);
  if (from === before) editor.remakes([before, edited.source], [[one.id], loose]);
  if (editor.getState().scene !== scene) return;
  editor.pickMade(loose, edited);
  if (moved) editor.say('How the group moved went with it. Its parts keep their own motion.');
}
