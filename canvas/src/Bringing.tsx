import { useEffect, useState } from 'react';
import { bring } from './filming';
import { useEditor } from './hooks';
import { ImagePlus } from './icons';

const hasFiles = (data: DataTransfer | null) => !!data?.types.includes('Files');

/** What a drop at a place of the page does: into the scene when it is on the preview, or a new one. */
const whereOf = (target: EventTarget | null) =>
  target instanceof Element && target.closest('.mc-frame') ? 'here' : 'new';

/** Takes files that are dropped or pasted anywhere on the page, and says where they would go. */
export function Bringing() {
  const [editor, state] = useEditor();
  const [over, setOver] = useState<'here' | 'new' | 'sound' | null>(null);
  useEffect(() => {
    let leaving: ReturnType<typeof setTimeout> | undefined;
    const drag = (e: DragEvent) => {
      if (!hasFiles(e.dataTransfer)) return;
      // Without this the browser would open the file in place of the canvas.
      e.preventDefault();
      clearTimeout(leaving);
      const all = [...e.dataTransfer!.items];
      const sound = all.length > 0 && all.every(({ type }) => type.startsWith('audio/'));
      setOver(!editor.editable ? null : sound ? 'sound' : whereOf(e.target));
    };
    // It comes for every part of the page that the pointer leaves, and the next one says otherwise.
    const leave = () => {
      clearTimeout(leaving);
      leaving = setTimeout(() => setOver(null), 80);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      clearTimeout(leaving);
      setOver(null);
      const where = whereOf(e.target);
      const frame = document.getElementById('mc-frame')?.getBoundingClientRect();
      const at = frame && {
        x: (e.clientX - frame.x) / frame.width,
        y: (e.clientY - frame.y) / frame.height,
      };
      const on = at && at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1;
      void bring(editor, [...e.dataTransfer!.files], where, on ? at : undefined);
    };
    const paste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])];
      if (!files.length || document.querySelector('[role="dialog"]')) return;
      // Some programs put a picture of the words beside them.
      const field = e.target instanceof Element && e.target.closest('input, textarea');
      if (field && e.clipboardData?.types.includes('text/plain')) return;
      e.preventDefault();
      void bring(editor, files, 'here');
    };
    addEventListener('dragover', drag);
    addEventListener('dragleave', leave);
    addEventListener('drop', drop);
    addEventListener('paste', paste);
    return () => {
      clearTimeout(leaving);
      removeEventListener('dragover', drag);
      removeEventListener('dragleave', leave);
      removeEventListener('drop', drop);
      removeEventListener('paste', paste);
    };
  }, [editor]);
  if (!over) return null;
  return (
    <div className="mc-drop" data-over={over}>
      <p>
        <ImagePlus size={16} aria-hidden="true" />
        {over === 'sound'
          ? 'Drop to play it under the clip'
          : over === 'here' && state.scene !== null
            ? 'Drop to put it in this scene'
            : 'Drop to make a scene of it'}
      </p>
    </div>
  );
}

/** What the preview still waits for: a video whose copy is being made, or one that cannot be shown. */
export function Waiting() {
  const [, state] = useEditor();
  const { clip, scene, copies, bringing } = state;
  const tracks = Object.values((scene !== null && clip.timelines[scene]?.tracks) || {});
  const [copy] = tracks.flatMap(
    (track) => track.film?.flatMap(({ src }) => copies[src] ?? []) ?? [],
  );
  const text = bringing
    ? `Copying ${bringing} into the clip`
    : !copy
      ? null
      : 'problem' in copy
        ? copy.problem
        : `Getting the video ready, ${Math.floor(copy.done * 100)}%`;
  if (text === null) return null;
  return (
    <p className="mc-film-waits" role="status">
      {text}
    </p>
  );
}
