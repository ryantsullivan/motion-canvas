// What things are called on the page.
import { flat } from './lines';
import { numberOf } from './numbers';
import type { Element } from './studio';

/** "the-ask" and "byMonth" as words: "The ask", "By month". */
export function words(id: string): string {
  const plain = id
    .replace(/^-+/, '')
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .trim()
    .toLowerCase();
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}

const KINDS: Record<string, string> = {
  text: 'Text',
  tspan: 'Text',
  rect: 'Box',
  circle: 'Circle',
  ellipse: 'Oval',
  line: 'Line',
  path: 'Shape',
  polygon: 'Shape',
  polyline: 'Line',
  image: 'Picture',
  Film: 'Video',
  g: 'Group',
};

/** Whether it is a plain box that fills the frame. */
export const isBackground = (
  { name, props, repeated }: Element,
  { width, height }: { width: number; height: number },
) => {
  const at = (prop: string) => {
    const own = props[prop];
    return own && 'value' in own ? own.value : own ? NaN : 0;
  };
  return (
    name === 'rect' &&
    !repeated &&
    !props.transform &&
    at('x') === 0 &&
    at('y') === 0 &&
    [width, '100%'].includes(at('width') as number) &&
    [height, '100%'].includes(at('height') as number)
  );
};

/** What an element is called: its own name when it has one, or else its words or its kind. */
export function called(
  element: Element | undefined,
  id: string,
  frame?: { width: number; height: number },
): string {
  // An id that was made up for it, such as `text-03e9d1`, says nothing.
  const tag = element?.name.split(/[.:]/).at(-1)!.toLowerCase();
  const made =
    (tag !== undefined &&
      id.startsWith(`${tag}-`) &&
      /^[0-9a-f]{6}$/.test(id.slice(tag.length + 1))) ||
    // So does the one that Insert gives, or a paste.
    (element?.texts.length && /^(text|heading)(-\d+)?$/.test(id));
  if (!element || (element.pinned && !made)) return words(id);
  const said = flat(element.texts.join(' ')).trim();
  if (said) return said.length > 32 ? `${said.slice(0, 31).trimEnd()}…` : said;
  if (frame && isBackground(element, frame)) return 'Background';
  const [across, down] = ['rx', 'ry'].map((radius) => numberOf(element, radius));
  if (element.name === 'ellipse' && across !== undefined && across === down) return KINDS.circle!;
  return KINDS[element.name] ?? words(element.name);
}

export const PRESETS: [string, string][] = [
  ['fade', 'Fade'],
  ['rise', 'Rise'],
  ['drop', 'Drop'],
  ['slide-left', 'Slide left'],
  ['slide-right', 'Slide right'],
  ['scale', 'Scale'],
  ['grow-up', 'Grow up'],
  ['grow-right', 'Grow right'],
  ['draw', 'Draw the lines'],
  ['cut', 'All at once'],
];

/** For charts and diagrams, which come part by part. */
export const PART_BY_PART: [string, string] = ['build', 'Part by part'];

export const EASES: [string, string][] = [
  ['in-out', 'Ease in and out'],
  ['out', 'Ease out'],
  ['in', 'Ease in'],
  ['linear', 'Even'],
  ['back', 'Overshoot'],
  ['hold', 'Jump'],
];

interface Property {
  label: string;
  unit?: string;
  step: number;
  min?: number;
  max?: number;
  /** What it is when nothing changes it. */
  rest: number | string;
  /** How many of the shown units one of the file's is. */
  times?: number;
}

export const PROPERTIES: Record<string, Property> = {
  x: { label: 'Move across', unit: 'px', step: 10, rest: 0 },
  y: { label: 'Move down', unit: 'px', step: 10, rest: 0 },
  scale: { label: 'Size', unit: '%', step: 5, min: 0, rest: 1, times: 100 },
  scaleX: { label: 'Width', unit: '%', step: 5, min: 0, rest: 1, times: 100 },
  scaleY: { label: 'Height', unit: '%', step: 5, min: 0, rest: 1, times: 100 },
  rotate: { label: 'Turn', unit: '°', step: 5, rest: 0 },
  opacity: { label: 'Opacity', unit: '%', step: 5, min: 0, max: 100, rest: 1, times: 100 },
  draw: { label: 'Lines drawn', unit: '%', step: 5, min: 0, max: 100, rest: 1, times: 100 },
  blur: { label: 'Blur', unit: 'px', step: 2, min: 0, max: 1000, rest: 0 },
  fill: { label: 'Fill', step: 1, rest: '#000000' },
  stroke: { label: 'Outline', step: 1, rest: '#000000' },
};

/** What a chart itself reads from its track. */
PROPERTIES['--state'] = { label: 'Between its states', step: 1, min: 0, rest: 0 };
PROPERTIES['--pick'] = { label: 'Points out', step: 1, rest: '' };

export const propertyOf = (name: string): Property =>
  PROPERTIES[name] ?? { label: words(name), step: 1, rest: 0 };
