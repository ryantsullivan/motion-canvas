// What can be done with a comment and with a suggestion, for the menus wherever one of them shows.
import { offer, type MenuEntry } from '@canvas/design';
import type { Editor } from '../editor';
import { Check, Eye, MessageSquare, PencilLine, Play, RotateCcw, Trash2, X } from '../icons';
import type { Suggestion } from './suggestions';
import type { Thread } from './threads';

const size = { size: 16, 'aria-hidden': true } as const;

export function threadMenu(editor: Editor, thread: Thread): MenuEntry[][] {
  const { review, connected: enabled } = editor;
  const { id } = thread;
  const open = thread.status === 'open';
  return [
    [
      offer('thread.reply', 'Reply', () => review.answer(id), {
        icon: <MessageSquare {...size} />,
        enabled,
      }),
      offer('thread.go', 'Go to it', () => review.goTo(thread), {
        icon: <Play {...size} />,
        enabled: thread.anchor.scene !== undefined,
      }),
      offer(
        'thread.settle',
        open ? 'Resolve' : 'Reopen',
        () => review.settle(id, open ? 'resolved' : 'open'),
        { icon: open ? <Check {...size} /> : <RotateCcw {...size} />, enabled },
      ),
    ],
    [
      offer('thread.delete', 'Delete the thread', () => review.doubt(id), {
        icon: <Trash2 {...size} />,
        enabled,
      }),
    ],
  ];
}

export function suggestionMenu(editor: Editor, suggestion: Suggestion): MenuEntry[][] {
  const { review, connected } = editor;
  const { id } = suggestion;
  const { seen, version } = review.getState();
  const shows = seen === id && version === 'after';
  const can = connected && !!suggestion.after;
  return [
    [
      offer(
        'suggestion.look',
        shows ? 'Show the clip as it is' : 'Show it in the clip',
        () => review.look(shows ? null : id),
        { icon: <Eye {...size} />, enabled: !!suggestion.after },
      ),
    ],
    [
      offer('suggestion.accept', 'Accept', () => void review.decide(true, id), {
        icon: <Check {...size} />,
        enabled: can,
      }),
      offer('suggestion.adapt', 'Accept and edit', () => void review.adapt(id), {
        icon: <PencilLine {...size} />,
        enabled: can,
      }),
      offer('suggestion.reject', 'Reject', () => void review.decide(false, id), {
        icon: <X {...size} />,
        enabled: connected,
      }),
    ],
  ];
}
