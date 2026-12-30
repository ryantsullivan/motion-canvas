// One drag with the pointer, from the press to letting go.
import type { PointerEvent as Press } from 'react';

/** How far the pointer goes before a press is a drag. */
const SLACK = 3;
/** How near to the end of a list the pointer makes it scroll, and how far it goes in a frame at most. */
const EDGE = 40;
const FAST = 14;

/** What scrolls an element up and down: something around it, or the page. */
function scrollerOf(element: Element | null): Element {
  for (let at = element; at; at = at.parentElement)
    if (at.scrollHeight > at.clientHeight && /auto|scroll/.test(getComputedStyle(at).overflowY))
      return at;
  return document.scrollingElement!;
}

/**
 * Follow a press until it ends. `move` gets how far the pointer is from where it went down, once it has
 * moved enough to mean it. With `within`, the list that has the element scrolls while the pointer is near
 * its top or bottom, and `move` is told again as the list goes by under it. Escape, and the browser taking
 * the touch, take everything back.
 */
export function drag(
  press: Press,
  on: {
    move: (dx: number, dy: number, event: PointerEvent) => void;
    drop: () => void;
    cancel: () => void;
    /** It was only a press. */
    press?: () => void;
  },
  within: Element | null = null,
) {
  if (press.button !== 0) return;
  const { clientX, clientY, pointerId } = press;
  let moved = false;
  let last: PointerEvent | null = null;
  let frame = 0;
  const again = () => last && on.move(last.clientX - clientX, last.clientY - clientY, last);
  const roll = () => {
    frame = 0;
    if (!last) return;
    const scroller = scrollerOf(within);
    const page = scroller === document.scrollingElement;
    const box = scroller.getBoundingClientRect();
    const [top, bottom] = page ? [0, innerHeight] : [box.top, Math.min(box.bottom, innerHeight)];
    const over = Math.min(0, last.clientY - top - EDGE) + Math.max(0, last.clientY - bottom + EDGE);
    if (!over) return;
    const was = scroller.scrollTop;
    scroller.scrollTop += Math.sign(over) * Math.max(1, Math.min(FAST, Math.abs(over) / 4));
    if (scroller.scrollTop !== was) frame = requestAnimationFrame(roll);
  };
  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    const [dx, dy] = [e.clientX - clientX, e.clientY - clientY];
    if (!moved && Math.hypot(dx, dy) < SLACK) return;
    moved = true;
    on.move(dx, dy, e);
    if (!within) return;
    last = e;
    if (!frame) frame = requestAnimationFrame(roll);
  };
  const end = (done?: () => void) => {
    removeEventListener('pointermove', move);
    removeEventListener('scroll', again, true);
    cancelAnimationFrame(frame);
    removeEventListener('pointerup', up);
    removeEventListener('pointercancel', cancel);
    removeEventListener('pointerdown', second, true);
    removeEventListener('keydown', key, true);
    removeEventListener('selectstart', still);
    removeEventListener('dragstart', still);
    document.documentElement.removeAttribute('data-dragging');
    done?.();
  };
  const up = (e: PointerEvent) => {
    if (e.pointerId === pointerId) end(moved ? on.drop : on.press);
  };
  const cancel = () => end(on.cancel);
  // A second finger makes it a pinch, which moves nothing.
  const second = (e: PointerEvent) => {
    if (press.pointerType === 'touch' && e.pointerType === 'touch' && e.pointerId !== pointerId)
      cancel();
  };
  const still = (e: Event) => e.preventDefault();
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !moved) return;
    e.preventDefault();
    e.stopPropagation();
    cancel();
  };
  // Words that are selected would be dragged in place of what is held, and a drag must select none.
  getSelection()?.removeAllRanges();
  addEventListener('selectstart', still);
  addEventListener('dragstart', still);
  addEventListener('pointermove', move);
  if (within) addEventListener('scroll', again, true);
  addEventListener('pointerup', up);
  addEventListener('pointercancel', cancel);
  addEventListener('pointerdown', second, true);
  addEventListener('keydown', key, true);
  // The preview's frame would take the pointer when it passes over it.
  document.documentElement.setAttribute('data-dragging', '');
}
