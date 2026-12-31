// The page's connection to one live clip: its Y.Doc and the WebSocket to the engine
// (`/ws?doc=motion:<path>`, the y-websocket protocol).
//
// When the connection drops, the page keeps showing the clip as it last saw it and connects again
// with a fresh Y.Doc. A restarted engine builds its document from disk with new client ids, so merging
// the page's old history into it could bring back values the disk has since replaced.
import type { ConnectionState } from '@canvas/design';
import { WebsocketProvider } from 'y-websocket';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as sync from 'y-protocols/sync';
import * as Y from 'yjs';
import { snapshot, type Snapshot, type Unsent } from './unsent';

/** How long the engine may take to confirm a change before the connection counts as lost. */
const PATIENCE = 8000;

/** What Claude is doing, as the engine shares it. */
export interface AtWork {
  /** One short line, such as "Editing The wait". */
  status: string;
  scene?: string;
  elements?: string[];
  /** Whether it is done, and `scene` and `elements` are what it changed. */
  changed: boolean;
  /** Another number for each thing it says. */
  turn: number;
}

/** What the person is at, for Claude and other pages. */
export interface Shared {
  /** How they look at the clip: the storyboard, the scenes or the script. */
  view: string;
  scene: string | null;
  elements: string[];
  /** The sound that is picked, by its id. */
  sound?: string;
  /** Seconds from the start of the scene. */
  time: number;
  /** When the person last did something here, in milliseconds. */
  at: number;
}

export interface Link {
  readonly doc: Y.Doc;
  share(selection: Shared): void;
  /** What the person changed that the engine has not confirmed yet. */
  unconfirmed(): Uint8Array<ArrayBuffer> | null;
  /** Until the page has all that the engine has now, or the connection is lost. */
  heard(): Promise<void>;
  close(): void;
}

function claudeAtWork(states: Iterable<unknown>): AtWork | null {
  for (const state of states) {
    const s = state as ({ user?: { kind?: string } } & AtWork) | null;
    if (s?.user?.kind === 'claude' && s.status) return s;
  }
  return null;
}

/**
 * Connect to a live document. `opened` gets each fresh one once it holds what the engine has, and any changes the
 * last connection was lost with.
 */
export function connect(
  key: string,
  on: {
    state: (state: ConnectionState) => void;
    opened: (doc: Y.Doc, unsent: Unsent | null) => void;
    claude: (at: AtWork | null) => void;
  },
): Link {
  let doc!: Y.Doc;
  let provider!: WebsocketProvider;
  let closed = false;
  let shared: Shared | null = null;

  let unsent: Unsent | null = null;
  let updates: Uint8Array[] = [];
  /** Ask the engine where it stands, over the connection that is open. */
  let ask = () => {};
  const hearing: (() => void)[] = [];
  const isHeard = () => hearing.splice(0).forEach((done) => done());

  const open = () => {
    const fresh = new Y.Doc();
    const base = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
    // y-websocket builds `${server}/${room}?params`, so the room is the route.
    const mine = new WebsocketProvider(base, 'ws', fresh, {
      params: { doc: key },
      maxBackoffTime: 4000,
      disableBc: true,
    });
    doc = fresh;
    provider = mine;
    mine.awareness.setLocalStateField('user', { name: 'You', kind: 'person' });
    if (shared) mine.awareness.setLocalStateField('selection', shared);
    let synced = false;
    mine.awareness.on('change', () => {
      if (provider === mine) on.claude(claudeAtWork(mine.awareness.getStates().values()));
    });
    mine.on('sync', (now: boolean) => {
      if (!now || synced || provider !== mine) return;
      synced = true;
      const carried = unsent;
      unsent = null;
      // What the last connection was lost with is about to be made again here.
      updates = [];
      on.state('connected');
      on.opened(fresh, carried);
    });

    // After every change of ours the engine is asked where it stands. It answers in order, so once it
    // has answered as often as it was asked, it has every change.
    let asked = 0;
    let before: Snapshot | null = null;
    let patience: ReturnType<typeof setTimeout> | undefined;
    fresh.on('beforeTransaction', (change: Y.Transaction) => {
      if (synced && change.origin !== mine && !updates.length) before = snapshot(fresh);
    });
    fresh.on('update', (update: Uint8Array, origin: unknown) => {
      if (!synced || origin === mine || provider !== mine) return;
      updates.push(update);
      ask();
    });
    ask = () => {
      if (!synced || provider !== mine) return isHeard();
      const e = encoding.createEncoder();
      encoding.writeVarUint(e, 0);
      sync.writeSyncStep1(e, fresh);
      mine.ws?.send(encoding.toUint8Array(e));
      if (asked++ === 0) {
        on.state('saving');
        patience = setTimeout(() => mine.ws?.close(), PATIENCE);
      }
    };
    const read = mine.messageHandlers[0]!;
    mine.messageHandlers[0] = (e, d, ...rest) => {
      const answer = decoding.peekVarUint(d) === sync.messageYjsSyncStep2;
      // Reading the first answer may send changes again, which this answer says nothing about.
      const waited = asked > 0;
      read(e, d, ...rest);
      if (!answer || !waited || provider !== mine) return;
      clearTimeout(patience);
      if (--asked === 0) {
        updates = [];
        on.state('connected');
        isHeard();
      } else patience = setTimeout(() => mine.ws?.close(), PATIENCE);
    };
    mine.on('status', ({ status }: { status: string }) => {
      if (provider !== mine || status === 'connected') return;
      // A part of the clip can have come before the connection broke, and must not meet the whole one.
      if (!synced && !fresh.store.clients.size) return;
      clearTimeout(patience);
      if (updates.length && before) unsent = { before, after: snapshot(fresh) };
      // Lost after a sync: keep the last view and start again on a fresh document.
      on.state('offline');
      isHeard();
      on.claude(null);
      mine.destroy();
      if (!closed) open();
    });
  };
  open();
  return {
    get doc() {
      return doc;
    },
    share(selection) {
      shared = selection;
      provider.awareness.setLocalStateField('selection', shared);
    },
    unconfirmed: () => (updates.length ? new Uint8Array(Y.mergeUpdates(updates)) : null),
    heard: () =>
      new Promise((done) => {
        hearing.push(done);
        ask();
      }),
    close() {
      closed = true;
      isHeard();
      provider.destroy();
    },
  };
}
