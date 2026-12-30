// The pieces of a video on the timeline. Each is a part of a file: what plays from `in` to `out` in it is
// on the frame from `at` on. Everything here gives back new pieces, and no file is ever changed.
import type { Piece, Track } from '@canvas/design/motion';
import { ms } from './json';

export type { Piece };

/** The shortest a piece can be made. */
export const SHORTEST = 0.1;

export const piecesOf = (track: Track | undefined): readonly Piece[] => track?.film ?? [];
export const lengthOfPiece = (piece: Piece) => piece.out - (piece.in ?? 0);
export const endOf = (piece: Piece) => piece.at + lengthOfPiece(piece);

/** Pieces as the file writes them: in time order, to the millisecond, without what says nothing. */
export const plainPieces = (pieces: readonly Piece[]): Piece[] =>
  [...pieces]
    .sort((a, b) => a.at - b.at)
    .map(({ at, in: from, out, gain, muted, ...rest }) => ({
      ...rest,
      at: ms(at),
      ...(from ? { in: ms(from) } : {}),
      out: ms(out),
      ...(gain ? { gain: Math.round(gain * 10) / 10 } : {}),
      ...(muted ? { muted } : {}),
    }));

const changed = (pieces: readonly Piece[], index: number, piece: Piece) =>
  pieces.map((was, i) => (i === index ? piece : was));

/** The room that a piece has between the ones beside it, inside a scene of `length` seconds. */
function room(pieces: readonly Piece[], index: number, length: number): [number, number] {
  const [before, after] = [pieces[index - 1], pieces[index + 1]];
  return [before ? endOf(before) : 0, after ? after.at : length];
}

/** Have a piece start at another time. The last one can go on past the end of the scene. */
export function movePiece(pieces: readonly Piece[], index: number, at: number, length: number) {
  const piece = pieces[index]!;
  const [from, to] = room(pieces, index, length);
  const last = index === pieces.length - 1;
  const latest = Math.max(from, to - (last ? SHORTEST : lengthOfPiece(piece)));
  return changed(pieces, index, { ...piece, at: ms(Math.min(Math.max(from, at), latest)) });
}

/** Have a piece begin or end at another time of the scene, as far as its file goes. */
export function trimPiece(
  pieces: readonly Piece[],
  index: number,
  side: 'start' | 'end',
  to: number,
  /** How long the file is, when that is known. */
  file = Infinity,
) {
  const piece = pieces[index]!;
  const [from, until] = room(pieces, index, Infinity);
  const start = piece.in ?? 0;
  if (side === 'start') {
    const earliest = Math.max(from, piece.at - start);
    const at = Math.max(Math.min(to, endOf(piece) - SHORTEST), earliest);
    return changed(pieces, index, { ...piece, at: ms(at), in: ms(start + at - piece.at) });
  }
  const latest = Math.min(until, piece.at + Math.max(file, piece.out) - start);
  const end = Math.min(Math.max(to, piece.at + SHORTEST), latest);
  return changed(pieces, index, { ...piece, out: ms(start + end - piece.at) });
}

/** Which piece a time is well inside of, so that it can be cut there. */
export const cutAt = (pieces: readonly Piece[], time: number) =>
  pieces.findIndex((p) => time >= p.at + SHORTEST - 1e-6 && time <= endOf(p) - SHORTEST + 1e-6);

/** Cut the piece that plays at a time in two, or null when nothing can be cut there. */
export function splitPieces(pieces: readonly Piece[], time: number): Piece[] | null {
  const index = cutAt(pieces, time);
  const piece = pieces[index];
  if (!piece) return null;
  const cut = ms((piece.in ?? 0) + time - piece.at);
  return pieces.flatMap((was, i) =>
    i === index
      ? [
          { ...piece, out: cut },
          { ...piece, at: ms(time), in: cut },
        ]
      : [was],
  );
}

/** Take a piece away. What comes after it stays where it is. */
export const withoutPiece = (pieces: readonly Piece[], index: number) =>
  pieces.filter((_, i) => i !== index);

/** How long nothing plays before a piece. */
export function gapBefore(pieces: readonly Piece[], index: number): number {
  const piece = pieces[index];
  return piece ? ms(piece.at - room(pieces, index, Infinity)[0]) : 0;
}

/** Have a piece and all after it come sooner, so that it follows the one before at once. */
export function closeGap(pieces: readonly Piece[], index: number): Piece[] {
  const gap = gapBefore(pieces, index);
  return pieces.map((piece, i) => (i < index ? piece : { ...piece, at: ms(piece.at - gap) }));
}

/** How loud a piece is in percent, as people know it from other players, and back in decibels. */
export const percentOf = (gain = 0) => Math.round(10 ** (gain / 20) * 100);
export const gainOf = (percent: number) =>
  percent <= 0 ? -60 : Math.max(-60, Math.min(12, 20 * Math.log10(percent / 100)));

/** Where a video or a photo is on the frame. */
export interface Place {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const PLACES: [name: string, label: string][] = [
  ['whole', 'The whole frame'],
  ['middle', 'In the middle'],
  ['left', 'Left half'],
  ['right', 'Right half'],
  ['top', 'Upper half'],
  ['bottom', 'Lower half'],
  ['corner', 'Small, in the corner'],
];

/** The box of a place. In the middle, it has the shape of what is in it. */
export function boxOf(
  place: string,
  frame: { width: number; height: number },
  shape = frame.width / frame.height,
): Place {
  const { width: w, height: h } = frame;
  const [halfW, halfH] = [Math.round(w / 2), Math.round(h / 2)];
  switch (place) {
    case 'left':
      return { x: 0, y: 0, width: halfW, height: h };
    case 'right':
      return { x: w - halfW, y: 0, width: halfW, height: h };
    case 'top':
      return { x: 0, y: 0, width: w, height: halfH };
    case 'bottom':
      return { x: 0, y: h - halfH, width: w, height: halfH };
    case 'corner': {
      // Low on the right, where it leaves the captions in the middle free.
      const width = Math.round(w > h ? w * 0.2 : w * 0.34);
      const height = Math.round(width / shape);
      const beside = Math.round(Math.min(w, h) * 0.05);
      return { x: w - width - beside, y: h - height - beside, width, height };
    }
    case 'middle': {
      const width = Math.round(Math.min(w * 0.7, h * 0.7 * shape));
      const height = Math.round(width / shape);
      return { x: Math.round((w - width) / 2), y: Math.round((h - height) / 2), width, height };
    }
    default:
      return { x: 0, y: 0, width: w, height: h };
  }
}

/** The box as near to a point of the frame as it fits in there, for something that is dropped. */
export const boxAt = (
  box: Place,
  at: { x: number; y: number },
  frame: { width: number; height: number },
): Place => ({
  ...box,
  x: Math.round(Math.min(frame.width - box.width, Math.max(0, at.x * frame.width - box.width / 2))),
  y: Math.round(
    Math.min(frame.height - box.height, Math.max(0, at.y * frame.height - box.height / 2)),
  ),
});

/** Whether filling the frame would cut off much of a picture of this shape. */
export const oddShape = (shape: number, frame: { width: number; height: number }) => {
  const by = shape / (frame.width / frame.height);
  return by > 1.4 || by < 1 / 1.4;
};

const numbers = ({ x, y, width, height }: Place) =>
  `x={${x}} y={${y}} width={${width}} height={${height}}`;

/** A video or a photo as an element of a scene's code. */
export const elementCode = (
  what: { id: string; film: boolean; whole: boolean; local: string },
  box: Place,
) =>
  what.film
    ? `<Film data-dc-id="${what.id}" ${numbers(box)}${what.whole ? ' fit="contain"' : ''} />`
    : `<image data-dc-id="${what.id}" href={${what.local}} ${numbers(box)} preserveAspectRatio="xMidYMid ${what.whole ? 'meet' : 'slice'}" />`;

const quoted = (text: string) => (/['\\\n]/.test(text) ? JSON.stringify(text) : `'${text}'`);

/** The code of a scene that shows only this. */
export function sceneCode(
  element: string,
  from: { film: true } | { film: false; src: string },
  { width, height }: { width: number; height: number },
) {
  const line = from.film
    ? "import { Film } from '@motion';"
    : `import photo from ${quoted(`../${from.src}`)};`;
  const back = `<rect width={${width}} height={${height}} fill={color.canvas} />`;
  return `import { color } from '@kit';\n${line}\n\nexport default function Scene() {\n  return (\n    <g>\n      ${back}\n      ${element}\n    </g>\n  );\n}\n`;
}
