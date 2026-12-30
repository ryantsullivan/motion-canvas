import { useEffect, useRef, useState } from 'react';
import { ContextMenu, IconButton, type MenuEntry } from '@canvas/design';
import { Card } from './Card';
import { drag } from './dragging';
import { WordsField } from './Fields';
import { useEditor } from './hooks';
import { choose } from './filming';
import { EyeOff, ImagePlus, Plus, Video, X } from './icons';
import { cardUrl } from './studio';
import { inSeconds } from './timing';

/** The scenes in order, each with its picture. */
export function Scenes({
  groups,
  renaming,
  onRenaming,
  onRecord,
  onClose,
}: {
  groups: MenuEntry[][];
  /** The scene whose name is being typed. */
  renaming: string | null;
  onRenaming: (scene: string | null) => void;
  /** Record the screen or the camera. Missing while something else is recorded. */
  onRecord?: () => void;
  /** Take the list away, where it lies over the scene. */
  onClose?: (() => void) | null;
}) {
  const [editor, state] = useEditor();
  const { clip, scene, cards, claude, marked } = state;
  const list = useRef<HTMLDivElement>(null);
  /** The scene that is dragged, and before which it would go. */
  const [moving, setMoving] = useState<{ id: string; to: number } | null>(null);
  // It can go to another place in the list, too.
  const place = clip.scenes.findIndex(({ id }) => id === scene);
  useEffect(() => {
    list.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    // The keys go along with the choice, so that a menu opens for the scene that is picked.
    const { activeElement } = document;
    if (activeElement?.role === 'option' && list.current?.contains(activeElement))
      list.current
        .querySelector<HTMLElement>('[aria-selected="true"]')
        ?.focus({ preventScroll: true });
  }, [scene, place]);
  const placeAt = (y: number) => {
    const rows = [...list.current!.querySelectorAll('[role="option"]')];
    const at = rows.findIndex((row) => {
      const r = row.getBoundingClientRect();
      return y < r.y + r.height / 2;
    });
    return at < 0 ? rows.length : at;
  };
  return (
    <div className="mc-scenes">
      <header className="mc-panel-head">
        <h2>Scenes</h2>
        <span className="mc-buttons">
          <IconButton
            label="Add a video or photo"
            shortcut="Shift-A"
            size="sm"
            disabled={!editor.editable}
            onClick={() => choose(editor, 'new')}
          >
            <ImagePlus size={16} aria-hidden="true" />
          </IconButton>
          <IconButton
            label="Record screen or camera"
            shortcut="Shift-V"
            size="sm"
            disabled={!editor.editable || !onRecord}
            onClick={onRecord}
          >
            <Video size={16} aria-hidden="true" />
          </IconButton>
          <IconButton
            label="Add a scene"
            shortcut="Shift-N"
            size="sm"
            disabled={!editor.editable}
            onClick={() => onRenaming(editor.addScene())}
          >
            <Plus size={16} aria-hidden="true" />
          </IconButton>
          {onClose && (
            <IconButton label="Close" shortcut="Escape" size="sm" onClick={onClose}>
              <X size={16} aria-hidden="true" />
            </IconButton>
          )}
        </span>
      </header>
      <div
        ref={list}
        role={clip.scenes.length ? 'listbox' : undefined}
        aria-label={clip.scenes.length ? 'Scenes' : undefined}
        className="mc-scene-list"
        data-moving={moving ? '' : undefined}
      >
        {clip.scenes.map(({ id, name, seconds, hidden }, index) => {
          const change = moving && moving.id !== id;
          const row = (
            <div
              role="option"
              aria-selected={id === scene}
              tabIndex={id === scene || (scene === null && index === 0) ? 0 : -1}
              className="mc-scene"
              data-hidden={hidden || undefined}
              data-moved={moving?.id === id || undefined}
              data-before={(change && moving.to === index) || undefined}
              data-after={
                (change && index === clip.scenes.length - 1 && moving.to > index) || undefined
              }
              data-claude={claude?.scene === id || marked?.scene === id || undefined}
              onPointerDown={(e) => {
                if (e.target instanceof HTMLInputElement) return;
                const what = {
                  move: (_dx: number, _dy: number, { clientY }: PointerEvent) =>
                    editor.editable &&
                    e.pointerType === 'mouse' &&
                    setMoving({ id, to: placeAt(clientY) }),
                  drop: () =>
                    setMoving((was) => {
                      if (was)
                        queueMicrotask(() =>
                          editor.moveScene(id, was.to > index ? was.to - 1 : was.to),
                        );
                      return null;
                    }),
                  cancel: () => setMoving(null),
                };
                drag(e, what, e.pointerType === 'mouse' ? list.current : null);
                e.currentTarget.focus({ preventScroll: true });
                editor.pickScene(id);
              }}
              onDoubleClick={() => editor.editable && onRenaming(id)}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget || !editor.editable) return;
                if ((e.key !== 'Delete' && e.key !== 'Backspace') || e.ctrlKey || e.metaKey) return;
                // With something in it picked, that is what goes, as everywhere.
                const { elements, cue, sound } = editor.getState();
                if (elements.length || cue !== null || sound !== null) return;
                e.preventDefault();
                if (!e.repeat) editor.removeScene(id);
              }}
            >
              <span className="mc-scene-number" aria-hidden="true">
                {index + 1}
              </span>
              <Card
                url={cards[id] && cardUrl(editor.path, id, cards[id])}
                shape={clip.width / clip.height}
              />
              {renaming === id ? (
                <WordsField
                  label="Scene name"
                  start
                  value={name}
                  needed
                  onChange={(to) => editor.setScene(id, { name: to.trim() })}
                  onClose={() => onRenaming(null)}
                />
              ) : (
                <span className="mc-scene-name">{name}</span>
              )}
              <span className="mc-scene-length">
                {hidden && <EyeOff size={12} role="img" aria-label="Left out" />}
                {inSeconds(seconds)}
              </span>
            </div>
          );
          return (
            <ContextMenu
              key={id}
              label={name}
              groups={groups}
              disabled={renaming === id}
              onOpen={() => {
                editor.pickScene(id);
              }}
            >
              {row}
            </ContextMenu>
          );
        })}
        {!clip.scenes.length && <p className="mc-hint">Scenes show here in the order they play.</p>}
      </div>
    </div>
  );
}
