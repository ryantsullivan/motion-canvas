import { useEffect, useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import { Button, IconButton } from '@canvas/design';
import { ChevronRight, Presentation, X } from './icons';
import { beginDialog } from './dialogs';
import * as studio from './studio';

const slides = (count: number) => (count === 1 ? '1 slide' : `${count} slides`);

/** Make a clip of a deck. It is only offered in a project that has one. */
export function ImportDeck({
  open,
  over,
}: {
  open: (path: string) => string;
  /** An empty clip to fill, by its path. */
  over?: string;
}) {
  const [decks, setDecks] = useState<studio.Deck[]>([]);
  const [shown, setShown] = useState(false);
  const showing = useRef(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [made, setMade] = useState<studio.Imported | null>(null);
  useEffect(() => {
    let over = false;
    // Without an answer the button only stays away. The list of clips says when the canvas has stopped.
    studio.decks().then(
      ({ decks }) => !over && setDecks(decks),
      () => {},
    );
    return () => {
      over = true;
    };
  }, [shown]);
  const start = async (deck: studio.Deck) => {
    setBusy(deck.path);
    setProblem(null);
    try {
      const made = await studio.importDeck(deck.path, over);
      // Someone who has closed this does something else by now, and finds the clip when they come back.
      if (!made.notes.length && showing.current) location.href = open(made.path);
      else setMade(made);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
    setBusy(null);
  };
  if (!decks.length) return null;
  return (
    <Dialog.Root
      open={shown}
      onOpenChange={(now) => {
        showing.current = now;
        setShown(now);
        // What came while it was closed has not been read yet.
        if (now) return;
        setMade(null);
        setProblem(null);
      }}
    >
      <Dialog.Trigger asChild>
        <Button>
          <Presentation size={16} aria-hidden="true" />
          Import a deck
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dc-dialog-overlay" />
        <Dialog.Content
          className="dc-dialog mc-export"
          onOpenAutoFocus={beginDialog}
          aria-describedby={undefined}
        >
          <header className="dc-dialog-header">
            <Dialog.Title className="dc-dialog-title">Import a deck</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton label="Close" size="sm">
                <X size={16} aria-hidden="true" />
              </IconButton>
            </Dialog.Close>
          </header>
          {made ? (
            <div className="mc-export-body" role="status">
              <p>
                <strong>The clip is ready.</strong>
              </p>
              {made.notes.map((note) => (
                <p key={note} className="mc-hint">
                  {note}
                </p>
              ))}
              <div className="mc-export-actions">
                <a className="dc-button dc-button-primary dc-button-md" href={open(made.path)}>
                  Open the clip
                </a>
              </div>
            </div>
          ) : (
            <div className="mc-export-body">
              <p className="mc-hint">
                {over ? 'Your clip' : 'A new clip'} gets a scene for each slide, with the speaker
                notes as its narration. The deck stays as it is.
              </p>
              <ul className="mc-decks">
                {decks.map((deck) => (
                  <li key={deck.path}>
                    <button
                      type="button"
                      disabled={busy !== null}
                      aria-busy={busy === deck.path || undefined}
                      onClick={() => void start(deck)}
                    >
                      <span>
                        <strong>{deck.title}</strong>
                        <span className="mc-hint">
                          {busy === deck.path
                            ? 'Drawing the slides'
                            : `${slides(deck.slides)}, ${deck.path}`}
                        </span>
                      </span>
                      <ChevronRight size={16} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
              {problem && (
                <p className="mc-export-problem" role="alert">
                  {problem}
                </p>
              )}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
