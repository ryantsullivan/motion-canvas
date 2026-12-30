// A diagram from another canvas, drawn in the clip's look: its boxes come in order and each connector
// draws itself just before the box that it leads to. The engine reads the file (`diagram.rs`).
import { createElement, type ReactNode } from 'react';
import { chart, color, font, theme } from '@kit';
import { drawings } from '@data';
import { clamp, mix, useBuild } from './build';
import { blend, paper, usePick } from './grid';
import { r } from './rows';

export interface Shape {
  tag: string;
  /** Its attributes, by the names that React has for them. */
  props?: Record<string, string>;
  inside?: (Shape | string)[];
  /** The place in `parts` of the part that it is. */
  part?: number;
  /** An open line as points, so that it can be cut short while it draws. */
  line?: [number, number][];
}

export interface Part {
  id: string;
  /** When it comes, from 0. */
  turn: number;
  /** It connects others. */
  joins: boolean;
  box: [x: number, y: number, width: number, height: number];
}

export interface Drawing {
  box: [x: number, y: number, width: number, height: number];
  parts: Part[];
  shapes: Shape[];
}

export interface DiagramProps {
  'data-dc-id'?: string;
  /** The file in the clip's `media/`, such as `flow.svg`. */
  of: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  /** The parts that the scene is about, by their ids. The others step back. */
  pick?: string | string[];
  /** Its own colors, and not those of the clip. */
  colors?: 'own' | 'kit';
}

/** Where a drawing is on the frame: as large as fits, in the middle of its place. */
export function fit(drawing: Drawing, x: number, y: number, width: number, height: number) {
  const [bx, by, bw, bh] = drawing.box;
  const scale = Math.min(width / bw, height / bh);
  return {
    scale,
    x: x + (width - bw * scale) / 2 - bx * scale,
    y: y + (height - bh * scale) / 2 - by * scale,
  };
}

/** `<Diagram data-dc-id="flow" of="flow.svg" />` */
export function Diagram(props: DiagramProps) {
  const id = props['data-dc-id'] ?? 'diagram';
  const { x = 160, y = 160, width = 1600, height = 760 } = props;
  const { part } = useBuild(id);
  const drawing = Object.hasOwn(drawings, props.of) ? (drawings[props.of] as Drawing) : undefined;
  if (!drawing) throw new Error(`There is no diagram "${props.of}" in the clip’s media folder.`);
  const at = fit(drawing, x, y, width, height);
  const has = (pick: string) => drawing.parts.some((p) => p.id === pick);
  for (const pick of [props.pick ?? []].flat())
    if (!has(pick))
      throw new Error(
        `The diagram has no part "${pick}". It has ${drawing.parts.map((p) => `"${p.id}"`).join(', ')}.`,
      );
  // One that the timeline names and another file does not have picks nothing.
  const picks = usePick(id, props.pick).filter(has);
  const paints = props.colors === 'own' ? (value: string) => value : repaint;

  const draw = (shape: Shape | string, key: number, far: number): ReactNode => {
    if (typeof shape === 'string') return shape;
    const own = shape.part === undefined ? undefined : drawing.parts[shape.part]!;
    const inner = own ? part(own.turn) : far;
    if (own && inner <= 0) return null;
    const attributes: Record<string, unknown> = { key };
    for (const [name, value] of Object.entries(shape.props ?? {}))
      attributes[name] =
        name === 'id'
          ? `${id}-${value}`
          : name === 'href'
            ? value.replace(/^#/, `#${id}-`)
            : paints(value).replace(/url\(\s*(["']?)#/g, `url($1#${id}-`);
    if (shape.tag === 'text' || shape.props?.fontFamily) attributes.fontFamily = familyOf(shape);
    const joining = own?.joins || (far < 1 && shape.line);
    const back = own && picks.length > 0 && !picks.includes(own.id) ? 0.3 : 1;
    if (shape.line && inner < 1) {
      const points = cutLine(shape.line, inner);
      return createElement('polyline', {
        ...attributes,
        d: undefined,
        points: points.map(([px, py]) => `${r(px)},${r(py)}`).join(' '),
        opacity: back < 1 ? r(back * Number(shape.props?.opacity ?? 1)) : shape.props?.opacity,
      });
    }
    const inside = shape.inside?.map((child, n) => draw(child, n, inner));
    if (!own) {
      // The head and the words of a connector come at its end.
      if (far < 1 && far >= 0 && !shape.line && !containsLine(shape) && onLine.has(shape))
        attributes.opacity = r(clamp(far * 4 - 3) * Number(shape.props?.opacity ?? 1));
      return createElement(shape.tag, attributes, ...(inside ?? []));
    }
    const there = joining ? 1 : clamp(inner);
    const [bx, by, bw, bh] = own.box;
    const [cx, cy] = [bx + bw / 2, by + bh / 2];
    const scale = joining ? 1 : mix(0.9, 1, inner);
    const moves = Math.abs(scale - 1) > 1e-4;
    const drawn = createElement(shape.tag, attributes, ...(inside ?? []));
    if (there >= 1 && back === 1 && !moves) return drawn;
    return (
      <g
        key={key}
        opacity={r(there * back)}
        transform={
          moves
            ? `translate(${r(cx * (1 - scale))} ${r(cy * (1 - scale))}) scale(${r(scale * 1e3) / 1e3})`
            : undefined
        }
      >
        {drawn}
      </g>
    );
  };

  /** What belongs to a connector and is not its line. */
  const onLine = new Set<Shape>();
  const mark = (shape: Shape | string, joins: boolean) => {
    if (typeof shape === 'string') return;
    if (joins) onLine.add(shape);
    const own = shape.part === undefined ? undefined : drawing.parts[shape.part];
    shape.inside?.forEach((child) => mark(child, own ? own.joins : joins));
  };
  drawing.shapes.forEach((shape) => mark(shape, false));

  return (
    <g
      data-dc-id={id}
      transform={`translate(${r(at.x)} ${r(at.y)}) scale(${Math.round(at.scale * 1e5) / 1e5})`}
    >
      {drawing.shapes.map((shape, n) => draw(shape, n, part(0)))}
    </g>
  );
}

const containsLine = (shape: Shape): boolean =>
  Boolean(shape.inside?.some((s) => typeof s !== 'string' && (s.line || containsLine(s))));

/** The first part of a line, by its length. */
export function cutLine(line: [number, number][], far: number): [number, number][] {
  const steps = line.slice(1).map(([x, y], n) => Math.hypot(x - line[n]![0], y - line[n]![1]));
  let left = steps.reduce((a, b) => a + b, 0) * clamp(far);
  const out = [line[0]!];
  for (const [n, step] of steps.entries()) {
    const [a, b] = [line[n]!, line[n + 1]!];
    if (left >= step) out.push(b);
    else {
      const part = step ? left / step : 0;
      out.push([mix(a[0], b[0], part), mix(a[1], b[1], part)]);
      break;
    }
    left -= step;
  }
  return out;
}

const familyOf = (shape: Shape) =>
  /mono/i.test(shape.props?.fontFamily ?? '') ? font.mono : font.sans;

/** What the names of a diagram's colors are in a clip. */
function kitColor(name: string): string | undefined {
  const soft = color.accentSoft ?? color.surface;
  const names: Record<string, string | undefined> = {
    page: color.canvas,
    ink: color.text,
    'ink-muted': color.textMuted,
    'ink-faint': color.textMuted,
    line: color.borderStrong ?? color.border,
    'line-strong': color.textMuted,
    grid: color.border,
    surface: color.surface,
    'surface-raised': color.surface,
    accent: color.accent,
    'accent-fill': soft,
    font: font.sans,
    'font-mono': font.mono,
  };
  if (Object.hasOwn(names, name)) return names[name];
  const [, kind, n] = /^(series|fill)-(\d)$/.exec(name) ?? [];
  if (!kind) return undefined;
  const own = chart[(Number(n) - 1) % chart.length] ?? color.accent;
  return kind === 'series' || !own ? own : tint(own);
}

/** A light version of a color, for the inside of a box. */
function tint(hex: string): string {
  const mixed = blend(paper(), hex, theme === 'dark' ? 0.24 : 0.12);
  return mixed === paper() ? hex : mixed;
}

// A saved diagram has the values that its canvas gives these names in light.
const SAVED: Record<string, string> = {
  '#1f1e1c': 'ink',
  '#5f5d58': 'ink-muted',
  '#8b8983': 'ink-faint',
  '#c9c6bf': 'line',
  '#7d7a73': 'line-strong',
  '#e8e6e1': 'grid',
  '#f6f5f2': 'surface',
  '#ffffff': 'surface-raised',
  '#257de0': 'series-1',
  '#e6f0fc': 'fill-1',
  '#f47230': 'series-2',
  '#00b894': 'series-3',
  '#f2a600': 'series-4',
  '#ee7fac': 'series-5',
  '#008a17': 'series-6',
  '#6a4ce2': 'series-7',
  '#ec4647': 'series-8',
  '#fdece3': 'fill-2',
  '#e0f6f1': 'fill-3',
  '#fdf3dc': 'fill-4',
  '#fcedf3': 'fill-5',
  '#e0f0e2': 'fill-6',
  '#ebe7fb': 'fill-7',
  '#fce5e5': 'fill-8',
};

export function repaint(value: string): string {
  const named = /^var\(--dc-diagram-([\w-]+)(?:,[^)]*)?\)$/.exec(value.trim());
  const name = named?.[1] ?? SAVED[value.toLowerCase()];
  return (name && kitColor(name)) || value;
}
