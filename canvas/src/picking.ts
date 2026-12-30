import { holderOf } from './adding';
import { fills } from './placing';
import type { Box } from './protocol';
import type { Element } from './studio';

/**
 * What a press on `box` can pick, from the whole that a person sees to the piece under the pointer: the named
 * groups around it, and itself. A group that holds the scene, or fills the frame, is not a thing of its own.
 */
export function wholes(box: Box, boxes: Box[], elements: Element[]): string[] {
  const scene = holderOf(elements)?.id;
  const named = (id: string) => elements.some((one) => one.id === id && one.pinned);
  const groups = box.within.filter((id) => {
    const element = elements.find((one) => one.id === id);
    return (
      id !== scene &&
      element?.name === 'g' &&
      (element.pinned ||
        // Each one that a loop draws is a whole too, unless its parts have names of their own.
        (element.repeated && !boxes.some((one) => one.within.includes(id) && named(one.id)))) &&
      // One that the person made is a whole at any size.
      (/^group(-\d+)?$/.test(id) || !boxes.some((one) => one.id === id && fills(one)))
    );
  });
  return [...groups, box.id];
}

/** Which of those a press picks: the whole, and the pieces of one that the person has gone into. */
export function pressed(chain: string[], picked: string[], boxes: Box[]): string {
  const around = new Set(boxes.filter(({ id }) => picked.includes(id)).flatMap((b) => b.within));
  return chain.find((id, i) => i === chain.length - 1 || !around.has(id))!;
}

/** Which one two presses go to: one step further in than what is picked. */
export const further = (chain: string[], picked: string[]): string =>
  chain[Math.min(chain.findLastIndex((id) => picked.includes(id)) + 1, chain.length - 1)]!;

/** What is one step inside a thing, in the order it is drawn. */
export function insideOf(id: string, boxes: Box[], elements: Element[]): string[] {
  const next = boxes.flatMap((box) => {
    const chain = wholes(box, boxes, elements);
    const at = chain.indexOf(id);
    return at < 0 ? [] : (chain[at + 1] ?? []);
  });
  // A group in it that is no whole of its own only holds the others.
  const holds = (one: string) =>
    elements.find((e) => e.id === one)?.name === 'g' &&
    boxes.some((box) => box.within.includes(one) && next.includes(box.id));
  return [...new Set(next)].filter((one) => !holds(one));
}

/** The whole that a part is in, if it is in one. */
export function outsideOf(
  id: string,
  boxes: Box[],
  elements: Element[],
  /** The one that the person came from, as a part can be drawn in several. */
  from?: string,
): string | undefined {
  const all = boxes.filter((box) => box.id === id).map((box) => wholes(box, boxes, elements));
  return (all.find((chain) => chain.at(-2) === from) ?? all[0])?.at(-2);
}
