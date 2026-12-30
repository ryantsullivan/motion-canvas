import { beginsOf, CUT, HOWS, type How } from './begins';
import { flat } from './lines';
import { useLayoutEffect, useRef } from 'react';
import {
  Button,
  ColorField,
  IconButton,
  Menu,
  MenuItem,
  PropertyGroup,
  PropertyRow,
  Select,
  Switch,
} from '@canvas/design';
import {
  SHAPES,
  keysOf,
  properties,
  type Ease,
  type Key,
  type Move,
  type Scene,
  type Track,
} from './clip';
import { addChange, changesFor } from './changing';
import { SceneCaptions } from './CaptionsView';
import { FilmGroup, PlaceGroup } from './Film';
import { NumberField, WordsField } from './Fields';
import { ArrangeGroup, LookGroup } from './Look';
import { useEditor } from './hooks';
import { Diamond, Play, Plus, Trash2 } from './icons';
import { ms } from './json';
import {
  NONE,
  backdropOf,
  backgroundOf,
  backless,
  kitColors,
  nameOf,
  colorBehind,
  workedOut,
} from './looks';
import { EASES, PART_BY_PART, PRESETS, called, propertyOf } from './names';
import { builds } from './rows';
import { ChartRows, Findings } from './RowsView';
import { SoundPanel } from './SoundPanel';
import type { Cue } from './sounds';
import { inSeconds, lengthOf } from './timing';

/** The value that all have, or undefined when they differ. */
function common<T>(all: T[]): T | undefined {
  return all.every((one) => one === all[0]) ? all[0] : undefined;
}

const easeName = (ease: Ease | undefined, otherwise: string) =>
  ease === undefined ? otherwise : typeof ease === 'string' ? ease : 'custom';

/** A name that a kit adds shows as it is. */
const withOwn = (options: [string, string][], value: string): [string, string][] =>
  value === 'mixed' || options.some(([known]) => known === value)
    ? options
    : [...options, [value, value === 'custom' ? 'Its own curve' : value]];

/** How what is picked arrives or leaves. */
function MoveGroup({ which, repeated }: { which: 'enter' | 'exit'; repeated: boolean }) {
  const [editor, state] = useEditor();
  const { clip, elements, scene } = state;
  const length = clip.scenes.find((s) => s.id === scene)?.seconds ?? 1;
  const moves = elements.map((id) => editor.trackOf(id)?.[which]);
  const arrives = which === 'enter';
  const parts = elements.every((id) => builds(editor.elementOf(id)));
  const preset = common(moves.map((move) => (move ? (move.preset ?? 'fade') : 'none')));
  const ease = common(moves.map((move) => easeName(move?.ease, arrives ? 'out' : 'in')));
  const number = (name: 'at' | 'dur' | 'stagger') => common(moves.map((move) => move?.[name] ?? 0));
  const start = arrives ? 0 : ms(Math.max(0, length - 0.5));
  const set = (fields: Partial<Move>) =>
    editor.changePicked((track) => ({
      ...track,
      [which]: { at: start, dur: 0.5, ...track[which], ...fields },
    }));
  const choose = (preset: string) => {
    set({ preset });
    // Seeing it is how people choose.
    editor.later(250, editor.playPicked);
  };
  const off = !editor.editable;
  const title = arrives ? 'Arrives' : 'Leaves';
  return (
    <PropertyGroup label={title}>
      <PropertyRow label="How">
        <Select
          label={`How it ${title.toLowerCase()}`}
          value={preset ?? 'mixed'}
          options={withOwn(
            [
              ['none', arrives ? 'There from the start' : 'Stays to the end'],
              ...(parts ? [PART_BY_PART] : []),
              ...PRESETS,
            ],
            preset ?? 'mixed',
          )}
          disabled={off}
          onChange={(to) =>
            to === 'none'
              ? editor.changePicked((track) => ({ ...track, [which]: undefined }))
              : choose(to)
          }
        />
      </PropertyRow>
      {moves.every(Boolean) && (
        <>
          <PropertyRow label="Starts">
            <NumberField
              label={`${title}: starts at`}
              unit="s"
              step={0.1}
              min={0}
              max={length}
              value={number('at')}
              disabled={off}
              onChange={(at) => set({ at })}
            />
          </PropertyRow>
          <PropertyRow label="Takes">
            <NumberField
              label={`${title}: takes`}
              unit="s"
              step={0.1}
              min={0}
              max={length}
              value={number('dur')}
              disabled={off}
              onChange={(dur) => set({ dur })}
            />
          </PropertyRow>
          {(repeated || (preset === PART_BY_PART[0] && arrives)) && (
            <PropertyRow label="Each after">
              <NumberField
                label={`${title}: each one after the one before by`}
                unit="s"
                step={0.02}
                min={0}
                max={length}
                value={number('stagger')}
                disabled={off}
                onChange={(stagger) => set({ stagger })}
              />
            </PropertyRow>
          )}
          {preset !== 'cut' && (
            <PropertyRow label="Pace">
              <Select
                label={`${title}: pace`}
                value={ease ?? 'mixed'}
                options={withOwn(
                  EASES.filter(([name]) => name !== 'hold'),
                  ease ?? 'mixed',
                )}
                disabled={off}
                onChange={(to) => set({ ease: to === (arrives ? 'out' : 'in') ? undefined : to })}
              />
            </PropertyRow>
          )}
        </>
      )}
    </PropertyGroup>
  );
}

/** One property's keyframes: when, what, and how it gets there. */
function Keyframes({ id, track, name }: { id: string; track: Track; name: string }) {
  const [editor, state] = useEditor();
  const { clip, scene, kit } = state;
  const length = clip.scenes.find((s) => s.id === scene)?.seconds ?? 1;
  const about = propertyOf(name);
  const keys = keysOf(track, name);
  const off = !editor.editable;
  const write = (next: Key[]) =>
    void editor.setTrack(id, { ...track, [name]: [...next].sort((a, b) => a[0] - b[0]) });
  // One that it is moved onto makes way, as on the timeline. Two at one time that were there are a jump.
  const change = (index: number, key: Key) =>
    write(
      keys.flatMap((was, i) =>
        i === index
          ? [key]
          : key[0] !== keys[index]![0] && Math.abs(was[0] - key[0]) < 0.0005
            ? []
            : [was],
      ),
    );
  // Keyframes hold plain colors, which Claude writes as names of the kit only in code.
  const colors = kitColors(kit).map((swatch) => ({ ...swatch, value: swatch.color! }));
  const addHere = () => {
    const at = editor.time;
    const before = keys.filter((key) => key[0] <= at).at(-1) ?? keys[0];
    const value = before?.[1] ?? about.rest;
    if (!keys.some((key) => Math.abs(key[0] - at) < 0.0005)) write([...keys, [at, value]]);
  };
  return (
    <div className="mc-keyframes" role="group" aria-label={about.label}>
      <header>
        <span>{about.label}</span>
        <IconButton
          label="Add a keyframe at the playhead"
          size="sm"
          disabled={off}
          onClick={addHere}
        >
          <Diamond size={14} aria-hidden="true" />
        </IconButton>
      </header>
      {keys.map((key, index) => {
        const [at, value, ease] = key;
        const says = `${about.label}, keyframe ${index + 1}`;
        const times = about.times ?? 1;
        const to = (next: string | number): Key =>
          ease === undefined ? [at, next] : [at, next, ease];
        return (
          <div key={index} className="mc-keyframe">
            <NumberField
              label={`${says}: time`}
              unit="s"
              step={0.1}
              min={0}
              max={length}
              value={at}
              disabled={off}
              onChange={(moved) => change(index, [moved, ...key.slice(1)] as unknown as Key)}
            />
            {typeof value === 'number' ? (
              <NumberField
                label={`${says}: value`}
                unit={about.unit}
                step={about.step}
                min={about.min}
                max={about.max}
                value={value * times}
                disabled={off}
                onChange={(next) => change(index, to(next / times))}
              />
            ) : /^#[\da-f]{3,8}$/i.test(value) ? (
              <ColorField
                label={says}
                value={value}
                options={colors}
                other
                disabled={off}
                onChange={(next) => change(index, to(next))}
              />
            ) : (
              <WordsField
                whole
                label={`${says}: words`}
                value={value}
                disabled={off}
                onChange={(next) => change(index, to(next))}
              />
            )}
            <IconButton
              label="Delete keyframe"
              size="sm"
              disabled={off}
              onClick={() => write(keys.filter((_, i) => i !== index))}
            >
              <Trash2 size={14} aria-hidden="true" />
            </IconButton>
            {index > 0 && (
              <Select
                label={`${says}: pace`}
                value={easeName(ease, 'in-out')}
                options={withOwn(EASES, easeName(ease, 'in-out'))}
                disabled={off}
                onChange={(next) =>
                  change(index, next === 'in-out' ? [at, value] : [at, value, next])
                }
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

/** What is picked: its words, how it arrives and leaves, and what else of it changes. */
function Picked() {
  const [editor, state] = useEditor();
  const { elements, scene, written } = state;
  const all = elements.map((id) => editor.elementOf(id));
  const one = elements.length === 1 ? elements[0]! : null;
  const element = one === null ? undefined : all[0];
  const track = one === null ? undefined : editor.trackOf(one);
  const names = properties(track);
  const off = !editor.editable;
  const more = Object.entries(changesFor(track, element));
  const shown = state.boxes.scene === scene ? state.boxes.boxes : [];
  const times = shown.filter(({ id }) => id === one).length;
  return (
    <>
      <header className="mc-panel-head">
        <h2>{one === null ? `${elements.length} elements` : called(element, one, state.clip)}</h2>
        <IconButton
          label="Play what it does"
          shortcut="Shift-Space"
          size="sm"
          disabled={!elements.some((id) => editor.trackOf(id))}
          onClick={editor.playPicked}
        >
          <Play size={16} aria-hidden="true" />
        </IconButton>
      </header>
      {one !== null && times > 1 && (
        <p className="mc-hint">
          The scene draws this {times} times. What you change here changes in all of them.
        </p>
      )}
      {one !== null && <Findings element={one} />}
      {one !== null && element && element.texts.length > 0 && scene && (
        <PropertyGroup label="Words">
          {element.texts.map((text, run) => (
            <WordsField
              whole
              key={run}
              label={element.texts.length > 1 ? `Words, piece ${run + 1}` : 'Words'}
              long={element.text && element.name === 'text'}
              snug
              value={
                written?.scene === scene && written.id === one && element.texts.length === 1
                  ? flat(written.text)
                  : flat(text)
              }
              disabled={off}
              onType={(to) =>
                editor.typeAside(scene, one, to, element.texts.length > 1 ? run : undefined)
              }
              onClose={editor.doneAside}
            />
          ))}
        </PropertyGroup>
      )}
      <LookGroup />
      <FilmGroup />
      {one !== null && element && ['Film', 'image'].includes(element.name) && (
        <PlaceGroup element={element} />
      )}
      <ArrangeGroup />
      {one !== null && <ChartRows id={one} element={element} />}
      <MoveGroup which="enter" repeated={all.some((e) => e?.repeated)} />
      <MoveGroup which="exit" repeated={all.some((e) => e?.repeated)} />
      {one !== null && (
        <PropertyGroup label="Changes">
          {names.map((name) => (
            <Keyframes key={name} id={one} track={track!} name={name} />
          ))}
          {!names.length && (
            <p className="mc-hint">Nothing else of it changes while it is there.</p>
          )}
          <div>
            <Menu
              align="start"
              label="Add a change"
              trigger={
                <Button size="sm" disabled={off}>
                  <Plus size={14} aria-hidden="true" />
                  Add a change
                </Button>
              }
            >
              {more.map(([name, { label }]) => (
                <MenuItem key={name} onSelect={() => addChange(editor, name)}>
                  {label}
                </MenuItem>
              ))}
            </Menu>
          </div>
        </PropertyGroup>
      )}
    </>
  );
}

/** The color behind everything on the scene. */
function BackgroundRow() {
  const [editor, state] = useEditor();
  const back = backgroundOf(editor, state);
  const colors = kitColors(state.kit);
  // Without one, a clear export of the scene lets what is under it show.
  const options = [NONE, ...colors];
  if (!back && !backless(editor, state)) return null;
  return (
    <PropertyRow label="Background">
      <ColorField
        label="Background"
        value={back ? backdropOf(back, colors, state.kit) : NONE.value}
        options={options}
        other
        disabled={!editor.editable || (!!back && workedOut(back, 'fill'))}
        onChange={(to) => void colorBehind(editor, to)}
      />
    </PropertyRow>
  );
}

/** How a scene takes over from the one before. */
function BeginsRow({ scene }: { scene: Scene }) {
  const [editor, { clip }] = useEditor();
  const plays = clip.scenes.filter((s) => !s.hidden || s.id === scene.id);
  if (plays[0]?.id === scene.id) return null;
  const begins = beginsOf(scene);
  return (
    <PropertyRow label="Transition">
      <span className="mc-pair" data-first={begins ? true : undefined}>
        <Select
          label="How the scene begins"
          value={begins?.with ?? 'cut'}
          options={[['cut', CUT], ...HOWS]}
          disabled={!editor.editable}
          onChange={(to) => editor.beginWith(scene.id, to === 'cut' ? null : (to as How))}
        />
        {begins && (
          <NumberField
            label="How long that takes"
            unit="s"
            step={0.1}
            min={0.1}
            max={3}
            value={begins.seconds}
            disabled={!editor.editable}
            onChange={(seconds) => editor.setScene(scene.id, { begins: { ...begins, seconds } })}
          />
        )}
      </span>
    </PropertyRow>
  );
}

/** The colors that a clip's own look starts with. The others follow from them. */
const START = ['canvas', 'text', 'accent'];

/** The scene, and the clip it is in. */
function Nothing() {
  const [editor, state] = useEditor();
  const { clip, scene, kit } = state;
  const here = clip.scenes.find((s) => s.id === scene);
  const off = !editor.editable;
  const shape = SHAPES.find(([, w, h]) => w * clip.height === h * clip.width);
  // A brand kit keeps its colors.
  const plain = kit?.ownColors ?? false;
  const own = plain && START.some((name) => clip.colors[name]);
  const swatches = kitColors(kit).map((swatch) => ({ ...swatch, value: swatch.color! }));
  const kits = (kit?.kits ?? []).map(({ id, label }): [string, string] => [id, label]);
  return (
    <>
      {here && (
        <>
          <header className="mc-panel-head">
            <h2>Scene</h2>
          </header>
          <PropertyRow label="Name">
            <WordsField
              label="Scene name"
              value={here.name}
              disabled={off}
              needed
              onChange={(name) => editor.setScene(here.id, { name: name.trim() })}
            />
          </PropertyRow>
          <PropertyRow label="Length">
            <NumberField
              label="Length of the scene"
              unit="s"
              step={0.5}
              min={0.1}
              max={3600}
              value={here.seconds}
              disabled={off}
              onChange={(seconds) => editor.setScene(here.id, { seconds })}
            />
          </PropertyRow>
          <BackgroundRow />
          <BeginsRow scene={here} />
          <PropertyRow label="Plays">
            <Switch
              label="Plays in the clip"
              checked={!here.hidden}
              disabled={off}
              onChange={(plays) => editor.setScene(here.id, { hidden: plays ? undefined : true })}
            />
          </PropertyRow>
          <PropertyGroup label="What it says">
            <WordsField
              label="What this scene says"
              long
              value={here.words ?? ''}
              placeholder="The point of this scene, in a sentence"
              disabled={off}
              onChange={(words) =>
                editor.setScene(here.id, { words: words.trim() ? words : undefined })
              }
            />
          </PropertyGroup>
          <SceneCaptions scene={here.id} />
        </>
      )}
      <Findings />
      <header className="mc-panel-head">
        <h2>Clip</h2>
      </header>
      <PropertyRow label="Length">
        <span className="mc-fact">{inSeconds(lengthOf(clip.scenes))}</span>
      </PropertyRow>
      <PropertyRow label="Shape">
        <Select
          label="Shape of the clip"
          value={shape?.[0] ?? 'own'}
          options={[
            ...SHAPES.map(([name, , , about]): [string, string] => [name, `${about}, ${name}`]),
            ...(shape ? [] : [['own', `${clip.width} × ${clip.height}`] as [string, string]]),
          ]}
          disabled={off}
          onChange={(to) => {
            const [, width, height, about] = SHAPES.find(([name]) => name === to) ?? [];
            if (!width || !height) return;
            editor.setClip({ size: { width, height } });
            const drawn = Object.keys(clip.code).length > 0;
            if (drawn)
              editor.review.ask(
                `Fit every scene to the new shape, ${about!.toLowerCase()} ${width} × ${height}`,
                'clip',
              );
          }}
        />
      </PropertyRow>
      {kits.length > 0 && (
        <PropertyRow label="Brand">
          <Select
            label="Brand"
            value={clip.kit}
            options={kits}
            disabled={off}
            onChange={(to) => editor.setClip({ kit: to })}
          />
        </PropertyRow>
      )}
      <PropertyRow label="Colors">
        <Select
          label="Colors"
          value={own ? 'own' : clip.theme}
          options={[
            ['light', 'Light'],
            ['dark', 'Dark'],
            ...(plain ? [['own', 'Its own'] as [string, string]] : []),
          ]}
          disabled={off}
          onChange={(to) => {
            if (to !== 'own') {
              // Those of what is drawn stay, since the scenes ask for them.
              const rest = Object.entries(clip.colors).filter(
                ([name]) => !kit?.kitNames.includes(name),
              );
              const colors = rest.length ? Object.fromEntries(rest) : undefined;
              return editor.setClip({ theme: to, colors });
            }
            // They start as what the clip has now, so that nothing jumps.
            const has = kit?.names.color ?? {};
            const colors = START.flatMap((name) => (has[name] ? [[name, has[name]]] : []));
            editor.setClip({ colors: { ...Object.fromEntries(colors), ...clip.colors } });
          }}
        />
      </PropertyRow>
      {plain &&
        Object.entries(clip.colors).map(([name, color]) => (
          <PropertyRow key={name} label={nameOf(name, color)}>
            <ColorField
              label={`${nameOf(name, color)} of the clip`}
              value={color}
              options={swatches}
              other
              disabled={off}
              onChange={(to) => editor.setClip({ colors: { ...clip.colors, [name]: to } })}
            />
          </PropertyRow>
        ))}
    </>
  );
}

export function Properties({ onRecord }: { onRecord?: (cue: Cue) => void }) {
  const [, state] = useEditor();
  const cue = state.clip.audio.find(({ id }) => id === state.sound);
  const all = useRef<HTMLDivElement>(null);
  const what = [state.scene, state.sound, ...state.elements].join(' ');
  // What was picked before may have been scrolled far down.
  useLayoutEffect(() => {
    for (let at: HTMLElement | null = all.current; at; at = at.parentElement) at.scrollTop = 0;
  }, [what]);
  return (
    <div
      ref={all}
      className="mc-properties"
      onKeyDown={(e) => {
        // A field that Enter or Escape leaves gives the keys back to the scene, not to nothing.
        // A list keeps the keys after a choice. Escape has nothing to give back there, and leaves it.
        if (e.key === 'Escape' && e.target instanceof HTMLSelectElement) {
          e.preventDefault();
          e.target.blur();
        }
        if (e.key === 'Enter' || e.key === 'Escape')
          setTimeout(() => {
            if (document.activeElement === document.body)
              document.getElementById('mc-frame')?.focus({ preventScroll: true });
          });
      }}
    >
      {cue ? (
        <SoundPanel key={cue.id} cue={cue} onRecord={onRecord && (() => onRecord(cue))} />
      ) : state.elements.length ? (
        <Picked />
      ) : (
        <Nothing />
      )}
      {state.kit?.problems.map((problem) => (
        <p key={problem} className="mc-hint">
          {problem}
        </p>
      ))}
    </div>
  );
}
