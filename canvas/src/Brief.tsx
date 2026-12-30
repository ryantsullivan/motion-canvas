// What a clip is to be: asked where it is still empty, so that Claude drafts all of it, and shown above the
// storyboard after that.
import { useRef, useState, type FormEvent } from 'react';
import { Button, IconButton, TextArea } from '@canvas/design';
import { NumberField, WordsField } from './Fields';
import { useEditor, useReview } from './hooks';
import { FileInput, X } from './icons';
import * as studio from './studio';

/** Who watches, where it plays and how long it is to be. The clip keeps them. */
export function BriefFields() {
  const [editor, { clip }] = useEditor();
  const { brief } = clip;
  const off = !editor.editable;
  const setBrief = (fields: typeof brief) => editor.setClip({ brief: { ...brief, ...fields } });
  return (
    <>
      <label>
        <span>Who watches</span>
        <WordsField
          label="Who watches"
          value={brief.audience ?? ''}
          placeholder="Anyone"
          disabled={off}
          onChange={(to) => setBrief({ audience: to.trim() || undefined })}
        />
      </label>
      <label>
        <span>Where it plays</span>
        <WordsField
          label="Where it plays"
          value={brief.place ?? ''}
          placeholder="Anywhere"
          disabled={off}
          onChange={(to) => setBrief({ place: to.trim() || undefined })}
        />
      </label>
      <label>
        <span>Length wanted</span>
        <NumberField
          label="Length wanted"
          unit="s"
          step={5}
          min={1}
          max={3600}
          placeholder="Any"
          value={brief.seconds}
          disabled={off}
          onChange={(seconds) => setBrief({ seconds })}
          onClear={() => setBrief({ seconds: undefined })}
        />
      </label>
    </>
  );
}

interface Given {
  name: string;
  /** Where Claude finds it. */
  path: string;
  folder: string;
}

/** What Claude is asked for, from what the person wrote and gave. */
export const askFor = (about: string, files: { path: string }[]) =>
  [
    'Make the first draft of this clip: every scene, drawn and moving.',
    about.trim(),
    files.length > 0 && `Work from ${files.map(({ path }) => `\`${path}\``).join(', ')}.`,
  ]
    .filter(Boolean)
    .join('\n\n');

/** Asks what an empty clip is about, and has Claude draft it. */
export function Brief() {
  const [editor] = useEditor();
  const [review] = useReview();
  const [about, setAbout] = useState(() => review.typed.get('brief') ?? '');
  const [files, setFiles] = useState<Given[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const off = busy || !editor.editable || !editor.connected;
  const says = (error: unknown) =>
    setProblem(error instanceof Error ? error.message : String(error));

  const add = async (chosen: File[]) => {
    setBusy(true);
    setProblem(null);
    let folder = files[0]?.folder;
    try {
      for (const file of chosen) {
        const { path, folder: at } = await studio.giveFile(file, editor.path, folder);
        folder = at;
        setFiles((was) => [...was, { name: file.name, path, folder: at }]);
      }
    } catch (error) {
      says(error);
    }
    setBusy(false);
  };
  const start = async (e?: FormEvent) => {
    e?.preventDefault();
    if (off) return;
    if (!about.trim() && !files.length) {
      setProblem('Say what the clip is about first, or choose a file that does.');
      return field.current?.focus();
    }
    setBusy(true);
    try {
      await review.send(askFor(about, files));
      review.typed.delete('brief');
    } catch (error) {
      says(error);
    }
    setBusy(false);
  };
  return (
    <form
      className="mc-first-draft"
      onSubmit={(e) => void start(e)}
      // Enter in a short field takes what it says, and does not send all of it.
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault();
      }}
    >
      <h2>What is this clip about?</h2>
      <TextArea
        ref={field}
        className="dc-field"
        aria-label="What the clip is about"
        placeholder="What should people know or do after it? Add the facts and figures that it has to have."
        rows={4}
        autoFocus
        value={about}
        onChange={(e) => {
          setAbout(e.target.value);
          setProblem(null);
          review.typed.set('brief', e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
          e.preventDefault();
          void start();
        }}
      />
      <div className="mc-brief">
        <BriefFields />
      </div>
      {files.length > 0 && (
        <ul aria-label="Files to work from">
          {files.map(({ name, path }) => (
            <li key={path}>
              <span>{name}</span>
              <IconButton
                size="sm"
                label={`Leave out ${name}`}
                onClick={() => setFiles((was) => was.filter((file) => file.path !== path))}
              >
                <X size={14} aria-hidden="true" />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      {problem && <p role="alert">{problem}</p>}
      <div className="mc-first-draft-go">
        <Button variant="ghost" disabled={off} onClick={() => chooser.current!.click()}>
          <FileInput size={16} aria-hidden="true" />
          Add files to work from
        </Button>
        <input
          ref={chooser}
          type="file"
          multiple
          hidden
          aria-label="Files to work from"
          onChange={(e) => {
            void add([...(e.target.files ?? [])]);
            // The same one can be chosen again.
            e.target.value = '';
          }}
        />
        <Button type="submit" variant="primary" disabled={off}>
          Draft the clip
        </Button>
      </div>
    </form>
  );
}
