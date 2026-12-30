// The small bar beside what is picked, with what people change most.
import { useEffect, useRef, useState } from 'react';
import {
  CommandDropdown,
  Toolbar,
  ToolbarButton,
  ToolbarSeparator,
  offer,
  typesIn,
  useToolbarPlace,
  type Command,
  type MenuEntry,
} from '@canvas/design';
import type { Move } from './clip';
import { NumberField } from './Fields';
import { useEditor } from './hooks';
import { ChevronDown, LogIn, MoreHorizontal } from './icons';
import { ColorOf } from './Look';
import { lookedAt, setSize, sizeOf, workedOut } from './looks';
import { PART_BY_PART, PRESETS, called } from './names';
import { fills, type Rect } from './placing';
import type { Box } from './protocol';
import { builds } from './rows';

/** The commands that the bar has, which are the same as in the menus. */
export interface BarCommands {
  words: Command;
  rows: Command;
  bold: Command;
  split: Command;
  mute: Command;
  playPicked: Command;
  comment: Command;
  ask: Command;
  /** What the More button holds. */
  more: MenuEntry[][];
}

/** The keys stay with the scene, whatever a menu does with them. */
const toScene = () => document.getElementById('mc-frame')?.focus({ preventScroll: true });
const fromScene = (command: Command): Command => ({
  ...command,
  run: () => {
    toScene();
    command.run();
  },
});
const allFromScene = (entry: MenuEntry): MenuEntry =>
  'within' in entry
    ? { ...entry, within: entry.within.map((group) => group.map(fromScene)) }
    : fromScene(entry);

export function Beside({ boxes, commands }: { boxes: Box[]; commands: BarCommands }) {
  const [editor, state] = useEditor();
  const { elements } = state;
  const bar = useRef<HTMLDivElement>(null);
  const picked = boxes.filter(({ id }) => elements.includes(id));
  const frame = () => document.getElementById('mc-frame')!;
  const onScreen = ({ x, y, width, height }: Rect) => {
    const r = frame().getBoundingClientRect();
    const [left, top] = [r.x + x * r.width, r.y + y * r.height];
    return { left, top, right: left + width * r.width, bottom: top + height * r.height };
  };
  // The box of a group goes around what is picked in it, and leaves no room beside that.
  const holders = new Set<string>();
  for (const id of elements)
    for (let up = editor.elementOf(id)?.parent; up !== undefined; up = editor.elementOf(up)?.parent)
      holders.add(up);
  const others = boxes.filter((b) => !elements.includes(b.id) && !holders.has(b.id) && !fills(b));
  useToolbarPlace(bar, {
    view: () => frame().closest<HTMLElement>('.mc-room'),
    // The handle that turns it stands outside of it.
    over: () => [
      ...picked.map(onScreen),
      ...[...document.querySelectorAll('.mc-turner')].map((one) => one.getBoundingClientRect()),
    ],
    avoid: () => [
      ...others.map(onScreen),
      ...(state.boxes.caption ? [onScreen(state.boxes.caption)] : []),
      // The ends of its way can be dragged, and what Claude suggests instead can be read.
      ...[...document.querySelectorAll('.mc-point, .mc-suggested-words')].map((point) =>
        point.getBoundingClientRect(),
      ),
    ],
    content: frame,
  });

  const all = elements.map((id) => editor.elementOf(id));
  const looked = lookedAt(editor, state);
  const texts = looked?.kind === 'text' ? looked.all : null;
  const sizes = elements.map((id) =>
    sizeOf(
      editor.elementOf(id),
      state.drawn.find((d) => d.id === id),
    ),
  );
  const { words, rows, bold, split, mute, playPicked, comment, ask, more } = commands;
  const button = (command: Command, tone?: 'claude') => (
    <ToolbarButton
      label={command.title}
      shortcut={command.keys}
      tone={tone}
      disabled={!command.enabled}
      onClick={() => command.enabled && command.run()}
    >
      {command.icon}
    </ToolbarButton>
  );
  const arrives = elements.map((id) => editor.trackOf(id)?.enter);
  const presets = arrives.map((move) => (move ? (move.preset ?? 'fade') : 'none'));
  const preset = presets.every((one) => one === presets[0]) ? presets[0]! : 'mixed';
  const known: [string, string][] = [
    ...(all.every(builds) ? [PART_BY_PART] : []),
    ...PRESETS,
    ['none', 'There from the start'],
  ];
  const arriving =
    preset === 'none'
      ? 'From the start'
      : (known.find(([value]) => value === preset)?.[1] ?? 'Mixed');
  const arrive = (to: string) => {
    toScene();
    editor.changePicked((track) => {
      const enter: Move = { at: 0, dur: 0.5, ...track.enter, preset: to };
      return { ...track, enter: to === 'none' ? undefined : enter };
    });
    // Seeing it is how people choose.
    if (to !== 'none') editor.later(250, editor.playPicked);
  };
  // With Shift down the next press picks one more, which can be under the bar.
  const [aside, setAside] = useState(false);
  useEffect(() => {
    const press = (e: KeyboardEvent) =>
      setAside(e.shiftKey && e.key === 'Shift' && !typesIn(document.activeElement));
    const leave = () => setAside(false);
    addEventListener('keydown', press);
    addEventListener('keyup', leave);
    addEventListener('blur', leave);
    return () => {
      removeEventListener('keydown', press);
      removeEventListener('keyup', leave);
      removeEventListener('blur', leave);
    };
  }, []);
  return (
    <Toolbar
      ref={bar}
      data-aside={aside || undefined}
      className="mc-beside"
      role="toolbar"
      aria-label={
        elements.length === 1
          ? called(all[0], elements[0]!, state.clip)
          : `${elements.length} elements`
      }
      data-region
      // The keys stay with the scene, but for the one field.
      onMouseDown={(e) => !(e.target instanceof HTMLInputElement) && e.preventDefault()}
      onKeyDown={(e) => {
        // Once the field has taken its number, the keys are the scene's again.
        // What a menu of the bar holds is heard here too, and sees to its own keys.
        const own = e.target instanceof HTMLInputElement && e.currentTarget.contains(e.target);
        if (own && ['Enter', 'Escape'].includes(e.key)) setTimeout(toScene);
      }}
    >
      {looked && (
        <ColorOf
          name={looked.kind === 'line' ? 'stroke' : 'fill'}
          label={looked.kind === 'shape' ? 'Fill' : 'Color'}
        />
      )}
      {texts && (
        <>
          <NumberField
            label="Size of the letters"
            min={1}
            max={2000}
            step={2}
            value={sizes.every((size) => size === sizes[0]) ? sizes[0] : undefined}
            placeholder="–"
            disabled={!editor.editable || texts.some((e) => workedOut(e, 'fontSize'))}
            onChange={(size) => void setSize(editor, size)}
          />
          <ToolbarButton
            label={bold.title}
            shortcut={bold.keys}
            pressed={bold.checked}
            disabled={!bold.enabled}
            onClick={bold.run}
          >
            {bold.icon}
          </ToolbarButton>
        </>
      )}
      {!texts && words.enabled && button(words)}
      {rows.enabled && button(rows)}
      {split.enabled && button(split)}
      {mute.enabled && button(mute)}
      <CommandDropdown
        align="start"
        label="How it arrives"
        disabled={!editor.editable}
        groups={[
          known.map(([value, name]) => ({
            ...offer(`arrive.${value}`, name, () => arrive(value)),
            checked: preset === value,
          })),
        ]}
        trigger={
          <button
            type="button"
            className="dc-bubble-button dc-bubble-button-wide"
            aria-label={`${arriving}, how it arrives`}
          >
            <LogIn size={16} aria-hidden="true" />
            <span className="mc-arrives">{arriving}</span>
            <ChevronDown size={12} aria-hidden="true" />
          </button>
        }
      />
      {button(playPicked)}
      <CommandDropdown
        label="More"
        groups={more.map((group) => group.map(allFromScene))}
        trigger={
          <button type="button" className="dc-bubble-button" aria-label="More">
            <MoreHorizontal size={16} aria-hidden="true" />
          </button>
        }
      />
      <ToolbarSeparator />
      {button(comment)}
      {button(ask, 'claude')}
    </Toolbar>
  );
}
