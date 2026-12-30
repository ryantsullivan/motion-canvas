import { useEffect, useRef, useState } from 'react';
import {
  Button,
  CommandDropdown,
  ContextMenu,
  IconButton,
  browserMenu,
  type MenuEntry,
  Tooltip,
} from '@canvas/design';
import { BriefFields } from './Brief';
import { Card } from './Card';
import { hasNext, isDrawn, type Scene } from './clip';
import { drag } from './dragging';
import { NumberField, WordsField } from './Fields';
import { useEditor, useInSight, useReview } from './hooks';
import { Combine, EyeOff, GripVertical, MoreHorizontal, Plus, Sparkles } from './icons';
import { Suggested } from './review/ReviewStrip';
import { cardUrl } from './studio';
import { clock, inSeconds, lengthOf } from './timing';

/** Where a dragged card would go: before the card at `to`, shown at a side of the card `by`. */
interface Place {
  id: string;
  to: number;
  by: number;
  side: 'before' | 'after';
}

const DRAW = 'Draw every scene that is still a card, one after another, as the cards say.';
const FIELD = 'input, textarea, button';

/** The claim and one card for each scene, to put in order, join and rewrite before anything is drawn. */
export function Storyboard({
  groups,
  renaming,
  onRenaming,
}: {
  groups: MenuEntry[][];
  /** The scene whose name is being typed. */
  renaming: string | null;
  onRenaming: (scene: string | null) => void;
}) {
  const [editor, state] = useEditor();
  const [review] = useReview();
  const { clip, scene } = state;
  const list = useRef<HTMLOListElement>(null);
  const [moving, setMoving] = useState<Place | null>(null);
  const off = !editor.editable;
  const length = lengthOf(clip.scenes);
  const { brief } = clip;
  const undrawn = clip.scenes.filter((s) => !isDrawn(clip, s.id)).length;

  // The keys go along when they moved to another card.
  useEffect(() => {
    const card = list.current?.querySelector<HTMLElement>(`[data-scene="${scene}"]`);
    if (document.activeElement?.matches('.mc-beat')) card?.focus();
  }, [scene]);
  useInSight(list, scene);

  const placeAt = (id: string, x: number, y: number): Place => {
    const boxes = [...list.current!.querySelectorAll('.mc-beat')].map((card) =>
      card.getBoundingClientRect(),
    );
    const row = boxes.findIndex((box) => y < box.bottom);
    if (row < 0) return { id, to: boxes.length, by: boxes.length - 1, side: 'after' };
    const next = boxes.findIndex((box, i) => i >= row && box.top > boxes[row]!.top + 1);
    const end = next < 0 ? boxes.length : next;
    for (let i = row; i < end; i++) {
      const box = boxes[i]!;
      if (x < box.left + box.width / 2) return { id, to: i, by: i, side: 'before' };
    }
    return { id, to: end, by: end - 1, side: 'after' };
  };
  const startMoving = (e: React.PointerEvent, id: string) => {
    const target = e.target as Element;
    // The menu of a card is on the page elsewhere, and its presses come here too.
    if (!e.currentTarget.contains(target)) return;
    const grip = target.closest('.mc-beat-grip');
    // A finger scrolls the board, and moves a card by its grip.
    if (off || (!grip && (e.pointerType !== 'mouse' || target.closest(FIELD)))) return;
    const what = {
      move: (_dx: number, _dy: number, { clientX, clientY }: PointerEvent) =>
        setMoving(placeAt(id, clientX, clientY)),
      drop: () =>
        setMoving((was) => {
          // The clip can have changed since the press.
          const index = editor.getState().clip.scenes.findIndex((s) => s.id === id);
          if (was) queueMicrotask(() => editor.moveScene(id, was.to > index ? was.to - 1 : was.to));
          return null;
        }),
      cancel: () => setMoving(null),
    };
    drag(e, what, list.current);
  };

  // Before itself or before the next one is where it is already.
  const from = clip.scenes.findIndex((s) => s.id === moving?.id);
  const goes = moving !== null && moving.to !== from && moving.to !== from + 1;

  return (
    <section className="mc-board" aria-label="Storyboard" data-region tabIndex={-1}>
      <header className="mc-board-head">
        <WordsField
          label="The one thing this clip says"
          long
          value={clip.claim}
          placeholder="The one thing this clip says, in a sentence"
          disabled={off}
          onChange={(claim) => editor.setClip({ claim: claim.trim() })}
        />
        <Suggested view="storyboard" />
        <div className="mc-brief">
          <BriefFields />
          <p className="mc-board-length">
            <strong>{inSeconds(length)}</strong> now
            {brief.seconds !== undefined && Math.abs(length - brief.seconds) >= 0.5 && (
              <span>
                , {inSeconds(Math.abs(length - brief.seconds))}{' '}
                {length > brief.seconds ? 'too long' : 'left to fill'}
              </span>
            )}
          </p>
          {undrawn > 1 && (
            <Button size="sm" disabled={!editor.connected} onClick={() => review.ask(DRAW, 'clip')}>
              <Sparkles size={14} aria-hidden="true" className="mc-clay" />
              Ask AI to draw {undrawn === clip.scenes.length ? 'all' : 'the other'} {undrawn}
            </Button>
          )}
        </div>
      </header>
      <ol ref={list} className="mc-beats" data-moving={moving ? '' : undefined}>
        {clip.scenes.map((one, index) => (
          <Beat
            key={one.id}
            scene={one}
            index={index}
            groups={groups}
            naming={renaming === one.id}
            onNamed={() => onRenaming(null)}
            moved={moving?.id === one.id}
            mark={moving && goes && moving.by === index ? moving.side : undefined}
            onPress={(e) => startMoving(e, one.id)}
          />
        ))}
        <li className="mc-beat-new">
          <Button
            variant="ghost"
            disabled={off}
            onClick={() => {
              const last = clip.scenes.at(-1);
              if (last) editor.goToScene(last.id);
              onRenaming(editor.addScene());
            }}
          >
            <Plus size={16} aria-hidden="true" />
            Add a scene
          </Button>
        </li>
      </ol>
    </section>
  );
}

/** One scene as a card: what it says, what it shows and how long it takes. */
function Beat({
  scene: { id, name, seconds, words, picture, hidden },
  index,
  groups,
  naming,
  onNamed,
  moved,
  mark,
  onPress,
}: {
  scene: Scene;
  index: number;
  groups: MenuEntry[][];
  naming: boolean;
  onNamed: () => void;
  moved: boolean;
  /** The side of it that a dragged card would go to. */
  mark: 'before' | 'after' | undefined;
  onPress: (e: React.PointerEvent) => void;
}) {
  const [editor, state] = useEditor();
  const { clip, scene, cards, claude, marked } = state;
  const off = !editor.editable;
  const drawn = isDrawn(clip, id);
  const openIt = () => {
    editor.goToScene(id);
    editor.view('scenes');
  };
  return (
    <ContextMenu label={name} groups={groups} onOpen={() => editor.goToScene(id)}>
      <li
        className="mc-beat"
        data-scene={id}
        aria-label={`Scene ${index + 1}, ${name}`}
        aria-current={id === scene || undefined}
        tabIndex={0}
        data-hidden={hidden || undefined}
        data-moved={moved || undefined}
        data-mark={mark}
        data-claude={claude?.scene === id || marked?.scene === id || undefined}
        onPointerDown={onPress}
        onFocus={() => editor.goToScene(id)}
        onKeyDown={(e) => {
          const card = e.currentTarget;
          if (e.target === card) {
            if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              card.querySelector('textarea')?.focus();
            } else if ((e.key === 'Delete' || e.key === 'Backspace') && !off) {
              e.preventDefault();
              const beside = [card.nextElementSibling, card.previousElementSibling];
              const next = beside.find((other) => other?.matches('.mc-beat'));
              if (next instanceof HTMLElement) next.focus();
              editor.removeScene(id);
            }
          } else if (
            (e.key === 'Escape' || e.key === 'Enter') &&
            (e.target as Element).matches('input, textarea') &&
            document.activeElement !== e.target
          ) {
            // The field was left, and the keys stay with its card.
            card.focus();
          }
        }}
      >
        <header>
          <span className="mc-beat-grip" aria-hidden="true">
            <GripVertical size={14} />
            {index + 1}
          </span>
          <span className="mc-beat-name" {...browserMenu}>
            <WordsField
              label={`Name of scene ${index + 1}`}
              start={naming}
              value={name}
              disabled={off}
              needed
              onChange={(to) => editor.setScene(id, { name: to.trim() })}
              onClose={onNamed}
            />
          </span>
          {hidden && <EyeOff size={14} role="img" aria-label="Left out of the clip" />}
          <span {...browserMenu}>
            <NumberField
              label={`Length of scene ${index + 1}`}
              unit="s"
              step={0.5}
              min={0.1}
              max={3600}
              value={seconds}
              disabled={off}
              onChange={(to) => editor.setScene(id, { seconds: to })}
            />
          </span>
        </header>
        <Tooltip content="Double-click to open the scene" side="bottom">
          <div
            className="mc-beat-picture"
            onDoubleClick={() => openIt()}
            style={{ '--shape': clip.width / clip.height } as React.CSSProperties}
          >
            <Card
              url={cards[id] && cardUrl(editor.path, id, cards[id])}
              shape={clip.width / clip.height}
            />
            {!drawn && (
              <Button size="sm" onClick={openIt}>
                Not drawn yet. Draw it
              </Button>
            )}
          </div>
        </Tooltip>
        <div className="mc-beat-words" {...browserMenu}>
          <label>
            <span>Says</span>
            <WordsField
              label={`What scene ${index + 1} says`}
              long
              value={words ?? ''}
              placeholder="The point of this scene, in a sentence"
              disabled={off}
              onChange={(to) => editor.setScene(id, { words: to.trim() || undefined })}
            />
          </label>
          <label>
            <span>Shows</span>
            <WordsField
              label={`What scene ${index + 1} shows`}
              long
              value={picture ?? ''}
              placeholder="What people see, in a line"
              disabled={off}
              onChange={(to) => editor.setScene(id, { picture: to.trim() || undefined })}
            />
          </label>
        </div>
        <Suggested scene={id} view="storyboard" />
        <footer>
          <Button
            size="sm"
            variant="ghost"
            disabled={off || !hasNext(clip, index)}
            onClick={() => editor.mergeWithNext(id)}
          >
            <Combine size={14} aria-hidden="true" />
            Merge with next
          </Button>
          <CommandDropdown
            label={name}
            groups={groups}
            trigger={
              <IconButton label={`More for ${name}`} size="sm">
                <MoreHorizontal size={16} aria-hidden="true" />
              </IconButton>
            }
          />
        </footer>
        <span className="mc-spoken">
          {clock(startOf(clip.scenes, index))} from the start of the clip
        </span>
      </li>
    </ContextMenu>
  );
}

const startOf = (scenes: Scene[], index: number) => lengthOf(scenes.slice(0, index));
