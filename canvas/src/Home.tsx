import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Select, TooltipProvider, useAllFiles } from '@canvas/design';
import { began } from './began';
import { SHAPES } from './clip';
import { Plus } from './icons';
import { ImportDeck } from './ImportDeck';
import * as studio from './studio';
import { Templates } from './Templates';
import { clock } from './timing';
import { AskToRepair } from './Unkept';

/** How often the list is read again, since Claude may be making clips. */
const AGAIN = 4000;

const open = (path: string) => `?doc=${encodeURIComponent(`motion:${path}`)}`;

/** This page itself, which is where "All files" leads with an engine that has no page of them. */
const OWN = './';

/** What the engine says of a damaged file, for which there is a button here. */
const ASK = 'Ask the AI to repair it.';

/** The empty clip that the person came from, which a template or a deck then fills. */
function comesFrom() {
  const asked = new URLSearchParams(location.search);
  const path = asked.get('over');
  return path ? { path, title: asked.get('title') ?? '' } : undefined;
}

/** The ways to a new clip. The clips that are there already are on the shared page of all files. */
export function Home({
  missing,
  broken,
  path,
}: {
  missing?: boolean;
  broken?: string | null;
  /** Of the clip that is missing or broken. */
  path?: string;
}) {
  const allFiles = useAllFiles(OWN);
  const [over] = useState(comesFrom);
  const [title, setTitle] = useState('');
  const [shape, setShape] = useState('16:9');
  useEffect(() => {
    document.title = over ? `${over.title}, a template` : 'New clip';
  }, [over]);
  // Without the marks that Claude's text has around names of files.
  const wrong = missing
    ? 'This clip is not here. It may have been renamed, moved or deleted.'
    : broken && `This clip cannot be opened. ${broken.replaceAll('`', '').replace(` ${ASK}`, '')}`;
  return (
    <TooltipProvider>
      <main className="mc-home">
        {wrong && (
          <div className="mc-home-note" role="status">
            <span>{wrong}</span>
            {path && broken?.includes(ASK) && <AskToRepair path={path} />}
          </div>
        )}
        <header>
          <h1>{over ? over.title : 'New clip'}</h1>
          {over && (
            <a className="mc-home-all" href={open(over.path)}>
              Back to the clip
            </a>
          )}
          {!over && allFiles !== OWN && (
            <a className="mc-home-all" href={allFiles}>
              All files
            </a>
          )}
        </header>
        <div className="mc-home-new">
          {!over && <NewClip title={title} setTitle={setTitle} shape={shape} setShape={setShape} />}
          <ImportDeck open={open} over={over?.path} />
        </div>
        <Templates
          over={over}
          title={title.trim()}
          shape={shape}
          onMade={(path) => {
            began.keep(path);
            location.href = open(path);
          }}
        />
        {!over && allFiles === OWN && <Clips />}
      </main>
    </TooltipProvider>
  );
}

function NewClip({
  title,
  setTitle,
  shape,
  setShape,
}: {
  title: string;
  setTitle: (title: string) => void;
  shape: string;
  setShape: (shape: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const make = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setProblem('Give the clip a title first.');
      return field.current?.focus();
    }
    setBusy(true);
    setProblem(null);
    try {
      const { path } = await studio.newClip(title.trim(), { shape });
      location.href = open(path);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => void make(e)}>
      <input
        ref={field}
        className="dc-field"
        aria-label="Title of the new clip"
        placeholder="What is it called?"
        maxLength={200}
        autoFocus
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
          setProblem(null);
        }}
      />
      <Select
        label="Shape"
        value={shape}
        options={SHAPES.map(([id, , , about]) => [id, `${about}, ${id}`])}
        onChange={setShape}
      />
      <Button type="submit" variant="primary" disabled={busy}>
        <Plus size={16} aria-hidden="true" />
        New clip
      </Button>
      {problem && <p role="alert">{problem}</p>}
    </form>
  );
}

/** The clips of the project, for as long as the engine has no page of all files. */
function Clips() {
  const [clips, setClips] = useState<studio.Listed[]>([]);
  useEffect(() => {
    let over = false;
    const read = () =>
      document.hidden ||
      void studio.clips().then(
        ({ clips }) => !over && setClips(clips),
        () => {},
      );
    // The page of all files is mostly found before the first one.
    const first = setTimeout(read, 600);
    const timer = setInterval(read, AGAIN);
    return () => {
      over = true;
      clearTimeout(first);
      clearInterval(timer);
    };
  }, []);
  const whole = clips.filter((clip) => !clip.problem);
  if (!whole.length) return null;
  return (
    <section aria-labelledby="mc-clips">
      <h2 id="mc-clips">Your clips</h2>
      <ul>
        {whole.map(({ path, title, seconds = 0 }) => (
          <li key={path}>
            <a href={open(path)}>{title}</a>, {clock(seconds, 0)}
          </li>
        ))}
      </ul>
    </section>
  );
}
