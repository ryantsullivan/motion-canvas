// Captions in the picture. The preview's frame and the renderer both wrap a scene in this, so an export
// has them just where the canvas showed them. Neither can measure text before it is drawn, so lines
// break by how wide letters are on average.

/** Characters that are as wide as they are high. */
const WIDE =
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\ud83c-\ud83e][\udc00-\udfff]/;

const room = (text) => Array.from(text).reduce((sum, c) => sum + (WIDE.test(c) ? 2 : 1), 0);

/** Pieces that a line can end after: words, and single characters where a script has no spaces. */
const pieces = (line) =>
  line
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((word) => {
      if (!WIDE.test(word)) return [{ text: word, space: true }];
      return Array.from(word).map((text, i) => ({ text, space: i === 0 }));
    });

function fill(all, most) {
  const lines = [];
  let line = '';
  for (const { text, space } of all) {
    const longer = line && space ? `${line} ${text}` : line + text;
    if (line && room(longer) > most) {
      lines.push(line);
      line = text;
    } else line = longer;
  }
  return line ? [...lines, line] : lines;
}

/** The lines of a caption, as few as there is room for and about as long as each other. */
export function linesOf(text, most) {
  return text.split('\n').flatMap((part) => {
    const all = pieces(part);
    const lines = fill(all, most);
    if (lines.length < 2) return lines;
    let width = Math.ceil(room(part) / lines.length);
    while (width < most && fill(all, width).length > lines.length) width++;
    return fill(all, Math.min(width, most));
  });
}

/** The caption at a time: the one that began last. */
export const captionAt = (cues, time) =>
  cues.filter(({ at, until }) => at <= time + 0.0005 && time < until - 0.0005).at(-1);

/** How high the letters are, as a part of the shorter side of the frame. */
const SIZES = { small: 0.034, normal: 0.044, large: 0.06 };

const isDark = (color) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 < 110;
};

/** A scene with its captions over it, in the part of it that shows. `react` and `motion` are what `react` and `@motion` export. */
export function captioned(
  Scene,
  cues,
  { left = 0, top = 0, width, height, font, size: large, place, color, behind },
  react,
  motion,
) {
  const { createElement: h, Fragment } = react;
  const size = Math.round(Math.min(width, height) * (SIZES[large] ?? SIZES.normal));
  const fill = /^#[\da-f]{6}$/i.test(color) ? color : '#ffffff';
  // An average letter is a little over half as wide as the font is high.
  const most = Math.max(8, Math.min(42, Math.floor((width * 0.86) / (size * 0.54))));
  // On a tall frame, apps put their own words over the lowest part.
  const bottom = Math.round(height * (height > width ? 0.84 : 0.93));
  const step = Math.round(size * 1.3);
  /** Where the first line stands, for this many lines. */
  const first = (lines) => {
    if (place === 'top') return Math.round(height * 0.07) + size;
    if (place === 'middle') return Math.round(height / 2 - ((lines - 1) * step) / 2 + size * 0.36);
    return bottom - (lines - 1) * step;
  };
  function Captions() {
    const caption = captionAt(cues, motion.useTime());
    if (!caption) return null;
    const lines = linesOf(caption.text, most);
    const top1 = top + first(lines.length);
    const back = isDark(fill) ? '#ffffff' : '#101010';
    return h(
      'g',
      {
        'data-fixed': '',
        'data-caption': '',
        fontFamily: font,
        fontSize: size,
        fontWeight: 600,
        textAnchor: 'middle',
        fill,
        // Readable on any picture, light or dark, and no heavier than that takes.
        ...(behind !== 'band' &&
          behind !== 'none' && {
            stroke: back,
            strokeOpacity: 0.82,
            strokeWidth: Math.round(size * 0.14),
            strokeLinejoin: 'round',
            style: { paintOrder: 'stroke' },
          }),
      },
      // From edge to edge, since how wide the words are is not known here.
      behind === 'band' &&
        h('rect', {
          x: left,
          y: top1 - Math.round(size * 1.35),
          width,
          height: (lines.length - 1) * step + Math.round(size * 2.05),
          fill: back,
          fillOpacity: 0.72,
        }),
      ...lines.map((line, i) =>
        h('text', { key: i, x: left + width / 2, y: top1 + i * step }, line),
      ),
    );
  }
  const scene = h(Scene);
  return () => h(Fragment, null, scene, h(Captions));
}
