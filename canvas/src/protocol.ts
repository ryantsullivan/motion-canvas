// What the page and the preview's frame say to each other. The frame has no origin, so they talk over
// a port and nothing else.
import type { Timeline } from '@canvas/design/motion';
import type { Taking } from './begins';
import type { CaptionLook } from './clip';
import type { Rect } from './placing';

/** Everything a scene is played from. */
export interface Playable {
  id: string;
  /** The compiled code. */
  code: string;
  timeline: Timeline;
  width: number;
  height: number;
  /** Seconds. */
  length: number;
  /** The pictures its code imports, by the name it imports them with, as data addresses. */
  pictures: Record<string, string>;
  /** The code of the modules that the engine made for it. */
  modules: Record<string, string>;
}

export interface Look {
  /** The code of `@kit`. */
  module: string;
  /** The kit's fonts as a stylesheet. */
  fonts: string;
  /** The same for the letters of the clip that the kit's fonts lack. In an exported page `fonts` has both. */
  letters?: string;
  /** The color behind every scene. */
  paper: string;
  /** The font of plain words, which captions are set in. */
  font: string;
}

/** Where an element is on the frame, in parts of the frame's width and height. */
export interface Box {
  id: string;
  /** Which one it is of the elements with this id, which a loop draws. */
  copy: number;
  /** The ids of the elements that it is drawn in, from the outermost in. */
  within: string[];
  x: number;
  y: number;
  width: number;
  height: number;
  /** Its corners in the pixels of the clip, when it does not stand straight. */
  stands?: Corners;
}

type Corner = [x: number, y: number];
/** From the top left one, as the clock goes. */
export type Corners = [Corner, Corner, Corner, Corner];

/** How an element that is picked is drawn now, in the pixels of the clip. */
export interface Drawn {
  id: string;
  /** Its box without its own `transform`. Null for plain HTML. */
  box: { x: number; y: number; width: number; height: number } | null;
  /** The box that it turns and grows in, which is less wide than a text with room for more. Null while the scene itself hides it. */
  turns: { x: number; y: number; width: number; height: number } | null;
  /** From what its numbers count in to the frame. */
  around: [a: number, b: number, c: number, d: number, e: number, f: number];
  /**
   * The corners of its box on the frame, with every turn: from the top left one, as the clock goes. Null for
   * what is hidden.
   */
  stands: Corners | null;
  /** The ends of a line, on the frame. */
  ends: [[number, number], [number, number]] | null;
  fill: string;
  stroke: string;
  strokeWidth: number;
  fontSize: number;
  fontWeight: number;
  align: string;
  opacity: number;
}

/** Where a drag has taken an element, as the element around it counts: made larger first, then turned and moved. */
export interface Carried {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  /** In degrees, around the corner that its numbers count from. */
  rotate?: number;
  /** Where a video or a picture is that is being cropped, in place of a move and a size. */
  box?: { x: number; y: number; width: number; height: number };
}

/** The words of a text with its breaks, and how wide it may get when that is what broke them. */
export interface Lines {
  text: string;
  x: number;
  wrap: number | null;
  /** Once it is drawn so: the box of its letters, and the one with all the width that it may have. */
  box?: { x: number; y: number; width: number; height: number };
  room?: { x: number; y: number; width: number; height: number };
}

export type ToFrame =
  | { type: 'look'; look: Look }
  | { type: 'letters'; letters: string }
  | { type: 'scene'; scene: Playable }
  | { type: 'timeline'; id: string; timeline: Timeline; length: number }
  | { type: 'gone'; id: string }
  /** The file of a video that timelines name by `src`. */
  | { type: 'film'; src: string; file: Blob }
  /** What captions go over the scenes, by scene, and in which scenes an AI voice speaks. */
  | {
      type: 'captions';
      cues: Record<string, { at: number; until: number; text: string }[]>;
      look: CaptionLook;
      voiced: string[];
    }
  /** Show a scene as it is at a time, or no scene. `still` asks where its elements are. */
  | {
      type: 'show';
      id: string | null;
      time: number;
      still: boolean;
      /** The scene that it takes over from right now, at which time that stands, and how far it is. */
      over?: ({ id: string; time: number } & Taking) | null;
    }
  /** Say with the boxes how these elements are drawn. */
  | { type: 'picked'; ids: string[] }
  /** Show elements where a drag has them. Without any, they go back. */
  | { type: 'carry'; scene: string; moves: Record<string, Carried> }
  /** The drag is over: what it moved stays there until the scene comes with the change in it. */
  | { type: 'dropped' }
  /**
   * Break the lines of a text anew, for other words, another size of its letters or another width. With
   * `shows` the scene has them at once, until it comes with the change in it.
   */
  | {
      type: 'flow';
      n: number;
      id: string;
      text: string;
      size?: number;
      /** How wide it may get, as its numbers count. Left out, it has the width that it has. */
      wrap?: number;
      x?: number;
      y?: number;
      shows?: boolean;
    }
  /** Let the person type over an element's words. `moves` is whether its code can get another place. */
  | { type: 'type'; id: string; copy: number; text: string; typed: string; moves: boolean }
  /** Letters that the person typed before the field had the keys. Without any, it takes one away. */
  | { type: 'more'; text: string }
  /** The frame has the keys now, and no letter comes by way of the page any more. */
  | { type: 'keys' }
  | { type: 'typed' };

export type FromFrame =
  | { type: 'ready' }
  /** The scene is there and can be shown. */
  | { type: 'loaded'; id: string }
  /** What the scene's code threw. */
  | { type: 'failed'; id: string; message: string; shows: boolean }
  | {
      type: 'boxes';
      id: string;
      time: number;
      boxes: Box[];
      /** Where those are that do not show at this time. */
      unseen: Box[];
      caption: Rect | null;
      drawn: Drawn[];
    }
  /** What the person has typed so far. `x` is where further lines begin, when it can have some. */
  /** The field to type in is there, and can have the keys. */
  | { type: 'field' }
  /** A text that is turned has a `y`, since its place changes for its first line to stay where it is. */
  | { type: 'typing'; text: string; x: number | null; y?: number; wrap: number | null }
  /** The lines that were asked for, or null when the text can only have the ones it has. */
  | { type: 'flowed'; n: number; lines: Lines | null }
  /** The person stopped typing, or could not begin. */
  | { type: 'typed' };
