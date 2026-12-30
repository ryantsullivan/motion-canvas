// The review on the right side: the comment that is being written, what Claude suggests, and every
// thread in the order of the clip.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ASK_CLAUDE,
  Button,
  ChangePreview,
  CommentHeader,
  CommentItem,
  CommentList,
  CommentText,
  Composer,
  ContextMenu,
  IconButton,
  Menu,
  MenuItem,
  QuestionStatus,
  SentToClaude,
  ThreadCard,
  ThreadQuote,
  asksAi,
} from '@canvas/design';
import { NumberField } from '../Fields';
import { useEditor, useReview } from '../hooks';
import {
  Check,
  FileInput,
  MessageSquare,
  MoreHorizontal,
  PencilLine,
  RotateCcw,
  Trash2,
  X,
} from '../icons';
import { stretchInSeconds } from '../timing';
import { suggestionMenu, threadMenu } from './menus';
import type { About, Draft } from './review';
import { Rewritten } from './Rewritten';
import { isLong, type Suggestion } from './suggestions';
import * as studio from '../studio';
import { ago, goesToClaude, rangeOf, type Comment, type Thread } from './threads';

/** A field for words that keeps what is typed and not sent, with whether it goes to Claude. */
function Write({
  words,
  always,
  children,
}: {
  words: string;
  /** What is said here goes to Claude whatever it says. */
  always?: boolean;
  children: ReactNode;
}) {
  const [review, { toClaude }] = useReview();
  return (
    <div
      className="mc-write"
      onInput={(e) => {
        const { target } = e;
        if (target instanceof HTMLTextAreaElement) review.typed.set(words, target.value);
      }}
    >
      {children}
      {always ? (
        <span className="mc-to-claude">Goes to the AI</span>
      ) : (
        // A press on it leaves the keys in the field.
        <label className="mc-to-claude" onMouseDown={(e) => e.preventDefault()}>
          <input
            type="checkbox"
            checked={toClaude}
            onChange={(e) => review.setToClaude(e.target.checked)}
          />
          Send to the AI
        </label>
      )}
    </div>
  );
}

/** As near as anyone says a time. */
const tenth = (seconds: number) => Math.round(seconds * 10) / 10;

const ABOUT: Record<About, string> = {
  moment: 'This stretch',
  scene: 'The whole scene',
  clip: 'The whole clip',
};

/** The comment that is being written, with what it is about. */
function NewComment({ draft }: { draft: Draft }) {
  const [, { clip }] = useEditor();
  const [review, { toClaude }] = useReview();
  // What was typed before, as the field opens.
  const [kept] = useState(() => review.typed.get('draft'));
  const scene = clip.scenes.find((s) => s.id === draft.scene);
  const length = scene?.seconds ?? 0;
  const place = review.placeOf(
    draft.about === 'clip' ? {} : { scene: draft.scene ?? undefined, elements: draft.elements },
  );
  // A small window scrolls as a page, and the field can be below what shows.
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => void card.current?.scrollIntoView({ block: 'nearest' }), []);
  return (
    <div ref={card}>
      <ThreadCard active claude={toClaude} aria-label={`New comment on ${place.name}`}>
        <header className="mc-thread-head">
          <span className="mc-thread-name">{place.name}</span>
        </header>
        {scene && (
          <div className="dc-mode-switch mc-about" role="group" aria-label="What it is about">
            {(['moment', 'scene', 'clip'] as const).map((about) => (
              <button
                key={about}
                type="button"
                className="dc-mode-item"
                data-state={draft.about === about ? 'on' : 'off'}
                aria-pressed={draft.about === about}
                onClick={() => review.aim({ about })}
              >
                {ABOUT[about]
                  .replace(/^(This|The whole) /, '')
                  .replace(/^./, (c) => c.toUpperCase())}
              </button>
            ))}
          </div>
        )}
        {scene && draft.about === 'moment' && (
          <div className="mc-from-to">
            <span aria-hidden="true">From</span>
            <NumberField
              label="From"
              value={tenth(draft.from)}
              unit="s"
              step={0.1}
              min={0}
              max={length}
              onChange={(from) => review.aim({ from, to: Math.max(from, draft.to) })}
            />
            <span aria-hidden="true">to</span>
            <NumberField
              label="To"
              value={tenth(draft.to)}
              unit="s"
              step={0.1}
              min={0}
              max={length}
              onChange={(to) => review.aim({ to, from: Math.min(to, draft.from) })}
            />
          </div>
        )}
        <Write words="draft">
          <Composer
            autoFocus
            label="Comment"
            placeholder={toClaude ? ASK_CLAUDE.placeholder : 'Leave a note for people'}
            submitLabel={toClaude ? ASK_CLAUDE.submit : 'Comment'}
            mentionsClaude={asksAi}
            initial={kept}
            toClaude={toClaude}
            onSubmit={(body) => void review.post(body)}
            onCancel={review.drop}
          />
        </Write>
      </ThreadCard>
    </div>
  );
}

/** A comment's words: paragraphs, with `code` and **strong** words as Claude writes them. */
function Body({ text }: { text: string }) {
  return text.split(/\n{2,}/).map((paragraph, i) => (
    <p key={i}>
      {paragraph.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).map((part, j) => {
        if (j % 2 === 0) return part;
        return part.startsWith('`') ? (
          <code key={j}>{part.slice(1, -1)}</code>
        ) : (
          <strong key={j}>{part.slice(2, -2)}</strong>
        );
      })}
    </p>
  ));
}

/** The time now, read again now and then, so that "just now" does not stay. */
function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return Math.max(now, Date.now());
}

/** What a thread is on, with its stretch of time. */
function Where({ thread }: { thread: Thread }) {
  const [editor] = useEditor();
  const [review] = useReview();
  const range = rangeOf(editor.live, thread.anchor);
  return (
    <span className="mc-thread-name">
      {range && <b>{stretchInSeconds(range)}</b>}
      {review.placeOf(thread.anchor).name}
    </span>
  );
}

/** Where a question to Claude stands, until something is said after it. */
function Standing({ thread, comment }: { thread: Thread; comment: Comment }) {
  const [editor, { claude }] = useEditor();
  const last = thread.status === 'open' && thread.comments.at(-1)?.id === comment.id;
  const [state, setState] = useState<'waiting' | 'seen' | 'away' | null>(null);
  useEffect(() => {
    if (!last) return;
    let timer: ReturnType<typeof setTimeout>;
    let on = true;
    const look = async () => {
      const found = document.hidden ? null : await studio.questions(editor.path).catch(() => null);
      if (!on) return;
      if (found) setState(found.questions[thread.id] ?? null);
      timer = setTimeout(look, 2000);
    };
    void look();
    return () => {
      on = false;
      clearTimeout(timer);
    };
  }, [editor, last, thread.id]);
  if (!last) return null;
  if (state === null) return <SentToClaude>Sent to the AI</SentToClaude>;
  // What Claude does in the clip shows that it is there.
  return <QuestionStatus state={state === 'away' && claude ? 'waiting' : state} />;
}

/** A thread with everything in it, and a field for an answer. */
function OpenThread({ thread }: { thread: Thread }) {
  const [editor] = useEditor();
  const [review, state] = useReview();
  const { id, comments, anchor } = thread;
  const [editing, setEditing] = useState<string | null>(null);
  /** How often the field for an answer was emptied, and for which opening of it. */
  const [cleared, setCleared] = useState({ times: 0, at: 0 });
  const opening = `${state.answering} ${cleared.times}`;
  // What was typed before, as the field opens.
  const [{ kept, of }, setKept] = useState({ kept: review.typed.get(id), of: opening });
  if (of !== opening) setKept({ kept: review.typed.get(id), of: opening });
  const clear = () => setCleared({ times: cleared.times + 1, at: state.answering });
  const now = useNow();
  const off = !editor.connected;
  const always = goesToClaude(thread);
  const resolved = thread.status !== 'open';
  const card = useRef<HTMLElement>(null);
  const place = review.placeOf(anchor);
  // The newest words are in view, also when they come in.
  useEffect(() => void card.current?.scrollIntoView({ block: 'nearest' }), [comments.length]);
  /** What had the keys goes away, so the card takes them. */
  const home = () => card.current?.focus();
  return (
    <ContextMenu label="Comment" groups={threadMenu(editor, thread)}>
      <ThreadCard
        ref={card}
        active
        tabIndex={-1}
        claude={always}
        status={resolved ? 'resolved' : 'open'}
        detached={place.gone}
        aria-label={`Comments on ${place.name}`}
      >
        <header className="mc-thread-head">
          <Where thread={thread} />
          <IconButton
            size="sm"
            label={resolved ? 'Reopen' : 'Resolve'}
            disabled={off}
            onClick={() => review.settle(id, resolved ? 'open' : 'resolved')}
          >
            {resolved ? (
              <RotateCcw size={15} aria-hidden="true" />
            ) : (
              <Check size={15} aria-hidden="true" />
            )}
          </IconButton>
          <Menu
            align="end"
            label="Thread"
            trigger={
              <button type="button" className="dc-icon-button dc-icon-button-sm" aria-label="More">
                <MoreHorizontal size={15} aria-hidden="true" />
              </button>
            }
          >
            <MenuItem
              icon={<Trash2 size={15} aria-hidden="true" />}
              disabled={off}
              onSelect={() => review.doubt(id)}
            >
              Delete the thread
            </MenuItem>
          </Menu>
          <IconButton size="sm" label="Fold the thread" onClick={review.fold}>
            <X size={15} aria-hidden="true" />
          </IconButton>
        </header>
        {state.removing === id && (
          <div className="mc-thread-ask" role="alertdialog" aria-label="Delete the thread">
            <p>Delete this thread and everything said in it?</p>
            <Button
              size="sm"
              variant="ghost"
              autoFocus
              onClick={() => {
                review.doubt(null);
                home();
              }}
            >
              Keep it
            </Button>
            <Button size="sm" variant="danger" onClick={() => review.remove(id)}>
              Delete
            </Button>
          </div>
        )}
        {anchor.quote && <ThreadQuote>{anchor.quote}</ThreadQuote>}
        {place.gone && <p className="mc-hint">What this was on is gone.</p>}
        <CommentList>
          {comments.map((c) => (
            <CommentItem key={c.id} kind={c.author.kind}>
              <CommentHeader
                name={c.author.name}
                kind={c.author.kind}
                dateTime={c.createdAt}
                time={`${ago(c.createdAt, now)}${c.editedAt ? ', edited' : ''}${c.via === 'copy' ? ', in a web page' : ''}`}
                actions={
                  c.author.kind === 'person' &&
                  c.author.name === state.me &&
                  editing !== c.id && (
                    <>
                      <IconButton
                        size="sm"
                        label="Edit the comment"
                        disabled={off}
                        onClick={() => setEditing(c.id)}
                      >
                        <PencilLine size={14} aria-hidden="true" />
                      </IconButton>
                      {comments.length > 1 && (
                        <IconButton
                          size="sm"
                          label="Delete the comment"
                          disabled={off}
                          onClick={() => {
                            home();
                            review.takeBack(id, c.id);
                          }}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </IconButton>
                      )}
                    </>
                  )
                }
              />
              {editing === c.id ? (
                <Composer
                  autoFocus
                  label="Edit the comment"
                  placeholder=""
                  submitLabel="Save"
                  initial={c.body}
                  toClaude
                  onSubmit={(body) => {
                    review.reword(id, c.id, body);
                    home();
                    setEditing(null);
                  }}
                  onCancel={() => {
                    home();
                    setEditing(null);
                  }}
                />
              ) : (
                <CommentText>
                  <Body text={c.body} />
                </CommentText>
              )}
              {(c.toClaude || (c.author.kind !== 'claude' && asksAi(c.body))) && !c.via && (
                <Standing thread={thread} comment={c} />
              )}
            </CommentItem>
          ))}
        </CommentList>
        <Write words={id} always={always}>
          <Composer
            key={opening}
            autoFocus={state.answering > 0 && state.answering !== cleared.at}
            compact
            initial={kept}
            label="Reply"
            placeholder={resolved ? 'Reply to open it again' : 'Reply'}
            submitLabel={always || state.toClaude ? 'Send' : 'Reply'}
            mentionsClaude={asksAi}
            toClaude={always || state.toClaude}
            onSubmit={(body) => {
              void review.reply(id, body);
              if (kept) clear();
            }}
            onCancel={() => {
              review.typed.delete(id);
              if (kept) clear();
              home();
            }}
          />
        </Write>
      </ThreadCard>
    </ContextMenu>
  );
}

/** A thread as one entry of the list. */
function FoldedThread({ thread }: { thread: Thread }) {
  const [editor] = useEditor();
  const [review, { unread }] = useReview();
  const [first] = thread.comments;
  const news = unread.includes(thread.id);
  const now = useNow();
  const replies = thread.comments.length - 1;
  return (
    <ContextMenu label="Comment" groups={threadMenu(editor, thread)}>
      <button
        type="button"
        className="mc-thread-item"
        data-unread={news || undefined}
        onClick={() => review.read(thread.id)}
      >
        <Where thread={thread} />
        <span className="mc-thread-words">{first!.body}</span>
        <span className="mc-thread-by">
          {first!.author.name}, {ago(first!.createdAt, now)}
          {replies > 0 && `, ${replies === 1 ? '1 reply' : `${replies} replies`}`}
          {news && <strong>New answer</strong>}
        </span>
      </button>
    </ContextMenu>
  );
}

/** One change that Claude suggests: why, what it does, and taking it or not. */
function SuggestionEntry({ suggestion }: { suggestion: Suggestion }) {
  const [editor, { clip }] = useEditor();
  const [review, state] = useReview();
  const { id, reason, words, problem, scenes, thread } = suggestion;
  const on = state.seen === id;
  const covers = on && state.version === 'after';
  const off = !editor.connected || state.settling;
  const known = [...clip.scenes, ...editor.live.scenes, ...(suggestion.after?.scenes ?? [])];
  const where = scenes.map((scene) => known.find((s) => s.id === scene)?.name ?? scene).join(', ');
  const about = reason || where || 'the clip';
  const lines = review.says(suggestion, false);
  const entry = useRef<HTMLElement>(null);
  useEffect(() => void (on && entry.current?.scrollIntoView({ block: 'nearest' })), [on]);
  return (
    <ContextMenu label="Suggestion" groups={suggestionMenu(editor, suggestion)}>
      <article
        ref={entry}
        className="mc-suggestion"
        data-on={on || undefined}
        aria-label={`Suggestion from AI: ${about}`}
      >
        <header className="mc-thread-head">
          <span className="mc-thread-name">
            <b className="mc-clay">AI</b> {where || 'The clip'}
          </span>
          {thread && review.thread(thread) && (
            <Button size="sm" variant="ghost" onClick={() => review.read(thread)}>
              Your comment
            </Button>
          )}
        </header>
        {reason && <p className="mc-suggestion-reason">{reason}</p>}
        {words
          .filter((word) => !isLong(word))
          .map((word) => (
            <p key={`${word.scene} ${word.element}`} className="mc-suggestion-words">
              <ChangePreview deleted={word.from} inserted={word.to} />
            </p>
          ))}
        <Rewritten suggestion={suggestion} />
        {lines.length > 0 && (
          <ul className="mc-suggestion-says">
            {lines.slice(0, 4).map((line) => (
              // A number stays with its unit.
              <li key={line}>{line.replace(/(\d) s\b/g, '$1\u00a0s')}</li>
            ))}
            {lines.length > 4 && <li>And {lines.length - 4} more</li>}
          </ul>
        )}
        {problem && <p className="mc-hint">This cannot be accepted. {problem}</p>}
        <footer>
          <Button
            size="sm"
            variant="ghost"
            aria-pressed={covers}
            disabled={!suggestion.after}
            onClick={() => review.look(covers ? null : id)}
          >
            {covers ? 'Hide' : 'Show'}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            aria-label={`Accept: ${about}`}
            disabled={off || !suggestion.after}
            onClick={() => void review.decide(true, id)}
          >
            Accept
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Reject: ${about}`}
            disabled={off}
            onClick={() => void review.decide(false, id)}
          >
            Reject
          </Button>
        </footer>
      </article>
    </ContextMenu>
  );
}

export function ReviewPanel() {
  const [editor] = useEditor();
  const [review, { threads, draft, open, suggestions }] = useReview();
  const [resolved, setResolved] = useState(false);
  // What is written now is open.
  const [begun, setBegun] = useState(draft?.n);
  if (begun !== draft?.n) {
    setBegun(draft?.n);
    if (draft) setResolved(false);
  }
  // One that is opened again, or resolved, is in the other list now, and the person goes along with it.
  const status = threads.find((t) => t.id === open)?.status;
  const [was, setWas] = useState({ open, status });
  if (was.open !== open || was.status !== status) {
    setWas({ open, status });
    if (was.open === open && was.status && status) setResolved(status !== 'open');
  }
  const { live } = editor;
  const place = ({ anchor }: Thread): [number, number] => {
    const at = live.scenes.findIndex((s) => s.id === anchor.scene);
    return [at, rangeOf(live, anchor)?.[0] ?? -1];
  };
  const shown = threads
    .filter((t) => t.id === open || (t.status !== 'open') === resolved)
    .sort((a, b) => {
      const [[a1, a2], [b1, b2]] = [place(a), place(b)];
      return a1 - b1 || a2 - b2;
    });
  return (
    <div className="mc-review">
      <header className="mc-panel-head">
        <h2>Review</h2>
        <span className="mc-review-tools">
          <IconButton
            size="sm"
            label="Comment"
            shortcut="Alt-M"
            disabled={!editor.connected}
            onClick={() => review.write()}
          >
            <MessageSquare size={15} aria-hidden="true" />
          </IconButton>
          <IconButton
            size="sm"
            label="Bring in comments from a web page"
            disabled={!editor.connected}
            onClick={() => document.getElementById('mc-web-page')?.click()}
          >
            <FileInput size={15} aria-hidden="true" />
          </IconButton>
          <IconButton
            size="sm"
            className="mc-review-close"
            label="Close the review"
            onClick={() => review.show(false)}
          >
            <X size={15} aria-hidden="true" />
          </IconButton>
        </span>
      </header>
      {draft && <NewComment key={draft.n} draft={draft} />}
      {suggestions.length > 0 && (
        <section aria-label="Suggestions" className="mc-review-part">
          <h3>Suggestions</h3>
          {suggestions.map((s) => (
            <SuggestionEntry key={s.id} suggestion={s} />
          ))}
        </section>
      )}
      <section aria-label="Comments" className="mc-review-part">
        <div className="mc-panel-head">
          <h3>Comments</h3>
          <div className="dc-mode-switch" role="group" aria-label="Which comments show">
            {[false, true].map((which) => (
              <button
                key={String(which)}
                type="button"
                className="dc-mode-item"
                data-state={resolved === which ? 'on' : 'off'}
                aria-pressed={resolved === which}
                onClick={() => {
                  // One that is open here belongs to the other list.
                  if (open !== null) review.fold();
                  setResolved(which);
                }}
              >
                {which ? 'Resolved' : 'Open'}
              </button>
            ))}
          </div>
        </div>
        {!shown.length && !draft && (
          <p className="mc-hint">
            {resolved
              ? 'Nothing is resolved yet.'
              : 'No open comments. Drag along Comments on the timeline to say something about a stretch of time, or pick an element and press Alt and M.'}
          </p>
        )}
        {shown.map((t) =>
          t.id === open ? (
            <OpenThread key={t.id} thread={t} />
          ) : (
            <FoldedThread key={t.id} thread={t} />
          ),
        )}
      </section>
    </div>
  );
}
