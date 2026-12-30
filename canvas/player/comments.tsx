// What people say about the film in an exported page. It is kept in a copy of the file, and the canvas
// brings it into the clip (`canvas/src/review/fromPage.ts`).
import { useState } from 'react';
import { Button, IconButton } from '@canvas/design';
import { Trash2, X } from '../src/icons';
import { ms } from '../src/json';
import { clock } from '../src/timing';
import { commentId, partOf, type Film, type Playing, type Remark } from './film';

const NAME = 'motion-canvas.name';

/** The name that was given last on this machine. A browser can keep that from a file. */
function knownName(): string {
  try {
    return localStorage.getItem(NAME) ?? '';
  } catch {
    return '';
  }
}
function keepName(name: string) {
  try {
    localStorage.setItem(NAME, name);
  } catch {
    // It is asked again next time.
  }
}

export function Comments({
  film,
  all,
  here,
  at,
  draft,
  onDraft,
  onSeek,
  onChange,
  onSave,
  onClose,
}: {
  film: Film;
  all: Playing[];
  here: Playing;
  /** Seconds from the start of the film. */
  at: number;
  /** What is typed and not added yet. */
  draft: string;
  onDraft: (text: string) => void;
  onSeek: (to: number) => void;
  onChange: (film: Film) => void;
  onSave: (film: Film) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(knownName);
  const remarks = film.comments ?? [];
  /** When a comment's moment shows in the film as it is now. */
  const when = ({ scene, at }: Remark) => {
    const there = all.find((it) => it.scene.id === scene);
    if (!there) return 0;
    const [from, to] = partOf(there.scene);
    return there.start + Math.min(Math.max(at, from), Math.max(from, to - 0.001)) - from;
  };
  const sorted = [...remarks].sort((a, b) => when(a) - when(b));
  /** The film with what is typed as a comment of it. */
  const withDraft = (): Film => {
    const body = draft.trim();
    if (!body) return film;
    keepName(name.trim());
    const remark: Remark = {
      id: commentId(),
      scene: here.scene.id,
      at: ms(at - here.start + partOf(here.scene)[0]),
      name: name.trim(),
      body,
      createdAt: new Date().toISOString(),
    };
    return { ...film, comments: [...remarks, remark] };
  };
  const add = () => {
    onChange(withDraft());
    onDraft('');
  };
  return (
    <aside className="editor" aria-label="Comments">
      <header>
        <h1>Comments</h1>
        <IconButton label="Close" size="sm" onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </IconButton>
      </header>
      <div className="fields">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <label>
            <span>Your name</span>
            <input
              className="dc-field"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            <span>
              Comment at {clock(at)}, {here.scene.name}
            </span>
            <textarea
              rows={3}
              value={draft}
              onChange={(e) => onDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  add();
                }
              }}
            />
          </label>
          <Button size="sm" type="submit" disabled={!draft.trim()}>
            Add comment
          </Button>
        </form>
        {sorted.length > 0 && (
          <ul className="remarks">
            {sorted.map((remark) => (
              <li key={remark.id}>
                <div>
                  <button type="button" className="moment" onClick={() => onSeek(when(remark))}>
                    {clock(when(remark))}
                  </button>
                  <strong>{remark.name || 'Someone'}</strong>
                  <IconButton
                    label="Delete this comment"
                    size="sm"
                    onClick={() =>
                      onChange({ ...film, comments: remarks.filter((it) => it !== remark) })
                    }
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </IconButton>
                </div>
                <p>{remark.body}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
      <footer>
        <p className="hint">
          {remarks.length
            ? 'This file stays as it is. Save a copy with the comments, and send it to whoever made the clip.'
            : 'Go to a moment in the clip and say what you think of it.'}
        </p>
        <div>
          <Button
            size="sm"
            variant="primary"
            disabled={!remarks.length && !draft.trim()}
            onClick={() => {
              const next = withDraft();
              onChange(next);
              onDraft('');
              onSave(next);
            }}
          >
            Save a copy
          </Button>
        </div>
      </footer>
    </aside>
  );
}
