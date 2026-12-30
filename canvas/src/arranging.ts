// Moving and resizing what is picked on the scene. While it lasts, only the preview's frame shows it; what
// it comes to is written into the scene's code once it is over, in one step of undo.
import type { Editor } from './editor';
import {
  between,
  boxAround,
  cropTo,
  endAt,
  fills,
  inside,
  pivotOf,
  isLevel,
  lowerBy,
  stretches,
  moveBy,
  placeOf,
  pulled,
  resizeBy,
  sizedBy,
  snap,
  whole,
  type Carry,
  type End,
  type Guide,
  type Point,
  type Rect,
  type Side,
} from './placing';
import type { Box, Carried, Drawn } from './protocol';
import { poseAt } from '@canvas/design/motion';
import { turnOf, turnedTo } from './changing';
import { plainTurn, standing, swing, tilted, turnsAround, type Tilted } from './turning';
import type { Track } from './clip';
import type { Edit, Element } from './studio';
import { ADDED, inSeconds, movedAt } from './timing';

/** How long the keys rest before what they did is one step. */
const REST = 500;

type Doing =
  | { kind: 'move'; by: Point }
  | { kind: 'each'; by: Record<string, Point> }
  | { kind: 'size'; by: Carry }
  | { kind: 'sizes'; by: Record<string, Carry> }
  | { kind: 'crop'; to: Rect }
  | { kind: 'width'; wrap: number; x: number; turned?: Leaning }
  | { kind: 'end'; end: End; by: Point }
  | { kind: 'turn'; degrees: number }
  /** All of them around one point, so each goes somewhere too. */
  | { kind: 'turns'; degrees: number; by: Record<string, Point> };

/** Whether the ends of a line say how it lies, and nothing else does. */
const lies = (element: Element | undefined, { ends }: Drawn, track?: Track) =>
  element?.name === 'line' && !element.props.transform && ends !== null && turnOf(track) === 0;
const halfway = ([one, other]: NonNullable<Drawn['ends']>): Point => ({
  x: (one[0] + other[0]) / 2,
  y: (one[1] + other[1]) / 2,
});

/** What a text that is turned by itself needs to stay in its place when its lines get another width. */
interface Leaning {
  degrees: number;
  origin: readonly [number, number];
  /** Its box before that, and the side that is pulled. */
  from: Rect;
  side: Side;
}
/** Where a point is once a box is turned, around the point of it that `origin` says. */
const turnedIn = (at: Point, box: Rect, origin: readonly [number, number], degrees: number) => {
  const middle = { x: box.x + origin[0] * box.width, y: box.y + origin[1] * box.height };
  const by = swing({ x: at.x - middle.x, y: at.y - middle.y }, degrees);
  return { x: middle.x + by.x, y: middle.y + by.y };
};
/** The corner of a box that stays when a side or a corner is pulled, or the middle of the side that does. */
const across = ({ x, y, width, height }: Rect, side: Side): Point => ({
  x: x + width * (side.includes('e') ? 0 : side.includes('w') ? 1 : 0.5),
  y: y + height * (side.includes('s') ? 0 : side.includes('n') ? 1 : 0.5),
});

const still = (doing: Doing) => {
  if (doing.kind === 'width' || doing.kind === 'crop') return false;
  if (doing.kind === 'turn' || doing.kind === 'turns') return !doing.degrees;
  if (doing.kind === 'size' || doing.kind === 'sizes') {
    const all = doing.kind === 'size' ? [doing.by] : Object.values(doing.by);
    return all.every(({ scaleX, scaleY }) => scaleX === 1 && scaleY === 1);
  }
  const all = doing.kind === 'each' ? Object.values(doing.by) : [doing.by];
  return all.every(({ x, y }) => !x && !y);
};

/** What is picked, held by the pointer or the keys. */
export class Hold {
  readonly scene: string;
  readonly ids: string[];
  private readonly drawn: Map<string, Drawn>;
  private readonly frame: { width: number; height: number };
  /** Where everything was, in the pixels of the frame. */
  private readonly mine: Rect;
  private readonly others: Rect[];
  private doing: Doing | null = null;
  private over = false;
  /** The time that it is about, since the playhead can be elsewhere when it is written. */
  private readonly time: number;
  /** Those with a place of their own at that time. */
  private readonly here: Set<string>;

  /** Null until the frame has said how what is picked is drawn, and when none of it can move. */
  static of(editor: Editor): Hold | null {
    const { scene, elements, drawn, boxes, clip } = editor.getState();
    if (scene === null || boxes.scene !== scene || !editor.editable) return null;
    const all = editor.elementsOf(scene);
    const parents = new Map(all.map((e) => [e.id, e.parent]));
    const within = (id: string, some: (id: string) => boolean) => {
      for (let at = parents.get(id); at !== undefined; at = parents.get(at))
        if (some(at)) return true;
      return false;
    };
    // What is inside something that moves goes with it.
    const ids = elements.filter(
      (id) => parents.has(id) && !within(id, (at) => elements.includes(at)),
    );
    if (!ids.length || !ids.every((id) => drawn.some((d) => d.id === id))) return null;
    const frame = { width: clip.width, height: clip.height };
    const pixels = (b: Box): Rect => ({
      x: b.x * frame.width,
      y: b.y * frame.height,
      width: b.width * frame.width,
      height: b.height * frame.height,
    });
    const mine = whole(boxes.boxes.filter((b) => ids.includes(b.id)).map(pixels));
    if (!mine) return null;
    const goes = (id: string) => ids.includes(id) || within(id, (at) => ids.includes(at));
    const holds = (id: string) => ids.some((own) => within(own, (at) => at === id));
    const others = boxes.boxes.filter((b) => !goes(b.id) && !holds(b.id) && !fills(b)).map(pixels);
    return new Hold(editor, scene, ids, drawn, frame, mine, others);
  }

  private constructor(
    private readonly editor: Editor,
    scene: string,
    ids: string[],
    drawn: Drawn[],
    frame: { width: number; height: number },
    mine: Rect,
    others: Rect[],
  ) {
    [this.scene, this.ids, this.frame, this.mine] = [scene, ids, frame, mine];
    this.drawn = new Map(drawn.map((d) => [d.id, d]));
    this.others = [{ x: 0, y: 0, ...frame }, ...others];
    this.time = editor.time;
    this.here = new Set(ids.filter((id) => editor.movesHere(id)));
  }

  private show(moves: Record<string, Carried>) {
    this.editor.tell({ type: 'carry', scene: this.scene, moves });
  }

  /** Move by `by`, in the pixels of the frame, and to what is nearer than `near`. */
  move(by: Point, near: number): Guide[] {
    const to = { ...this.mine, x: this.mine.x + by.x, y: this.mine.y + by.y };
    const found = near ? snap(to, this.others, near) : { by: { x: 0, y: 0 }, guides: [] };
    const all = { x: Math.round(by.x + found.by.x), y: Math.round(by.y + found.by.y) };
    this.doing = { kind: 'move', by: all };
    this.show(
      Object.fromEntries(
        this.ids.map((id) => [id, { ...inside(this.drawn.get(id)!, all), scaleX: 1, scaleY: 1 }]),
      ),
    );
    return found.guides;
  }

  /** Where each of them is, in the pixels of the frame. */
  boxes(): Record<string, Rect> {
    const { boxes } = this.editor.getState();
    const { width, height } = this.frame;
    return Object.fromEntries(
      this.ids.flatMap((id) => {
        const box = whole(boxes.boxes.filter((b) => b.id === id));
        if (!box) return [];
        const all = { x: box.x * width, y: box.y * height };
        return [[id, { ...all, width: box.width * width, height: box.height * height }]];
      }),
    );
  }

  /** Move each one by its own way. */
  each(by: Record<string, Point>) {
    this.doing = { kind: 'each', by };
    this.show(
      Object.fromEntries(
        Object.entries(by).map(([id, to]) => [
          id,
          { ...inside(this.drawn.get(id)!, to), scaleX: 1, scaleY: 1 },
        ]),
      ),
    );
  }

  private get one(): { element: Element; drawn: Drawn } | null {
    const [id] = this.ids;
    const element = this.ids.length === 1 ? this.editor.elementOf(id!, this.scene) : undefined;
    return element ? { element, drawn: this.drawn.get(id!)! } : null;
  }

  /** Pull a side or a corner. It keeps its shape with `keep`, or when it can only change as a whole. */
  resize(
    side: Side,
    by: Point,
    near: number,
    keep: boolean,
    /** The smallest it can get. */
    least?: number,
    /** Whether `by` goes along its own sides, and not across the frame. */
    own = false,
  ): { guides: Guide[]; to: Rect | null } {
    if (this.ids.length > 1) return this.resizeAll(side, by, near, least);
    const { one } = this;
    const from = one && boxAround(one.element, one.drawn);
    if (!from) return { guides: [], to: null };
    const how = sizedBy(one.element, this.editor.elementsOf(this.scene), one.drawn);
    const wider = how === 'words' && (side === 'e' || side === 'w');
    const crops = how === 'crop' && side.length === 1 && !keep;
    const same = !wider && !crops && (keep || how !== 'free');
    const [a, , , d, e, f] = one.drawn.around;
    // Straight in what is straight itself, and not only turned back in something that is turned.
    const level = isLevel(one.drawn);
    const tilt = level ? tilted(one.drawn) : standing(one.drawn);
    if (!level && !tilt) return { guides: [], to: null };
    if (tilt) {
      const as = { same, own, wider, crops };
      const { back, to, turned } = this.pullTilted(from, tilt, side, by, as, least);
      this.sized(one, from, back, wider, crops, turned);
      return { guides: [], to };
    }
    // As the frame has it, so that it can line up with what is on the frame.
    const box = {
      x: from.x * a + e,
      y: from.y * d + f,
      width: from.width * a,
      height: from.height * d,
    };
    least ??= wider ? one.drawn.fontSize * a : undefined;
    let to = pulled(box, side, by, same, least);
    let guides: Guide[] = [];
    if (near && !same) {
      const found = snap(to, this.others, near, side);
      guides = found.guides;
      to = pulled(box, side, { x: by.x + found.by.x, y: by.y + found.by.y }, false, least);
    }
    const back = {
      x: (to.x - e) / a,
      y: (to.y - f) / d,
      width: to.width / a,
      height: to.height / d,
    };
    this.sized(one, from, back, wider, crops);
    return { guides, to };
  }

  /** Show it in another box, as the element around it counts. */
  private sized(
    one: { element: Element; drawn: Drawn },
    from: Rect,
    back: Rect,
    wider: boolean,
    crops: boolean,
    turned?: Leaning,
  ) {
    if (wider) {
      const part = { middle: 0.5, end: 1 }[one.drawn.align] ?? 0;
      const x = Math.round(back.x + part * back.width);
      this.doing = { kind: 'width', wrap: Math.max(1, Math.round(back.width)), x, turned };
      return void this.widen(this.doing);
    }
    if (crops) {
      this.doing = { kind: 'crop', to: back };
      return this.show({ [this.ids[0]!]: { x: 0, y: 0, scaleX: 1, scaleY: 1, box: back } });
    }
    const carry = between(from, back);
    this.doing = { kind: 'size', by: carry };
    // A shape that is turned by itself is drawn in its box, since a stretch across the frame would bend it.
    // One with a `transform` has that around its box.
    const { name, props } = one.element;
    const drawnIn = turned && ['rect', 'ellipse'].includes(name) && !props.transform;
    this.show({
      [this.ids[0]!]: drawnIn ? { x: 0, y: 0, scaleX: 1, scaleY: 1, box: back } : carry,
    });
  }

  /** Pull a side or a corner of something that stands at an angle. What is across from it stays where it is. */
  private pullTilted(
    from: Rect,
    tilt: Tilted,
    side: Side,
    by: Point,
    { same, own, wider, crops }: Record<'same' | 'own' | 'wider' | 'crops', boolean>,
    least: number | undefined,
  ) {
    const { element, drawn } = this.one!;
    const [a, b, c, d] = drawn.around;
    const [wide, high] = [Math.hypot(a, b), Math.hypot(c, d)];
    const way = own ? by : swing(by, -tilt.angle);
    const self = tilt.angle - (Math.atan2(b, a) * 180) / Math.PI;
    const turned = Math.abs(plainTurn(self)) > 0.05;
    const to = pulled(
      from,
      side,
      { x: way.x / wide, y: way.y / high },
      // What a chart draws keeps its shape in the hand while it is turned. The fields change one side of it.
      same || (turned && !own && !stretches(element)),
      wider ? drawn.fontSize : least === undefined ? undefined : least / wide,
    );
    const track = this.editor.trackOf(element.id, this.scene) ?? {};
    const { origin } = poseAt(track, this.time, this.frame.height, ADDED);
    // Only the frame knows where the letters of a text are once its lines are others.
    const leaning = turned && { degrees: self, origin, from, side };
    const pivot = turned && !wider ? pivotOf(element, drawn, origin) : null;
    if (pivot) {
      // The box that it turns in gets larger with it. What is cropped fills its box from then on.
      const box = drawn.turns!;
      const { x, y } = {
        x: pivot.x - origin[0] * box.width,
        y: pivot.y - origin[1] * box.height,
      };
      const by = between(from, to);
      const now = crops
        ? to
        : {
            x: by.x + x * by.scaleX,
            y: by.y + y * by.scaleY,
            width: box.width * by.scaleX,
            height: box.height * by.scaleY,
          };
      const was = turnedIn(across(from, side), { ...box, x, y }, origin, self);
      const is = turnedIn(across(to, side), now, origin, self);
      to.x += was.x - is.x;
      to.y += was.y - is.y;
    }
    return {
      back: to,
      to: { ...to, width: to.width * wide, height: to.height * high },
      turned: leaning || undefined,
    };
  }

  /** What each of them turns around, on the frame, or null when one of them cannot be turned. */
  private turning(): { id: string; was: number; middle: Point }[] | null {
    const all = this.ids.map((id) => {
      const element = this.editor.elementOf(id, this.scene);
      const drawn = this.drawn.get(id)!;
      const track = this.editor.trackOf(id, this.scene) ?? {};
      const was = turnOf(track);
      const pose = poseAt(track, this.time, this.frame.height, ADDED);
      // While its arrival stretches a line, its ends are not where the code has them.
      const whole = pose.scaleX === 1 && pose.scaleY === 1;
      const middle = lies(element, drawn, track)
        ? whole
          ? halfway(drawn.ends!)
          : null
        : turnsAround(drawn, pose);
      return !element || element.repeated || was === undefined || !middle
        ? null
        : { id, was, middle };
    });
    return all.every((one) => one !== null) ? all : null;
  }
  /** Whether what is picked can be turned by hand. */
  get turns() {
    return this.turning() !== null;
  }

  /** Turn all that is picked, around the middle of all. Says how far. */
  private turnAll(all: { id: string; middle: Point }[], angle: number): number {
    const { mine } = this;
    const middle = { x: mine.x + mine.width / 2, y: mine.y + mine.height / 2 };
    const by = Object.fromEntries(
      all.map(({ id, middle: own }) => {
        const to = swing({ x: own.x - middle.x, y: own.y - middle.y }, angle);
        return [id, { x: middle.x + to.x - own.x, y: middle.y + to.y - own.y }];
      }),
    );
    this.doing = { kind: 'turns', degrees: angle, by };
    this.show(Object.fromEntries(all.map((one) => [one.id, this.swung(one, angle, by[one.id]!)])));
    return angle;
  }

  /** What shows something turned around its own point, and moved by `by` on the frame. */
  private swung(
    { id, middle }: { id: string; middle: Point },
    degrees: number,
    by: Point,
  ): Carried {
    const drawn = this.drawn.get(id)!;
    const [a, b, c, d, e, f] = drawn.around;
    const pivot = inside(drawn, { x: middle.x - e, y: middle.y - f });
    const way = inside(drawn, by);
    // It is shown in what is around it, which can be mirrored as the thing itself is.
    const rotate = a * d - b * c < 0 ? -degrees : degrees;
    const to = swing(pivot, rotate);
    return { x: pivot.x - to.x + way.x, y: pivot.y - to.y + way.y, scaleX: 1, scaleY: 1, rotate };
  }

  /** Turn it by a pointer that went from one place of the frame to another. Says how far it is turned then. */
  turn(from: Point, to: Point, near: boolean, steps: boolean): number | null {
    const all = this.turning();
    if (!all) return null;
    const [one, ...others] = all;
    const { mine } = this;
    const middle = others.length
      ? { x: mine.x + mine.width / 2, y: mine.y + mine.height / 2 }
      : one!.middle;
    const was = others.length ? 0 : one!.was;
    const angle = (p: Point) => (Math.atan2(p.y - middle.y, p.x - middle.x) * 180) / Math.PI;
    let now = Math.round(was + angle(to) - angle(from));
    if (steps) now = Math.round(now / 15) * 15;
    // A little pull toward straight.
    else if (near && Math.abs(now - Math.round(now / 45) * 45) <= 3)
      now = Math.round(now / 45) * 45;
    if (others.length) return plainTurn(this.turnAll(all, now));
    this.doing = { kind: 'turn', degrees: now - was };
    this.show({ [one!.id]: this.swung(one!, now - was, { x: 0, y: 0 }) });
    return plainTurn(now);
  }

  /** Make all that is picked larger as one, so that everything stays where it is in it. */
  private resizeAll(side: Side, by: Point, near: number, least = 8) {
    const { mine } = this;
    let to = pulled(mine, side, by, true, least);
    // The side that lines up takes the other with it.
    const { by: more, guides } = near
      ? snap(to, this.others, near, side)
      : { by: { x: 0, y: 0 }, guides: [] };
    if (more.x || more.y) {
      const larger = more.x
        ? (to.width + (side.includes('w') ? -more.x : more.x)) / mine.width
        : (to.height + (side.includes('n') ? -more.y : more.y)) / mine.height;
      const grown = { x: mine.width * (larger - 1), y: mine.height * (larger - 1) };
      to = pulled(
        mine,
        side,
        {
          x: side.includes('w') ? -grown.x : grown.x,
          y: side.includes('n') ? -grown.y : grown.y,
        },
        true,
        least,
      );
    }
    const scale = mine.width ? to.width / mine.width : to.height / (mine.height || 1);
    const [left, top] = [to.x - mine.x * scale, to.y - mine.y * scale];
    const carries = this.ids.map((id): [string, Carry] => {
      const drawn = this.drawn.get(id)!;
      const [, , , , e, f] = drawn.around;
      const by = inside(drawn, { x: left + (scale - 1) * e, y: top + (scale - 1) * f });
      return [id, { ...by, scaleX: scale, scaleY: scale }];
    });
    this.doing = { kind: 'sizes', by: Object.fromEntries(carries) };
    this.show(this.doing.by);
    // Two sides at once would only line up by chance.
    return { guides: guides.filter(({ way }) => way === (more.x ? 'down' : 'across')), to };
  }

  /** Show the lines that a text has at another width. */
  private async widen(doing: Extract<Doing, { kind: 'width' }>) {
    const by = await this.widened(doing);
    if (doing.turned && this.doing === doing && !this.over) this.showAt(by);
  }
  private showAt(by: Point) {
    this.show({ [this.ids[0]!]: { ...by, scaleX: 1, scaleY: 1 } });
  }
  /** The same, and where the text has to go for the side across from the one that is pulled to stay. */
  private async widened({ wrap, x, turned }: Extract<Doing, { kind: 'width' }>): Promise<Point> {
    const [id] = this.ids;
    const text = this.one?.element.texts[0] ?? '';
    const lines = await this.editor.flow({ id: id!, text, wrap, x, shows: true });
    const box = this.drawn.get(id!)!.turns;
    if (!turned || !box || !lines?.box || !lines.room) return { x: 0, y: 0 };
    const { from, side, origin, degrees } = turned;
    // The first line stays where it is.
    const top = (rect: Rect) => ({ ...across(rect, side), y: rect.y });
    const was = turnedIn(top(from), box, origin, degrees);
    const is = turnedIn(top(lines.room), lines.box, origin, degrees);
    return { x: was.x - is.x, y: was.y - is.y };
  }

  /** Pull one end of a line. With `straight` it keeps to the eighths of a turn. */
  pull(end: End, by: Point, straight: boolean): [Point, Point] | null {
    const ends = this.one?.drawn.ends;
    if (!ends) return null;
    const [own, other] = [ends[end], ends[end ? 0 : 1]];
    let to = { x: own[0] + by.x, y: own[1] + by.y };
    if (straight) {
      const [x, y] = [to.x - other[0], to.y - other[1]];
      const turn = (Math.round((Math.atan2(y, x) * 4) / Math.PI) * Math.PI) / 4;
      const far = Math.abs(x * Math.cos(turn) + y * Math.sin(turn));
      to = { x: other[0] + far * Math.cos(turn), y: other[1] + far * Math.sin(turn) };
    }
    this.doing = { kind: 'end', end, by: { x: to.x - own[0], y: to.y - own[1] } };
    const there = { x: other[0], y: other[1] };
    return end ? [there, to] : [to, there];
  }

  cancel() {
    if (this.over) return;
    this.over = true;
    this.show({});
  }

  /** Write what it came to. */
  async drop() {
    if (this.over) return;
    this.over = true;
    const { doing, editor, scene, time } = this;
    if (!doing || still(doing)) return this.show({});
    // Once it is known where a turned text goes with its new lines.
    const by = doing.kind === 'width' && doing.turned ? await this.widened(doing) : null;
    if (by) this.showAt(by);
    // The frame keeps what the drag showed until the scene comes with it.
    editor.tell({ type: 'dropped' });
    // The code can be ahead of the page, as after another drag a moment ago.
    await editor.caughtUp(scene);
    const all = editor.elementsOf(scene);
    const edits: Edit[] = [];
    const shifts: Record<string, Point> = {};
    const tracks: Record<string, Track> = {};
    let instead: (() => void) | undefined;
    for (const id of this.ids) {
      const element = all.find((e) => e.id === id);
      const drawn = this.drawn.get(id)!;
      if (!element) continue;
      if (doing.kind === 'width') {
        const { wrap } = doing;
        const x = Math.round(doing.x + (by?.x ?? 0));
        // First its place, since a line that is there no longer cannot be moved.
        edits.push(...placeOf(element, x), ...(await editor.flowed(element, { wrap, x })));
        if (by) edits.push(...lowerBy(element, by.y));
      } else if (doing.kind === 'size') edits.push(...resizeBy(element, all, drawn, doing.by));
      else if (doing.kind === 'sizes') edits.push(...resizeBy(element, all, drawn, doing.by[id]!));
      else if (doing.kind === 'crop') edits.push(...cropTo(element, drawn, doing.to));
      else if (doing.kind === 'turn')
        tracks[id] = turnedTo(
          editor.trackOf(id, scene) ?? {},
          (turnOf(editor.trackOf(id, scene)) ?? 0) + doing.degrees,
        );
      else if (doing.kind === 'end') edits.push(...endAt(element, drawn, doing.end, doing.by));
      else {
        if (doing.kind === 'turns' && lies(element, drawn, editor.trackOf(id, scene))) {
          const [one, other] = drawn.ends!;
          const half = { x: (other[0] - one[0]) / 2, y: (other[1] - one[1]) / 2 };
          const to = swing(half, doing.degrees);
          const { x, y } = doing.by[id]!;
          const [wide, high] = [to.x - half.x, to.y - half.y];
          edits.push(...endAt(element, drawn, 0, { x: x - wide, y: y - high }));
          edits.push(...endAt(element, drawn, 1, { x: x + wide, y: y + high }));
          continue;
        }
        if (doing.kind === 'turns') {
          const track = editor.trackOf(id, scene) ?? {};
          tracks[id] = turnedTo(track, (turnOf(track) ?? 0) + doing.degrees);
        }
        const by = doing.kind === 'move' ? doing.by : doing.by[id];
        if (!by || (!by.x && !by.y)) continue;
        if (doing.kind === 'move' && this.here.has(id)) {
          const was = editor.trackOf(id, scene)!;
          tracks[id] = movedAt(was, time, inside(drawn, by));
          instead = () => {
            const now = editor.elementOf(id, scene);
            if (!now) return;
            const all = moveBy(now, editor.elementsOf(scene), drawn, by);
            const [edits, shift] = 'edits' in all ? [all.edits, {}] : [[], { [id]: all.track }];
            void editor.arrange(scene, edits, shift, { [id]: was });
          };
          continue;
        }
        const moved = moveBy(element, all, drawn, by);
        if ('edits' in moved) edits.push(...moved.edits);
        else shifts[id] = moved.track;
      }
    }
    if (!(await editor.arrange(scene, edits, shifts, tracks))) return this.show({});
    if (instead)
      editor.say(
        `It is here at ${inSeconds(time)} now.`,
        false,
        this.ids.length === 1 ? { title: 'Move all of its way instead', run: instead } : undefined,
      );
  }
}

/** Moves with the arrow keys. Several presses in a row are one step. */
export class Nudges {
  private hold: Hold | null = null;
  private by: Point = { x: 0, y: 0 };
  /** How many are being written. */
  private dropping = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(private readonly editor: Editor) {}

  /** Move what is picked. The frame says how a thing is drawn a moment after it is picked. */
  go(x: number, y: number) {
    this.editor.touch();
    this.by = { x: this.by.x + x, y: this.by.y + y };
    this.show();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.rest(), REST);
  }
  private show() {
    this.hold ??= Hold.of(this.editor);
    this.hold?.move(this.by, 0);
  }
  private last: Promise<void> = Promise.resolve();
  /** Take what they did now, as before anything else happens. */
  rest = () => {
    clearTimeout(this.timer);
    if (!this.hold && (this.by.x || this.by.y)) this.show();
    const { hold } = this;
    this.hold = null;
    this.by = { x: 0, y: 0 };
    if (hold) {
      this.dropping++;
      // Also someone who asks while it is on its way waits for it.
      this.last = Promise.all([this.last, hold.drop()])
        .then(() => {})
        .finally(() => this.dropping--);
    }
    return this.last;
  };
  /** The same, until the page knows the scene as it is then. */
  settle = async () => {
    const { scene } = this.editor.getState();
    clearTimeout(this.timer);
    // What was picked right before is not known to the frame yet, and the presses would be lost.
    for (let n = 0; n < 25 && !this.hold && (this.by.x || this.by.y); n++) {
      await new Promise((done) => setTimeout(done, 20));
      if (this.by.x || this.by.y) this.show();
    }
    await this.rest();
    if (scene !== null) await this.editor.caughtUp(scene);
  };
  /** Whether some of what they did is not in the clip yet. */
  get underway() {
    return this.dropping > 0 || this.hold !== null || this.by.x !== 0 || this.by.y !== 0;
  }
}
