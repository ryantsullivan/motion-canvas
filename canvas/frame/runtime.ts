// Runs in the preview's frame: plays the scenes the page sends, one at a time, with the player that
// also draws the video. Every scene stays loaded, so moving through the clip never waits.
import * as React from 'react';
import { playScene, poseAt, type Player, type Timeline } from '@canvas/design/motion';
import * as Motion from '@canvas/design/motion/scene';
import { captioned } from '../../crates/motion-canvas/js/captions.js';
import { labelled } from '../../crates/motion-canvas/js/label.js';
import { stand, takeOver } from '../src/begins';
import { ADDED } from '../src/timing';
import type { Rect } from '../src/placing';
import type {
  Box,
  Carried,
  Corners,
  Drawn,
  FromFrame,
  Lines,
  Playable,
  ToFrame,
} from '../src/protocol';
import { flat, LEADING, SOFT, wrapped } from '../src/lines';
import { steady, swing } from '../src/turning';
import { load, setKit } from './modules';

interface Loaded {
  scene: Playable;
  holder: HTMLElement;
  player: Player | null;
  /** What draws the captions over it, so that a change of them leaves the scene alone. */
  captions: Player | null;
  /** Where drags that are over left elements, until the change is in the code. */
  left: Record<string, Carried>;
  /** A text whose lines are drawn anew while its width is pulled. */
  instead: { id: string; own: SVGTextElement; drawing: SVGTextElement } | null;
  /** Words that were typed over the scene's own, until the code has them. */
  said: { at: Text; was: string } | null;
  /** It threw something, and draws nothing from then on. */
  broken: boolean;
}

const scenes = new Map<string, Loaded>();
/** What should show now. */
let shown: Omit<Extract<ToFrame, { type: 'show' }>, 'type'> = {
  id: null,
  time: 0,
  still: true,
  over: null,
};
/** The scene that another takes over from, and the player that stands at its last frame. */
let behindIt: { id: string; player: Player } | null = null;
let paper = '';

/** Where the videos are that the page sent, by their name in the timelines. */
const films = new Map<string, string>();
type Cues = Extract<ToFrame, { type: 'captions' }>['cues'];
let captions: Cues = {};
let captionLook: object = {};
/** The scenes in which an AI voice speaks. */
let voiced: string[] = [];
let font = 'sans-serif';

const channel = new MessageChannel();
const say = (message: FromFrame) => channel.port1.postMessage(message);

const words = (error: unknown) => (error instanceof Error ? error.message : String(error));

const works = (loaded: Loaded | undefined) => loaded !== undefined && !loaded.broken;

/** Draw a scene, or say why it cannot be drawn and return false. */
function play(loaded: Loaded, Scene: React.ComponentType): boolean {
  const { scene, holder } = loaded;
  let drawn = true;
  let first = true;
  const failed = (error: unknown) => {
    drawn = false;
    loaded.broken = true;
    // One that fails later leaves nothing in sight, and one that never worked leaves the one before.
    const shows = first && works(scenes.get(scene.id));
    say({ type: 'failed', id: scene.id, message: words(error), shows });
  };
  try {
    loaded.player = playScene(holder, {
      Scene,
      timeline: scene.timeline,
      width: scene.width,
      height: scene.height,
      length: scene.length,
      films: { address: (src) => films.get(src) },
      kit: ADDED,
      onError: failed,
    });
  } catch (error) {
    failed(error);
  }
  first = false;
  return drawn;
}

/** Draw the captions of a scene, and that its voice is AI-generated, just as an export draws them. */
function caption(loaded: Loaded | undefined) {
  if (!loaded) return;
  loaded.captions?.unmount();
  loaded.captions = null;
  const { id, width, height, length } = loaded.scene;
  const cues = captions[id] ?? [];
  if (!cues.length && !voiced.includes(id)) return;
  const look = { width, height, font };
  let Scene: React.ComponentType = captioned(
    () => null,
    cues,
    { ...captionLook, ...look },
    React,
    Motion,
  );
  if (voiced.includes(id)) Scene = labelled(Scene, look, React);
  loaded.captions = playScene(loaded.holder, {
    Scene,
    timeline: { version: 1, tracks: {} },
    width,
    height,
    length,
  });
}

/** Scenes whose newest code does not work, so that what shows is an older one. */
const behind = new Set<string>();

/** Put a scene in the place of the one before, unless it cannot be drawn. */
function place(scene: Playable, Scene: React.ComponentType, loaded = fresh(scene)): boolean {
  document.body.append(loaded.holder);
  if (!play(loaded, Scene)) {
    remove(loaded);
    return false;
  }
  remove(scenes.get(scene.id));
  scenes.set(scene.id, loaded);
  components.set(scene.id, Scene);
  caption(loaded);
  carry(loaded);
  if (!behind.has(scene.id)) say({ type: 'loaded', id: scene.id });
  return true;
}

function fresh(scene: Playable): Loaded {
  const holder = document.createElement('div');
  holder.className = 'scene';
  return {
    scene,
    holder,
    player: null,
    captions: null,
    left: {},
    instead: null,
    said: null,
    broken: false,
  };
}

/** What the page wants to know more of. */
let picked: string[] = [];
/** What a drag is moving now. */
let carried: { scene: string; moves: Record<string, Carried> } | null = null;

const elementsOf = ({ holder }: Loaded, id: string) =>
  holder.querySelectorAll<SVGElement>(`[data-dc-id="${CSS.escape(id)}"]`);

/** How videos and pictures were before a crop that is not in the code yet. */
const uncropped = new Map<Element, [attributes: string[], videos: string[]]>();
const SIZED = ['x', 'y', 'width', 'height', 'preserveAspectRatio', 'cx', 'cy', 'rx', 'ry'];
/** Show a shape in another box, or a video or a picture, which fills it. */
function crop(element: SVGElement, box: Rect) {
  const videos = [...element.querySelectorAll('video')];
  if (!uncropped.has(element))
    uncropped.set(element, [
      SIZED.map((name) => element.getAttribute(name) ?? ''),
      videos.map(({ style }) => style.cssText),
    ]);
  const { x, y, width, height } = box;
  const place =
    element instanceof SVGEllipseElement
      ? { cx: x + width / 2, cy: y + height / 2, rx: width / 2, ry: height / 2 }
      : box;
  for (const [name, value] of Object.entries(place)) element.setAttribute(name, String(value));
  const side = /^x\w+/.exec(element.getAttribute('preserveAspectRatio') ?? '')?.[0] ?? 'xMidYMid';
  if (element instanceof SVGImageElement)
    element.setAttribute('preserveAspectRatio', `${side} slice`);
  for (const { style } of videos) {
    [style.width, style.height] = [`${box.width}px`, `${box.height}px`];
    style.objectFit = 'cover';
  }
}
/** What the drag that goes on now has cropped. */
const cropping = new Set<Element>();
/** Take back a crop that was given up. */
function uncrop(only?: Element) {
  for (const [element, [attributes, videos]] of uncropped) {
    if (only && element !== only) continue;
    attributes.forEach((value, i) =>
      value ? element.setAttribute(SIZED[i]!, value) : element.removeAttribute(SIZED[i]!),
    );
    [...element.querySelectorAll('video')].forEach(({ style }, i) => (style.cssText = videos[i]!));
    uncropped.delete(element);
    cropping.delete(element);
  }
}
/** Show elements where drags have them. */
function carry(loaded: Loaded) {
  const moves = carried?.scene === loaded.scene.id ? carried.moves : {};
  for (const id of new Set([...Object.keys(loaded.left), ...Object.keys(moves)])) {
    const all = [loaded.left[id], moves[id]].filter((one) => one !== undefined);
    const { x, y, scaleX, scaleY, rotate } = all.reduce(after, STILL);
    const box = moves[id]?.box;
    for (const element of elementsOf(loaded, id)) {
      if (box) {
        crop(element, box);
        cropping.add(element);
        // The same drag can make it larger as a whole instead.
      } else if (moves[id] && cropping.has(element)) uncrop(element);
      const { style } = element;
      // These go before the `transform` that the player writes, which stays as it is.
      style.translate = `${x}px ${y}px`;
      style.scale = `${scaleX} ${scaleY}`;
      style.rotate = rotate ? `${rotate}deg` : '';
      style.transformOrigin ||= '0 0';
    }
  }
}
/** What drags did is in the code or the timeline now, or was given up. */
function settle(loaded: Loaded) {
  for (const id of Object.keys(loaded.left))
    for (const { style } of elementsOf(loaded, id))
      style.translate = style.scale = style.rotate = '';
  loaded.left = {};
  uncropped.clear();
  cropping.clear();
  restore(loaded);
  carry(loaded);
}
const STILL: Carried = { x: 0, y: 0, scaleX: 1, scaleY: 1 };
const after = (a: Carried, b: Carried): Carried => {
  const by = swing({ x: a.x * b.scaleX, y: a.y * b.scaleY }, b.rotate ?? 0);
  return {
    x: b.x + by.x,
    y: b.y + by.y,
    scaleX: a.scaleX * b.scaleX,
    scaleY: a.scaleY * b.scaleY,
    rotate: (a.rotate ?? 0) + (b.rotate ?? 0),
  };
};

/** The width that a text was given, as its numbers count. */
const wrapOf = (element: SVGElement) => Number(element.dataset.wrap) || null;
const partBefore = (anchor: string) => ({ middle: 0.5, end: 1 })[anchor] ?? 0;
/** How large pictures are by themselves, once that is known. */
const sizes = new Map<string, { width: number; height: number } | null>();
function sizeOf(element: SVGGraphicsElement) {
  if (!(element instanceof SVGImageElement)) {
    const video = [...element.querySelectorAll('video')].find((v) => v.style.display !== 'none');
    if (video?.videoWidth) return { width: video.videoWidth, height: video.videoHeight };
    video?.addEventListener('loadedmetadata', measure, { once: true });
    return null;
  }
  const { baseVal: src } = element.href;
  const known = sizes.get(src);
  if (known !== undefined || !src) return known ?? null;
  sizes.set(src, null);
  const picture = new Image();
  picture.onload = () => {
    const { naturalWidth: width, naturalHeight: height } = picture;
    if (!width || !height) return;
    sizes.set(src, { width, height });
    measure();
  };
  picture.src = src;
  return null;
}
/** Where a video or a picture that shows as a whole is in its box, or null when it fills that. */
function pictured(element: SVGGraphicsElement): Rect | null {
  let [across, down] = [0.5, 0.5];
  if (element instanceof SVGImageElement) {
    const { align, meetOrSlice } = element.preserveAspectRatio.baseVal;
    // From `xMinYMin`, which is 2, to `xMaxYMax`, which is 10.
    if (align < 2 || meetOrSlice !== SVGPreserveAspectRatio.SVG_MEETORSLICE_MEET) return null;
    [across, down] = [((align - 2) % 3) / 2, Math.floor((align - 2) / 3) / 2];
  } else if (element instanceof SVGForeignObjectElement) {
    const video = [...element.querySelectorAll('video')].find((v) => v.style.display !== 'none');
    // Only what `Film` draws, which fills its box, and not a page of a scene's own that has a video in it.
    if (![...element.children].every((child) => child instanceof HTMLVideoElement)) return null;
    if (video?.style.objectFit !== 'contain') return null;
    const [at] = video.style.objectPosition.split(' ');
    if (at) across = down = (parseFloat(at) || 0) / 100;
  } else return null;
  const own = sizeOf(element);
  const { x, y, width: w, height: h } = element.getBBox();
  if (!own || !w || !h) return null;
  const by = Math.min(w / own.width, h / own.height);
  const [width, height] = [own.width * by, own.height * by];
  return { x: x + (w - width) * across, y: y + (h - height) * down, width, height };
}
/**
 * The box of an element without its own `transform`. A text with a width is as wide as that, and a picture
 * that leaves a part of its box free is as large as it shows.
 */
function extent(element: SVGGraphicsElement): Rect {
  const seen = pictured(element);
  if (seen) return seen;
  const { x, y, width, height } = element.getBBox();
  if (!(element instanceof SVGTextElement)) return { x, y, width, height };
  const tall = heightOf(element) ?? { y, height };
  const wrap = wrapOf(element);
  if (!wrap) return { x, width, ...tall };
  const at = element.x.baseVal[0]?.value ?? 0;
  const left = Math.min(x, at - partBefore(getComputedStyle(element).textAnchor) * wrap);
  return { x: left, width: Math.max(wrap, x + width - left), ...tall };
}
/**
 * Where a text begins and how high it is, as its font says. The browser rounds that to the pixels of the
 * screen, so the same text would have another height in a window of another size.
 */
function heightOf(text: SVGTextElement): Pick<Rect, 'y' | 'height'> | null {
  const count = text.getNumberOfChars();
  const { font, fontSize } = getComputedStyle(text);
  const parts = [...text.querySelectorAll('tspan')];
  if (!count || !font || parts.some((part) => getComputedStyle(part).fontSize !== fontSize))
    return null;
  pen.font = font;
  const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = pen.measureText('x');
  const [first, last] = [0, count - 1].map((n) => text.getStartPositionOfChar(n).y);
  return { y: first! - up, height: last! - first! + up + down };
}
/** The corners of a box that a matrix puts somewhere, from the top left one, as the clock goes. */
function cornersOf({ x, y, width, height }: Rect, m: DOMMatrix, round = (n: number) => n): Corners {
  const corner = (right: number, low: number): [number, number] => {
    const p = new DOMPoint(x + right * width, y + low * height).matrixTransform(m);
    return [round(p.x), round(p.y)];
  };
  return [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)];
}
/** Whole thousandths of a pixel. */
const round = (n: number) => Math.round(n * 1e3) / 1e3;
/** Where an element is on the screen. */
function onScreen(element: SVGElement): Rect {
  const r = element.getBoundingClientRect();
  const exact =
    element instanceof SVGTextElement ||
    (element instanceof SVGGraphicsElement && pictured(element) !== null);
  const m = exact ? (element as SVGGraphicsElement).getScreenCTM() : null;
  if (!m) return r;
  const { x, y, width, height } = extent(element as SVGGraphicsElement);
  if (Math.abs(m.b) > 1e-6 || Math.abs(m.c) > 1e-6 || m.a <= 0 || m.d <= 0) {
    const all = cornersOf({ x, y, width, height }, m);
    const [xs, ys] = [all.map(([x]) => x), all.map(([, y]) => y)];
    const [left, top] = [Math.min(...xs), Math.min(...ys)];
    return { x: left, y: top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
  }
  return { x: m.a * x + m.e, y: m.d * y + m.f, width: m.a * width, height: m.d * height };
}

/** How the elements that are picked are drawn. */
function drawnOf(loaded: Loaded): Drawn[] {
  // The player turns things in the box that they have before anything moves or hides.
  const turns = () =>
    picked.map((id): Drawn['turns'] => {
      const element = elementsOf(loaded, id)[0];
      // What the scene itself hides has no box.
      if (!(element instanceof SVGGraphicsElement) || !element.checkVisibility()) return null;
      const { x, y, width, height } = element.getBBox();
      return { x, y, width, height };
    });
  const known = loaded.player && picked.length ? loaded.player.unposed(turns) : [];
  return picked.flatMap((id, i) => drawnAs(loaded, id, known[i] ?? null) ?? []);
}

/** How an element that is picked is drawn, which turns in the box `turns`. */
function drawnAs(loaded: Loaded, id: string, turns: Drawn['turns']): Drawn | null {
  const element = elementsOf(loaded, id)[0];
  if (!element) return null;
  const style = getComputedStyle(element);
  const number = (value: string, otherwise = 0) => {
    const read = parseFloat(value);
    return Number.isFinite(read) ? read : otherwise;
  };
  const out: Drawn = {
    id,
    box: null,
    turns,
    stands: null,
    around: [1, 0, 0, 1, 0, 0],
    ends: null,
    fill: style.fill,
    stroke: style.stroke,
    strokeWidth: number(style.strokeWidth),
    fontSize: number(style.fontSize),
    fontWeight: number(style.fontWeight, 400),
    align: style.textAnchor,
    opacity: number(element.getAttribute('opacity') ?? element.style.opacity, 1),
  };
  if (!(element instanceof SVGGraphicsElement)) return out;
  const { x, y, width, height } = extent(element);
  const outer = element.parentElement;
  const root = loaded.holder.querySelector('svg')?.getScreenCTM();
  const m = outer instanceof SVGGraphicsElement ? outer.getScreenCTM() : null;
  if (!m || !root) return out;
  // On the frame, whatever size it has on the screen.
  const onFrame = root.inverse();
  out.box = { x, y, width, height };
  const { a, b, c, d, e, f } = onFrame.multiply(m);
  out.around = [a, b, c, d, e, f].map(round) as Drawn['around'];
  const mine = element.getScreenCTM();
  if (mine && element.checkVisibility())
    out.stands = cornersOf(out.box, onFrame.multiply(mine), round);
  if (element instanceof SVGLineElement && mine) {
    const { x1, y1, x2, y2 } = element;
    const at = (x: SVGAnimatedLength, y: SVGAnimatedLength): [number, number] => {
      const p = new DOMPoint(x.baseVal.value, y.baseVal.value).matrixTransform(
        onFrame.multiply(mine),
      );
      return [round(p.x), round(p.y)];
    };
    out.ends = [at(x1, y1), at(x2, y2)];
  }
  return out;
}

const components = new Map<string, React.ComponentType>();
/** The newest code of a scene, until it is drawn or fails. */
const coming = new Map<string, Loaded>();

async function open(scene: Playable) {
  const { id } = scene;
  // The one before stays in sight until the new one is there, and when the new one does not work.
  const loaded = fresh(scene);
  coming.set(id, loaded);
  const current = () => coming.get(id) === loaded;
  try {
    const { default: Scene } = await load(scene.code, scene.pictures, scene.modules);
    if (!current()) return;
    if (typeof Scene !== 'function' && typeof Scene !== 'object')
      throw new Error('It has no default export that draws something.');
    behind.delete(id);
    if (!place(loaded.scene, Scene, loaded)) behind.add(id);
  } catch (error) {
    if (!current()) return;
    behind.add(id);
    say({ type: 'failed', id, message: words(error), shows: works(scenes.get(id)) });
  }
  coming.delete(id);
  show();
}

function remove(loaded: Loaded | undefined) {
  loaded?.player?.unmount();
  loaded?.captions?.unmount();
  loaded?.holder.remove();
}

function drop(id: string) {
  remove(scenes.get(id));
  scenes.delete(id);
  coming.delete(id);
  behind.delete(id);
}

/** Where the elements of the scene in sight are, and those that do not show at this time. */
function boxes({ holder }: Loaded): { boxes: Box[]; unseen: Box[] } {
  // This page is whole pixels wide and high, so the scene leaves a part of one free at two of its edges.
  const svg = holder.querySelector('svg');
  const m = svg?.getScreenCTM();
  const all = holder.getBoundingClientRect();
  const { width: wide, height: high } = svg?.viewBox.baseVal ?? all;
  const drawn = m && wide > 0 && high > 0;
  const [w, h] = drawn ? [m.a * wide, m.d * high] : [all.width, all.height];
  const [left, top] = drawn ? [m.e, m.f] : [0, 0];
  const copies = new Map<string, number>();
  const ways = new Map<Element, string[]>();
  const [out, unseen]: [Box[], Box[]] = [[], []];
  for (const element of holder.querySelectorAll<SVGElement>('[data-dc-id]')) {
    const id = element.dataset.dcId!;
    const copy = copies.get(id) ?? 0;
    copies.set(id, copy + 1);
    const around = element.parentElement?.closest<SVGElement>('[data-dc-id]');
    const within = around ? [...(ways.get(around) ?? []), around.dataset.dcId!] : [];
    ways.set(element, within);
    // While its words are typed, it is where the field is.
    const typed = typing?.id === id;
    const shows =
      typed || element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const r = typed ? typing!.field.getBoundingClientRect() : onScreen(element);
    if (r.width === 0 && r.height === 0) continue;
    const own = !typed && element instanceof SVGGraphicsElement ? element.getScreenCTM() : null;
    const turned = own && (Math.abs(own.b) > 1e-4 || Math.abs(own.c) > 1e-4 || own.a < 0);
    (shows ? out : unseen).push({
      ...(m &&
        turned && {
          stands: cornersOf(
            extent(element as SVGGraphicsElement),
            m.inverse().multiply(own),
            round,
          ),
        }),
      id,
      copy,
      within,
      x: (r.x - left) / w,
      y: (r.y - top) / h,
      width: r.width / w,
      height: r.height / h,
    });
  }
  return { boxes: out, unseen };
}

/** Where the caption that shows is, if there is one. */
function captionBox({ holder }: Loaded): Rect | null {
  const { clientWidth: w, clientHeight: h } = document.documentElement;
  const r = holder.querySelector('[data-caption]')?.getBoundingClientRect();
  return r?.width ? { x: r.x / w, y: r.y / h, width: r.width / w, height: r.height / h } : null;
}

let measuring = 0;
function measure() {
  cancelAnimationFrame(measuring);
  measuring = requestAnimationFrame(() => {
    const loaded = shown.id === null ? undefined : scenes.get(shown.id);
    if (!loaded?.player || !shown.still) return;
    say({
      type: 'boxes',
      id: shown.id!,
      time: shown.time,
      ...boxes(loaded),
      caption: captionBox(loaded),
      drawn: drawnOf(loaded),
    });
  });
}

/** The scene whose videos play by themselves. */
let playing: string | null = null;

function show() {
  const plays = shown.still ? null : shown.id;
  // One that is left stops there, or its videos would go on behind the next one.
  if (playing !== null && playing !== plays && playing !== shown.id)
    scenes.get(playing)?.player?.seek(0);
  playing = plays;
  const { over } = shown;
  const before =
    over && shown.id !== null && scenes.has(shown.id) ? scenes.get(over.id) : undefined;
  if (before?.player && !before.broken) {
    const now = scenes.get(shown.id!)!;
    if (behindIt?.player !== before.player) {
      before.player.seek(over!.time);
      before.captions?.seek(over!.time);
    }
    behindIt = { id: over!.id, player: before.player };
    takeOver(over!, now.holder, before.holder, paper);
  } else if (behindIt) {
    behindIt = null;
    for (const { holder } of scenes.values()) stand(holder);
  }
  for (const [id, { holder, player, captions }] of scenes) {
    holder.toggleAttribute('data-shown', id === shown.id || id === behindIt?.id);
    if (id !== shown.id || !player) continue;
    try {
      player.seek(shown.time, !shown.still);
      captions?.seek(shown.time);
    } catch (error) {
      say({ type: 'failed', id, message: words(error), shows: false });
    }
  }
  if (shown.still) measure();
}

const plays = ({ tracks = {} }: Timeline, src: string) =>
  Object.values(tracks).some((track) => track.film?.some((piece) => piece.src === src));

/** Show a video that came, or came again because its file changed. */
function setFilm(src: string, file: Blob) {
  const old = films.get(src);
  films.set(src, URL.createObjectURL(file));
  for (const loaded of [...scenes.values()]) {
    const Scene = components.get(loaded.scene.id);
    if (Scene && plays(loaded.scene.timeline, src)) place(loaded.scene, Scene);
  }
  if (old) URL.revokeObjectURL(old);
  show();
}

/** The field over an element whose words the person types. */
let typing: {
  id: string;
  copy: number;
  /** What it said before. */
  began: string;
  field: HTMLElement;
  /** What holds the field and turns it, or the field itself. */
  over: HTMLElement;
  /** How many letters came to it by themselves while there can still be some on their way by the page. */
  ahead: number | null;
  /** How many it had when they were counted last. */
  long: number;
  /** What the page has of it. */
  said: string;
  words: () => { text: string; x: number | null; y?: number; wrap: number | null };
} | null = null;
const hide = document.getElementById('typing')!;

const bare = (words = '') => words?.replace(/\s+/g, '');

function stopTyping() {
  if (!typing) return;
  tellWords();
  const { over, id, copy, said, began } = typing;
  const { x, y } = typing.words();
  // Taking the field away blurs it, which comes here again.
  typing = null;
  over.remove();
  hide.textContent = '';
  // The scene itself comes with the words a moment later, or once the engine is there again.
  const loaded = shown.id === null ? undefined : scenes.get(shown.id);
  const element = loaded && elementsOf(loaded, id)[copy];
  const only = element?.childNodes.length === 1 ? element.firstChild : null;
  if (said !== began && y === undefined && !/[\n\v]/.test(said) && only instanceof Text) {
    loaded!.said ??= { at: only, was: only.data };
    only.data = said;
  }
  // The scene can have them already, when they were saved in a pause.
  else if (said !== began && !copy && bare(element?.textContent) !== bare(said))
    flow({ type: 'flow', n: 0, id, text: said, ...(y !== undefined && { x: x!, y }), shows: true });
  say({ type: 'typed' });
  if (shown.still) measure();
}

const parts = new Intl.Segmenter();
/** How many letters there are, as the caret goes over them. */
const lettersOf = (words: string) => [...parts.segment(words)].length;
/** Count the letters that the field has got by itself. */
function counted() {
  if (!typing) return;
  const long = lettersOf(typing.field.textContent!);
  if (typing.ahead !== null) typing.ahead = Math.max(0, typing.ahead + long - typing.long);
  typing.long = long;
}
/** What came by way of the page was typed before what the field has got by itself meanwhile. */
function before(text: string) {
  const ahead = typing?.ahead ?? 0;
  const at = getSelection()!;
  const move = (way: 'backward' | 'forward') => {
    for (let i = 0; i < ahead; i++) at.modify('move', way, 'character');
  };
  move('backward');
  typeInto(text);
  // Putting it there is no letter that came by itself.
  if (typing) {
    typing.long = lettersOf(typing.field.textContent!);
    if (typing.ahead !== null) typing.ahead = ahead;
  }
  move('forward');
}
/** Letters that did not come to the field by themselves. None takes one away. */
function typeInto(text: string) {
  if (!typing) return;
  const { field } = typing;
  const was = field.textContent;
  // The browser may not do it while the page still has the keys.
  if (document.execCommand(text ? 'insertText' : 'delete', false, text)) return;
  if (field.textContent !== was) return;
  const at = getSelection()!;
  if (!field.contains(at.anchorNode)) at.selectAllChildren(field);
  if (!text && at.isCollapsed) at.modify('extend', 'backward', 'character');
  at.deleteFromDocument();
  if (text) {
    const letters = document.createTextNode(text);
    at.getRangeAt(0).insertNode(letters);
    at.collapse(letters, text.length);
  }
  field.normalize();
  tellWords();
  measure();
}
// A key can come to this frame before the field has it.
addEventListener(
  'keydown',
  (e) => {
    if (!typing || e.composedPath().includes(typing.field) || e.isComposing) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.length !== 1 && e.key !== 'Backspace') return;
    e.preventDefault();
    typing.field.focus();
    typeInto(e.key.length === 1 ? e.key : '');
    counted();
  },
  true,
);

function tellWords() {
  if (!typing) return;
  const { text, ...lines } = typing.words();
  if (text !== typing.said) say({ type: 'typing', text, ...lines });
  typing.said = text;
}

/** What decides where the lines of a text are broken, in the pixels of the screen. */
interface Room {
  style: CSSStyleDeclaration;
  /** How many of them one of its own numbers is. */
  scale: number;
  size: number;
  spacing: number;
  /** Where it is on the screen, or would be if it stood level. */
  box: Rect;
  /** Where its lines begin, or null when it can only have the lines it has. */
  x: number | null;
  /** How wide it may get before its lines are broken. */
  limit: number;
  wraps: boolean;
  width: (words: string) => number;
}
const pen = document.createElement('canvas').getContext('2d')!;

/** Where something would be on the screen if it was turned back around its middle, and how far it is turned. */
function levelOf(element: SVGElement): { box: Rect; turned: number } {
  const m = element instanceof SVGTextElement ? element.getScreenCTM() : null;
  const straight = { box: element.getBoundingClientRect(), turned: 0 };
  if (!m || (Math.abs(m.b) < 1e-6 && m.a > 0)) return straight;
  const scale = Math.hypot(m.a, m.b);
  // Mirrored, or leaning over.
  if (Math.hypot(m.a - m.d, m.b + m.c) > 0.01 * scale) return straight;
  const own = element as SVGTextElement;
  const { x, y, width, height } = wrapOf(own) ? extent(own) : own.getBBox();
  const middle = new DOMPoint(x + width / 2, y + height / 2).matrixTransform(m);
  const [w, h] = [width * scale, height * scale];
  const box = { x: middle.x - w / 2, y: middle.y - h / 2, width: w, height: h };
  return { box, turned: (Math.atan2(m.b, m.a) * 180) / Math.PI };
}

function roomOf(
  { scene }: Loaded,
  element: SVGElement,
  /** Other letters and another width than it has, as its numbers count. */
  as: { size?: number; wrap?: number; x?: number } = {},
): Room {
  const style = getComputedStyle(element);
  const { box, turned } = levelOf(element);
  const { clientWidth: wide } = document.documentElement;
  // The scene is drawn at one size and shown at another.
  const m = element instanceof SVGGraphicsElement ? element.getScreenCTM() : null;
  const scale = m ? Math.hypot(m.a, m.b) : wide / scene.width;
  const had = parseFloat(style.fontSize) || 0;
  const size = (as.size ?? had) * scale;
  const spacing = style.letterSpacing === 'normal' ? 0 : parseFloat(style.letterSpacing) * scale;
  // A text that leans over or is mirrored keeps to the lines it has.
  const level =
    element instanceof SVGTextElement && m !== null && (turned !== 0 || Math.abs(m.b) < 1e-6);
  const x = level ? (as.x ?? element.x.baseVal[0]?.value ?? 0) : null;
  const wrap = as.wrap ?? wrapOf(element);
  // Without a width of its own, it goes on as far as the frame has room.
  const at = turned
    ? box.x + partBefore(style.textAnchor) * box.width
    : level
      ? m.a * x! + m.e
      : box.x;
  const room = {
    middle: 2 * Math.min(at, wide - at) - 0.08 * wide,
    end: at - 0.04 * wide,
    start: 0.96 * wide - at,
  }[style.textAnchor as 'start']!;
  // Read now: once the scene is drawn anew, the style of an element that is gone says nothing.
  const letters = `${style.fontStyle} ${style.fontWeight} ${size}px ${style.fontFamily}`;
  const width = (words: string) => {
    pen.font = letters;
    return pen.measureText(words).width + spacing * words.length;
  };
  return {
    style,
    scale,
    size,
    spacing,
    box,
    x,
    // What is wider already may stay so, unless its letters get another size.
    limit: wrap ? wrap * scale : as.size ? room : Math.max(room, box.width + 1),
    wraps: x !== null && (wrap !== null || room > 0.25 * wide),
    width,
  };
}
/** Words with their lines broken where the room ends. */
function broken(words: string, room: Room, wrap: number | null): Lines {
  const { x, limit, scale, width } = room;
  const text = room.wraps ? wrapped(words, limit, width) : words;
  // One that had to be broken keeps to that width from then on.
  const now = wrap ?? (text.includes(SOFT) ? Math.round(limit / scale) : null);
  return { text, x: x!, wrap: now };
}

/** Give a text its lines, each of them in an element of its own. */
function pour(into: SVGTextElement, lines: Lines) {
  into.setAttribute('x', String(lines.x));
  if (lines.wrap) into.dataset.wrap = String(lines.wrap);
  const parts = lines.text.split(/[\n\v]/).map((line, i) => {
    const part = document.createElementNS('http://www.w3.org/2000/svg', 'tspan');
    part.setAttribute('x', String(lines.x));
    if (i) part.setAttribute('dy', `${LEADING}em`);
    part.textContent = line || '\u00a0';
    return part;
  });
  into.replaceChildren(...parts);
}

function flow({ n, id, text, size, wrap, x, y, shows }: Extract<ToFrame, { type: 'flow' }>) {
  const loaded = shown.id === null ? undefined : scenes.get(shown.id);
  const element = loaded && elementsOf(loaded, id)[0];
  const as = { size, wrap, x };
  const room = element && roomOf(loaded!, element, as);
  const lines = room?.x != null ? broken(flat(text), room, wrap ?? wrapOf(element!)) : null;
  if (!lines || !shows) return say({ type: 'flowed', n, lines });
  // What is drawn instead goes with the scene's old drawing, once the change is in the code.
  const own = element as SVGTextElement;
  const before = loaded!.instead?.id === id ? loaded!.instead : null;
  before?.drawing.remove();
  // The player moves and turns it as it does the other.
  const drawing = loaded!.player!.unposed(() => own.cloneNode(false)) as SVGTextElement;
  pour(drawing, lines);
  if (y !== undefined) drawing.setAttribute('y', String(y));
  // As the scene that it is in, which can be out of sight.
  drawing.style.visibility = '';
  own.style.visibility = 'hidden';
  own.after(drawing);
  loaded!.instead = { id, own, drawing };
  const { x: left, y: top, width, height } = drawing.getBBox();
  const box = { x: left, y: top, width, height };
  say({ type: 'flowed', n, lines: { ...lines, box, room: extent(drawing) } });
  measure();
}
/** Take away what was drawn instead of a text. */
function restore(loaded: Loaded) {
  if (loaded.said) loaded.said.at.data = loaded.said.was;
  loaded.said = null;
  if (!loaded.instead) return;
  loaded.instead.drawing.remove();
  loaded.instead.own.style.visibility = '';
  loaded.instead = null;
}

/**
 * Where a text that is turned has to be for its first line to stay where it is, whatever it says, since it
 * turns around the middle of its letters. Null when it does so by itself.
 */
function keeping(id: string, { scene }: Loaded, own: SVGTextElement, before: Lines) {
  const track = scene.timeline.tracks?.[id];
  const at = own.y.baseVal[0]?.value;
  if (!track || at === undefined) return null;
  const { origin } = poseAt(track, shown.time, scene.height, ADDED);
  const [none, one] = [0, 1].map((size) => ({ x: 0, y: 0, width: size, height: size }));
  const any = steady(track, origin, none!, one!);
  if (Math.hypot(any.x, any.y) < 1e-6) return null;
  // Measured beside the scene, which is drawn anew while someone types.
  const paper = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  paper.setAttribute('class', 'measuring');
  const drawing = own.cloneNode(false) as SVGTextElement;
  const { fontFamily, fontSize, fontStyle, fontWeight, letterSpacing, textAnchor } =
    getComputedStyle(own);
  const letters = { fontFamily, fontSize, fontStyle, fontWeight, letterSpacing, textAnchor };
  Object.assign(drawing.style, letters);
  paper.append(drawing);
  const boxOf = (lines: Lines) => {
    pour(drawing, lines);
    document.body.append(paper);
    const { x, y, width, height } = drawing.getBBox();
    paper.remove();
    return { x, y, width, height };
  };
  const was = boxOf(before);
  return (lines: Lines) => {
    const by = steady(track, origin, was, boxOf(lines));
    return { x: Math.round(lines.x + by.x), y: Math.round(at + by.y) };
  };
}

/** `typed` is what the person typed before the field was there. */
function startTyping(id: string, copy: number, before: string, typed: string, moves: boolean) {
  stopTyping();
  const loaded = shown.id === null ? undefined : scenes.get(shown.id);
  const element = loaded && elementsOf(loaded, id)[copy];
  if (!element) return say({ type: 'typed' });
  const room = roomOf(loaded, element);
  const { style, size, spacing, scale, x, limit, wraps } = room;
  const wrap = wrapOf(element);
  const text = flat(before);
  const { turned } = levelOf(element);
  const box = wrap && !turned ? onScreen(element) : room.box;
  const { clientWidth: wide } = document.documentElement;
  const field = document.createElement('div');
  field.className = 'typing';
  field.contentEditable = 'plaintext-only';
  field.setAttribute('role', 'textbox');
  field.setAttribute('aria-label', 'Words');
  field.setAttribute('aria-multiline', 'true');
  field.textContent = typed || text;
  const under = before.split(/[\n\v]/).length - 1;
  const high = box.height - under * LEADING * size;
  Object.assign(field.style, {
    fontFamily: style.fontFamily,
    fontSize: `${size}px`,
    fontWeight: style.fontWeight,
    fontStyle: style.fontStyle,
    letterSpacing: `${spacing}px`,
    color: style.fill,
    caretColor: style.fill,
    lineHeight: `${LEADING * size}px`,
    top: `${box.y + (high - LEADING * size) / 2}px`,
  });
  const anchor = style.textAnchor;
  if (anchor === 'middle') {
    field.style.left = `${box.x + box.width / 2}px`;
    field.style.transform = 'translateX(-50%)';
    field.style.textAlign = 'center';
  } else if (anchor === 'end') {
    field.style.right = `${wide - box.x - box.width}px`;
    field.style.textAlign = 'right';
  } else {
    field.style.left = `${box.x}px`;
  }
  // A little more than the lines have, since the browser rounds in its own way.
  field.style.maxWidth = wraps ? `${limit + 1}px` : 'none';
  if (wrap) field.style.width = `${wrap * scale + 1}px`;
  const level = element instanceof SVGTextElement ? element.y.baseVal[0]?.value : undefined;
  const keep =
    moves && x !== null && !copy
      ? keeping(id, loaded, element as SVGTextElement, { text: before, x, wrap })
      : null;
  const words = () => {
    // The browser ends the last line with a break that does not show.
    const now = field.innerText.replace(/\n$/, '');
    const same = now === text;
    const lines = same ? { text: before, x: x!, wrap } : broken(now, room, wrap);
    if (!keep) return { text: lines.text, x, wrap: lines.wrap };
    return { text: lines.text, wrap: lines.wrap, ...(same ? { x, y: level } : keep(lines)) };
  };
  // It stands as the text does, and its first line stays where it is.
  const over = turned ? document.createElement('div') : field;
  if (turned) {
    over.className = 'typing-turned';
    over.append(field);
    over.style.transform = `rotate(${turned}deg)`;
    over.style.transformOrigin = `${box.x + box.width / 2}px ${box.y + box.height / 2}px`;
  }
  // Where its code cannot say another place, it goes on turning around the middle of its letters.
  const around = element.parentElement;
  const m = around instanceof SVGGraphicsElement ? around.getScreenCTM() : null;
  const track = loaded.scene.timeline.tracks?.[id];
  const spins = track && poseAt(track, shown.time, loaded.scene.height, ADDED).rotate;
  const follows = turned && spins && !keep && !wrap && m && Math.abs(m.b) < 1e-6;
  document.body.append(over);
  const middle = () => field.offsetLeft + (anchor === 'middle' ? 0 : field.offsetWidth / 2);
  const began = middle();
  hide.textContent = `.scene [data-dc-id="${CSS.escape(id)}"] { visibility: hidden !important; }`;
  typing = {
    id,
    copy,
    began: before,
    said: before,
    field,
    ahead: 0,
    long: lettersOf(field.textContent!),
    over,
    words,
  };
  getSelection()?.selectAllChildren(field);
  if (typed) getSelection()?.collapseToEnd();
  // The page gives the keys to this frame once it hears that the field is there.
  if (document.hasFocus()) field.focus();
  else addEventListener('focus', () => typing?.field === field && field.focus(), { once: true });
  say({ type: 'field' });
  tellWords();
  measure();
  field.addEventListener('beforeinput', ({ inputType }) => {
    // What is picked goes when something is put in its place.
    if (typing && inputType.startsWith('insert')) typing.long -= lettersOf(String(getSelection()));
  });
  field.addEventListener('input', () => {
    counted();
    if (follows)
      over.style.transformOrigin = `${box.x + box.width / 2 + middle() - began}px ${box.y + box.height / 2}px`;
    tellWords();
    measure();
  });
  field.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    // Enter begins a line where the text can have one. Escape keeps what was typed so far, as everywhere
    // on the canvas; undo takes it back.
    const ends = e.key === 'Enter' && (x === null || e.ctrlKey || e.metaKey);
    if (!ends && e.key !== 'Escape') return;
    e.preventDefault();
    stopTyping();
  });
  field.addEventListener('blur', () => stopTyping());
}
// The caret at the edge of a long line would pull the whole scene aside.
addEventListener('scroll', () => scrollTo(0, 0));

channel.port1.onmessage = ({ data }: MessageEvent<ToFrame>) => {
  switch (data.type) {
    case 'letters':
      document.getElementById('letters')!.textContent = data.letters;
      break;
    case 'look':
      setKit(data.look.module);
      document.getElementById('fonts')!.textContent = data.look.fonts;
      document.getElementById('letters')!.textContent = data.look.letters ?? '';
      paper = document.body.style.background = data.look.paper;
      ({ font } = data.look);
      // What a scene says without a font of its own, as an export has it.
      document.body.style.fontFamily = font;
      scenes.forEach(caption);
      show();
      break;
    case 'scene':
      void open(data.scene);
      break;
    case 'timeline': {
      const next = coming.get(data.id);
      if (next) next.scene = { ...next.scene, timeline: data.timeline, length: data.length };
      const loaded = scenes.get(data.id);
      if (!loaded) break;
      const longer = loaded.scene.length !== data.length;
      loaded.scene = { ...loaded.scene, timeline: data.timeline, length: data.length };
      const Scene = components.get(data.id);
      // A scene can read how long it is.
      if (Scene && (longer || loaded.broken)) place(loaded.scene, Scene);
      else loaded.player?.setTimeline(data.timeline);
      settle(loaded);
      if (data.id === shown.id) show();
      break;
    }
    case 'gone':
      drop(data.id);
      break;
    case 'film':
      setFilm(data.src, data.file);
      break;
    case 'captions': {
      const [was, before] = [captions, voiced];
      const other = JSON.stringify(captionLook) !== JSON.stringify(data.look);
      captions = data.cues;
      captionLook = data.look;
      voiced = data.voiced;
      const same = (id: string) =>
        JSON.stringify(was[id]) === JSON.stringify(captions[id]) &&
        before.includes(id) === voiced.includes(id);
      for (const [id, loaded] of scenes) if (other || !same(id)) caption(loaded);
      show();
      break;
    }
    case 'show':
      shown = data;
      show();
      break;
    case 'picked':
      picked = data.ids;
      if (shown.still) measure();
      break;
    case 'carry': {
      const before = carried;
      carried = Object.keys(data.moves).length ? data : null;
      const loaded = scenes.get(data.scene);
      if (loaded) {
        // What is not carried any more goes back.
        for (const id of Object.keys(before?.moves ?? {})) loaded.left[id] ??= STILL;
        if (!carried) {
          uncrop();
          settle(loaded);
        } else carry(loaded);
      }
      if (shown.still) measure();
      break;
    }
    case 'dropped': {
      const loaded = carried && scenes.get(carried.scene);
      if (loaded)
        for (const [id, move] of Object.entries(carried!.moves))
          loaded.left[id] = after(loaded.left[id] ?? STILL, move);
      carried = null;
      cropping.clear();
      break;
    }
    case 'flow':
      flow(data);
      break;
    case 'type':
      startTyping(data.id, data.copy, data.text, data.typed, data.moves);
      break;
    case 'more':
      before(data.text);
      break;
    case 'keys':
      if (typing) typing.ahead = null;
      break;
    case 'typed':
      stopTyping();
      break;
  }
};
addEventListener('resize', () => shown.still && measure());
document.fonts.addEventListener('loadingdone', () => shown.still && measure());
// Said before any scene's code runs, so the page knows that it is this script it talks to.
parent.postMessage({ type: 'ready' } satisfies FromFrame, '*', [channel.port2]);
