import { useCallback, useEffect, useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import { Button, EmbeddedVideo, IconButton, Select, type EmbedVideo } from '@canvas/design';
import { useEditor } from './hooks';
import { X } from './icons';
import * as studio from './studio';
import { clock } from './timing';

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The one publishing of this page, which goes on while the dialog is closed. */
export function usePublishing(path: string) {
  const [now, setNow] = useState<{ id: number; at: studio.Publishing } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  /** Whether it was stopped before the engine had said what to stop it by. */
  const stopped = useRef(false);
  const id = now?.id;
  const made = now?.at.made;
  const busy = now !== null && !made && !now.at.problem;
  useEffect(() => {
    if (!busy || id === undefined) return;
    let over = false;
    const ask = () =>
      studio.publishing(id).then(
        (at) => !over && setNow({ id, at }),
        (error: Error) => {
          if (over) return;
          setProblem(error.message);
          setNow(null);
        },
      );
    const timer = setInterval(() => void ask(), 400);
    return () => {
      over = true;
      clearInterval(timer);
    };
  }, [busy, id]);
  const start = useCallback(async () => {
    setProblem(null);
    setNow(null);
    setStarting(true);
    stopped.current = false;
    try {
      const { id } = await studio.startPublishing(path);
      if (stopped.current) await studio.stopPublishing(id);
      else setNow({ id, at: { done: 0, total: 0 } });
    } catch (error) {
      setProblem(reason(error));
    }
    setStarting(false);
  }, [path]);
  const stop = () => {
    stopped.current = true;
    if (now && busy) void studio.stopPublishing(now.id).catch(() => {});
    setNow(null);
  };
  const { done, total } = now?.at ?? { done: 0, total: 0 };
  return {
    busy: busy || starting,
    made,
    problem: problem ?? now?.at.problem ?? null,
    /** How much of it is done, in hundredths. */
    part: total ? Math.min(100, Math.floor((done / total) * 100)) : 0,
    drawing: total > 0,
    start,
    stop,
  };
}

const day = (published: string) =>
  new Date(published).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

/** What the clip has published, read again when the clip or its versions may have changed. */
function useVersions(path: string, open: boolean, again: unknown) {
  const [found, setFound] = useState<studio.Published | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    let over = false;
    // A person who is typing changes the clip with every letter.
    const timer = setTimeout(() => {
      studio.published(path).then(
        (found) => {
          if (over) return;
          setFound(found);
          setProblem(null);
        },
        (error: Error) => !over && setProblem(error.message),
      );
    }, 150);
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [path, open, again]);
  return { found, problem };
}

/** A version as the other canvases show it, with the same player. */
function Shown({ path, version }: { path: string; version: number }) {
  const [shown, setShown] = useState<{ title: string; video: EmbedVideo } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let over = false;
    studio.embedded(path, `v${version}`).then(
      ({ title, video, problem }) => {
        if (over) return;
        setShown(video ? { title, video } : null);
        setProblem(problem ?? null);
      },
      (error: Error) => !over && setProblem(error.message),
    );
    return () => {
      over = true;
    };
  }, [path, version]);
  if (problem) return <p className="mc-hint">{problem}</p>;
  if (!shown) return <div className="mc-publish-wait" aria-busy="true" />;
  return <EmbeddedVideo title={shown.title} video={shown.video} transcript />;
}

export function PublishDialog({
  open,
  onOpenChange,
  job,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  job: ReturnType<typeof usePublishing>;
}) {
  const [editor, state] = useEditor();
  const { path } = editor;
  const { clip, claude } = state;
  const content = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const { found, problem } = useVersions(
    path,
    open,
    // Claude can publish too, and says so when it has.
    [clip, claude?.status, job.made?.version].map((part) => JSON.stringify(part)).join(),
  );
  const { busy, made } = job;
  // A button that had the keys goes away or has nothing to do any more, and they stay in the dialog.
  useEffect(() => {
    if (!open) return;
    const { activeElement: has } = document;
    if (!has || has === document.body || has.matches(':disabled')) content.current?.focus();
  }, [open, busy, found]);
  const newest = found?.versions[0];
  const shown = found?.versions.find(({ version }) => version === picked) ?? newest;
  const next = (newest?.version ?? 0) + 1;
  const begin = () => {
    setPicked(null);
    void job.start();
  };
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dc-dialog-overlay" />
        <Dialog.Content
          ref={content}
          className="dc-dialog mc-publish"
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            content.current?.focus();
          }}
        >
          <header className="dc-dialog-header">
            <Dialog.Title className="dc-dialog-title">Publish the clip</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton label="Close" size="sm">
                <X size={16} aria-hidden="true" />
              </IconButton>
            </Dialog.Close>
          </header>
          <div className="mc-export-body">
            <p className="mc-hint">
              Docs, decks and designs in this project can show a published version. It stays as it
              is while you work on, until somebody there takes the newer one.
            </p>
            {shown && (
              <>
                <Shown path={path} version={shown.version} />
                <div className="mc-publish-about">
                  {found!.versions.length > 1 ? (
                    <Select
                      label="Version"
                      value={String(shown.version)}
                      options={found!.versions.map(({ version, published }) => [
                        String(version),
                        `Version ${version}, ${day(published)}`,
                      ])}
                      onChange={(version) => setPicked(Number(version))}
                    />
                  ) : (
                    <strong>
                      Version {shown.version}, {day(shown.published)}
                    </strong>
                  )}
                  <span className="mc-hint">
                    {clock(shown.seconds, 0)}, {shown.width} × {shown.height}
                  </span>
                </div>
                <p className="mc-hint">
                  It is in your project at{' '}
                  <code>
                    {path}/published/v{shown.version}
                  </code>
                  .
                </p>
              </>
            )}
            {!busy &&
              made?.notes.map((note) => (
                <p key={note} className="mc-hint">
                  {note}
                </p>
              ))}
            {(job.problem ?? problem) && (
              <p className="mc-export-problem" role="alert">
                {job.problem ?? problem}
              </p>
            )}
            {busy && (
              <div
                className="mc-progress"
                role="progressbar"
                aria-label="Publishing"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={job.part}
              >
                <span style={{ width: `${job.part}%` }} />
              </div>
            )}
            <div className="mc-export-actions">
              <span className="mc-hint" role="status">
                {busy
                  ? 'Drawing the video. You can close this and go on working.'
                  : !newest
                    ? found && 'Nothing is published yet.'
                    : found!.changed === false
                      ? found!.fuller
                        ? `The clip has not changed, but version ${newest.version} lacks a format or the sound, which can be made now.`
                        : `The clip has not changed since version ${newest.version}.`
                      : found!.changed && `The clip has changed since version ${newest.version}.`}
              </span>
              {busy ? (
                <Button onClick={job.stop}>Stop</Button>
              ) : (
                <Button
                  variant="primary"
                  onClick={begin}
                  disabled={
                    !clip.scenes.length || !found || (found.changed === false && !found.fuller)
                  }
                >
                  Publish version {next}
                </Button>
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
