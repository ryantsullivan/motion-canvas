// The finished clips that a new one can start from, on the page of all clips.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Dialog } from 'radix-ui';
import { Button, ContextMenu, IconButton, offer } from '@canvas/design';
import { useMedia } from './hooks';
import { Copy, Film, Plus, X } from './icons';
import { askPicture } from './pictures';
import * as studio from './studio';
import { clock } from './timing';

/** How long each scene shows while the pointer is on a template, in milliseconds. */
const EACH = 900;

/** The picture of a scene of a template, once it has come. */
function usePicture(url: string | null) {
  const [came, setCame] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    let given = true;
    const stop = askPicture(url, () => given && setCame(url));
    return () => {
      // One that is on its way already still comes, and must not take the place of a later one.
      given = false;
      stop();
    };
  }, [url]);
  return came;
}

function Picture({ template, scene }: { template: string; scene: string }) {
  const shown = usePicture(studio.templateCardUrl(template, scene));
  return (
    <span className="mc-tile-picture">
      <Film size={20} aria-hidden="true" />
      {shown && <img src={shown} alt="" draggable={false} />}
    </span>
  );
}

const length = (template: studio.Template) =>
  `${template.scenes.length} scenes, ${clock(template.seconds, 0)}`;

/** One template. It goes through its scenes while the pointer is on it. */
function Tile({
  template,
  onPick,
}: {
  template: studio.Template;
  onPick: (tile: Element | null) => void;
}) {
  const tile = useRef<HTMLButtonElement>(null);
  const pick = () => onPick(tile.current);
  const cover = template.scenes.findIndex((scene) => scene.id === template.cover);
  const [over, setOver] = useState(false);
  const [at, setAt] = useState(cover);
  const still = useMedia('(prefers-reduced-motion: reduce)');
  const plays = over && !still;
  useEffect(() => {
    if (!plays) return setAt(cover);
    setAt(0);
    const timer = setInterval(() => setAt((n) => (n + 1) % template.scenes.length), EACH);
    return () => clearInterval(timer);
  }, [plays, cover, template.scenes.length]);
  const url = studio.templateCardUrl(template.id, template.scenes[at]?.id ?? template.cover);
  const came = usePicture(url);
  return (
    <ContextMenu
      label={template.name}
      groups={[
        [
          offer('use', 'Start from this template', pick, {
            icon: <Plus size={16} aria-hidden="true" />,
          }),
          offer(
            'ask',
            'Copy a request for the AI',
            () =>
              void navigator.clipboard
                .writeText(`Make a clip from the “${template.name}” template, about `)
                .catch(() => {}),
            { icon: <Copy size={16} aria-hidden="true" /> },
          ),
        ],
      ]}
    >
      <button
        ref={tile}
        type="button"
        className="mc-tile mc-template"
        aria-describedby={`mc-template-${template.id}`}
        onClick={pick}
        onPointerEnter={(e) => e.pointerType === 'mouse' && setOver(true)}
        onPointerLeave={() => setOver(false)}
      >
        <span className="mc-tile-picture">
          <Film size={20} aria-hidden="true" />
          {/* The last one stays until the next has come. */}
          {came && <img src={came} alt="" draggable={false} />}
        </span>
        <strong>{template.name}</strong>
        <span id={`mc-template-${template.id}`}>{length(template)}</span>
      </button>
    </ContextMenu>
  );
}

/** Every template, and what one holds before a clip is made from it. */
export function Templates({
  over,
  title,
  shape,
  onMade,
}: {
  /** An empty clip that the template fills. */
  over?: { path: string; title: string };
  /** What the person has typed and chosen for the new clip. */
  title: string;
  shape: string;
  onMade: (path: string) => void;
}) {
  const [templates, setTemplates] = useState<studio.Template[]>([]);
  const [picked, setPicked] = useState<studio.Template | null>(null);
  /** The tile that was pressed, where the keys go on from once the dialog closes. */
  const from = useRef<Element | null>(null);
  useEffect(() => {
    let over = false;
    // Without them, the page still has everything else.
    studio.templates().then(
      ({ templates }) => !over && setTemplates(templates),
      () => {},
    );
    return () => void (over = true);
  }, []);
  if (!templates.length) return null;
  return (
    <section className="mc-templates" aria-labelledby="mc-templates">
      <h2 id="mc-templates">Start from a template</h2>
      <ul className="mc-templates-all">
        {templates.map((template) => (
          <li key={template.id}>
            <Tile
              template={template}
              onPick={(tile) => {
                from.current = tile;
                setPicked(template);
              }}
            />
          </li>
        ))}
      </ul>
      <Dialog.Root
        open={picked !== null}
        onOpenChange={(open) => {
          if (open) return;
          setPicked(null);
          setTimeout(() => from.current instanceof HTMLElement && from.current.focus());
        }}
      >
        {picked && (
          <Begin template={picked} over={over} typed={title} shape={shape} onMade={onMade} />
        )}
      </Dialog.Root>
    </section>
  );
}

function Begin({
  template,
  over,
  typed,
  shape,
  onMade,
}: {
  over?: { path: string; title: string };
  typed: string;
  shape: string;
  template: studio.Template;
  onMade: (path: string) => void;
}) {
  const [title, setTitle] = useState(over?.title || typed || template.name);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const make = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!title.trim()) return field.current?.focus();
    setBusy(true);
    setProblem(null);
    try {
      onMade(
        (await studio.newClip(title.trim(), { template: template.id, over: over?.path })).path,
      );
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  };
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="dc-dialog-overlay" />
      <Dialog.Content
        className="dc-dialog mc-begin"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          field.current?.select();
        }}
      >
        <header className="dc-dialog-header">
          <Dialog.Title className="dc-dialog-title">{template.name}</Dialog.Title>
          <Dialog.Close asChild>
            <IconButton label="Close" size="sm">
              <X size={16} aria-hidden="true" />
            </IconButton>
          </Dialog.Close>
        </header>
        {/* It scrolls in a low window, with the keys too. */}
        <div className="mc-begin-body" role="group" aria-label="What it holds" tabIndex={0}>
          <Dialog.Description>{template.about}</Dialog.Description>
          <ol aria-label={`Scenes, ${length(template)}`}>
            {template.scenes.map((scene) => (
              <li key={scene.id} className="mc-tile">
                <Picture template={template.id} scene={scene.id} />
                <strong>{scene.name}</strong>
                <span>{scene.words}</span>
              </li>
            ))}
          </ol>
        </div>
        <footer className="mc-begin-end">
          <form onSubmit={(e) => void make(e)}>
            <label htmlFor="mc-begin-title">Title</label>
            <input
              id="mc-begin-title"
              ref={field}
              className="dc-field"
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <Button type="submit" variant="primary" disabled={busy}>
              Use this template
            </Button>
          </form>
          {problem && <p role="alert">{problem}</p>}
          <p className="mc-hint">
            You get a copy to change. Its names and figures are made up, and it takes the colors of
            your brand.
            {shape !== '16:9' &&
              ` Templates are wide, 16:9. Choose ${shape} under Clip on the right afterwards, and the AI fits the scenes to it.`}
          </p>
        </footer>
      </Dialog.Content>
    </Dialog.Portal>
  );
}
