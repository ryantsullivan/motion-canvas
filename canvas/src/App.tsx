import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  CanvasBar,
  CanvasShell,
  ClaudeStatus,
  CommandMenu,
  offer,
  ConnectionNotice,
  ConnectionNoticeSlot,
  IconButton,
  PageMenu,
  ShortcutSheet,
  StatusBarShell,
  StatusGroup,
  TitleField,
  TooltipProvider,
  projectFiles,
  takePlace,
  useAllFiles,
  useClipboardKeys,
  useCommandKeys,
} from '@canvas/design';
import { Bringing } from './Bringing';
import { began } from './began';
import { carries } from './carrying';
import { commandsOf, type Views } from './commands';
import { Editor } from './editor';
import { endedAs, ExportDialog, progress, useExport } from './Export';
import { Home } from './Home';
import { EditorContext, useEditor, useKeepsKeys, useKept, useMedia, useReview } from './hooks';
import { Mic, PanelLeft, PanelLeftClose, PanelRight, PanelRightClose, Sparkles, X } from './icons';
import { Insert } from './Insert';
import { Preview } from './Preview';
import { Properties } from './Properties';
import { RecordDialog } from './RecordDialog';
import { Recorder, SoundFile } from './Recorder';
import { ReviewPanel } from './review/ReviewPanel';
import { usePending } from './pending';
import { PublishDialog, usePublishing } from './Publish';
import { Scenes } from './Scenes';
import { Script } from './Script';
import { addMusicFile, addRecording } from './soundActions';
import { recordAgain } from './soundCommands';
import { SpeechDialog } from './SpeechDialog';
import { Start } from './Start';
import type * as studio from './studio';
import { Storyboard } from './Storyboard';
import { clock, lengthOf } from './timing';
import { Timeline } from './Timeline';
import { UnkeptNotice, useUnkept } from './Unkept';
import { ViewSwitch } from './ViewSwitch';
import { leaveScreen } from './watch';

const SAVED = {
  connected: 'Saved',
  saving: 'Saving',
  connecting: 'Connecting',
  offline: 'Offline',
};

export function App() {
  const key = new URLSearchParams(location.search).get('doc');
  if (!key) return <Home />;
  if (!key.startsWith('motion:')) return <Home missing />;
  return <ClipPage path={key.slice('motion:'.length)} />;
}

function ClipPage({ path }: { path: string }) {
  // Made and closed in one effect, so a remount (StrictMode included) never reuses a closed one.
  const [editor, setEditor] = useState<Editor | null>(null);
  useEffect(() => {
    const mine = new Editor(path);
    setEditor(mine);
    return () => mine.close();
  }, [path]);
  return (
    editor && (
      <EditorContext.Provider value={editor}>
        <TooltipProvider>
          <Canvas />
        </TooltipProvider>
      </EditorContext.Provider>
    )
  );
}

/** What a copy of a template lacks. Claude asks nothing else, since the person fills it in here. */
const REWRITE = 'Rewrite this clip for my own story, with nothing made up left in it. It is about ';

function Canvas() {
  const [editor, state] = useEditor();
  const { clip, claude, connection, notice, opened, view } = state;
  const staged = view === 'scenes';
  const pending = usePending();
  useKeepsKeys();
  const [review, reviewing] = useReview();
  const allFiles = useAllFiles();
  const [menu, setMenu] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState<'clip' | 'scene' | null>(null);
  const [shooting, setShooting] = useState(false);
  const soundFile = useRef<HTMLInputElement>(null);
  const musicFile = useRef<HTMLInputElement>(null);
  const webPage = useRef<HTMLInputElement>(null);
  const [publishing, setPublishing] = useState(false);
  const job = useExport(editor);
  const closeShoot = useCallback(() => setShooting(false), []);
  const publishingJob = usePublishing(editor.path);
  // The right side goes over the scene first, then the left one.
  const overRight = useMedia('(max-width: 1099px)');
  const overLeft = useMedia('(max-width: 859px)');
  const [keptLeft, keepLeft] = useKept('motion-canvas.scenes', true);
  const [keptRight, keepRight] = useKept('motion-canvas.properties', true);
  /** The side that is over the scene now, of those that have no place beside it. */
  const [over, setOver] = useState<'left' | 'right' | null>(null);
  const left = overLeft ? over === 'left' : keptLeft;
  const properties = overRight ? over === 'right' : keptRight;
  const { panel } = reviewing;
  const right = panel || properties;
  /** Files are made of the clip itself, so a suggestion that shows over it goes first. */
  const asItIs = () => {
    if (!review.covers) return;
    review.look(null);
    editor.say('This is the clip as it is, without the suggestion.');
  };
  const views: Views = {
    left,
    right,
    toggleLeft: () => {
      if (!overLeft) return keepLeft(!keptLeft);
      review.show(false);
      setOver(left ? null : 'left');
    },
    toggleRight: () => {
      // The right side shows one thing at a time, so this brings the properties back.
      const on = panel || !properties;
      review.show(false);
      if (overRight) setOver(on ? 'right' : null);
      else keepRight(on);
    },
    review: panel,
    toggleReview: () => review.show(),
    closeOver:
      staged && ((over && (overRight || overLeft)) || (panel && overRight))
        ? () => {
            setOver(null);
            review.show(false);
          }
        : null,
    openMenu: () => {
      leaveScreen();
      setMenu(true);
    },
    openSheet: () => {
      leaveScreen();
      setSheet(true);
    },
    openExport: () => {
      asItIs();
      // What was made before is not what it would be now.
      job.again();
      setExporting(true);
    },
    exportNow: () => {
      asItIs();
      // One that nobody has seen yet, unless the clip is another one by now.
      if (job.busy || (unseen.current && job.now && !job.outdated())) return setExporting(true);
      const { captions, fps } = editor.live;
      const { language } = state;
      const order: studio.Order = {
        format: 'mp4',
        height: 1080,
        fps,
        ...(captions[language]?.length ? { captions: 'picture', language } : {}),
      };
      void job.quick(order);
      setExporting(true);
    },
    openShoot: () => {
      asItIs();
      setShooting(true);
    },
    saveFrame: () => {
      asItIs();
      setExporting(true);
      const here = editor.live.scenes.find((s) => s.id === state.scene);
      // One that is being made stays, and the dialog shows it.
      if (here && !job.busy)
        void job.start(here.name, { format: 'png', scene: here.id, at: editor.time });
    },
    openPublish: () => {
      asItIs();
      setPublishing(true);
    },
    rename: setRenaming,
    speaking: speaking !== null,
    openRecorder: (one) => {
      // It has the place of the timeline, beside the pictures that are spoken to.
      editor.view('scenes');
      setSpeaking(one ? 'scene' : 'clip');
    },
    choosePage: () => webPage.current?.click(),
    chooseRecording: () => soundFile.current?.click(),
    chooseMusic: () => musicFile.current?.click(),
  };
  const all = commandsOf(editor, state, reviewing, views);
  const { commands, forElement, forScene, forPage, forView, forSound, adding, record } = all;
  useCommandKeys([...all.typing, ...commands]);
  const { remove, bar, inserts, top, firstOf } = all;
  useClipboardKeys(
    useMemo(() => carries(editor, remove), [editor, remove]),
    opened,
  );
  useEffect(() => {
    // Closing the page takes what is in a field first, and asks when something is not saved.
    const leave = (e: BeforeUnloadEvent) => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      if (editor.unsaved) e.preventDefault();
    };
    addEventListener('beforeunload', leave);
    addEventListener('pagehide', editor.leaves);
    // Coming back to this page is being at it.
    addEventListener('focus', editor.back);
    return () => {
      removeEventListener('beforeunload', leave);
      removeEventListener('pagehide', editor.leaves);
      removeEventListener('focus', editor.back);
    };
  }, [editor]);
  // The scene that the address asks for, such as one that a search of all files found.
  useEffect(() => {
    const at = opened ? takePlace() : null;
    if (at === ':claim') editor.view('storyboard');
    else if (at === ':narration') editor.view('script');
    else if (at && editor.getState().clip.scenes.some((scene) => scene.id === at))
      editor.goToScene(at);
  }, [opened, editor]);
  const { title } = clip;
  useEffect(() => {
    if (opened) document.title = title;
  }, [opened, title]);
  useEffect(() => {
    if (opened && began.take(editor.path))
      editor.say('This is your copy. Its names and figures are made up.', false, {
        title: 'Have it rewritten for you',
        run: () => review.ask(REWRITE, 'clip'),
      });
  }, [opened, editor, review]);
  // A press on the bar at the top leaves the keys with the clip, so that Space plays it.
  useEffect(() => {
    const press = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest('.dc-topbar button')) return;
      e.preventDefault();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    };
    addEventListener('mousedown', press);
    return () => removeEventListener('mousedown', press);
  }, []);
  /** The connection was gone, so that its return is worth a word. */
  const [back, setBack] = useState(false);
  const lost = connection === 'offline';
  useEffect(() => {
    if (!lost) return;
    return () => {
      setBack(true);
      setTimeout(() => setBack(false), 2500);
    };
  }, [lost]);
  const picked = state.elements.length > 0 || state.cue !== null;
  const groups = useMemo(
    () => (picked || state.cue !== null ? forElement : forScene),
    [picked, state.cue, forElement, forScene],
  );
  /** The page and the engine have it all, and the clip's files do not. */
  const { unkept, ...mending } = useUnkept(editor, connection, opened && !lost && !state.missing);
  const pill = unkept && connection === 'connected' ? 'offline' : connection;
  /** An export that ended with its dialog closed, which nobody has seen yet. */
  const unseen = useRef(false);
  useEffect(() => {
    // It is about to be seen, or another one is being made.
    if (job.busy || exporting) editor.seen();
    if (job.busy) unseen.current = !exporting;
    else if (exporting) unseen.current = false;
    else if (unseen.current && !job.now && job.problem) {
      // It was lost.
      unseen.current = false;
      editor.say(job.problem, true);
    } else if (unseen.current && job.now) {
      const failed = !job.now.at.film;
      editor.say(
        endedAs(job.now),
        failed,
        failed ? undefined : { title: 'Show it', run: () => setExporting(true) },
        true,
      );
    }
  }, [editor, exporting, job.busy, job.now, job.problem]);
  if (state.missing || state.broken)
    return <Home missing={state.missing} broken={state.broken} path={editor.path} />;
  return (
    <PageMenu groups={forPage}>
      <CanvasShell mainId="mc-main" skipLabel="Skip to the scene">
        <CanvasBar
          title={
            <TitleField
              label="Clip"
              homeLabel="All files"
              homeHref={allFiles}
              title={title}
              editable={editor.editable}
              onRename={(title) => editor.setClip({ title })}
            />
          }
          insert={<Insert {...inserts} disabled={!editor.editable} />}
          undo={top.undo}
          redo={top.redo}
          own={{ show: <ViewSwitch views={forView} />, entries: [forView] }}
          claude={{ ask: top.ask, undo: top.undoClaude }}
          review={{
            suggestions: reviewing.suggestions.length,
            comments: reviewing.threads.filter((t) => t.status === 'open').length,
            news: reviewing.unread.length > 0,
            open: panel,
            panel: 'mc-right',
            toggle: top.review,
            groups: top.steps,
          }}
          view={top.view}
          commandMenu={top.menu}
          shortcuts={top.sheet}
          present={[top.present]}
          exports={{
            groups: top.exports,
            disabled: !clip.scenes.length || (lost && !job.now),
            // An export waits until the clip is published.
            doing:
              publishingJob.busy && !job.now?.at.total
                ? `Publishing, ${publishingJob.part}%`
                : job.busy
                  ? `Exporting, ${progress(job.now!.at)}`
                  : undefined,
          }}
          saved={{
            state: pill,
            word:
              unkept && !lost
                ? 'Not saved'
                : SAVED[
                    (state.wording || pending) && connection === 'connected' ? 'saving' : connection
                  ],
            room: unkept ? 'Not saved' : 'Saving',
          }}
        />
        <ConnectionNoticeSlot>
          {lost && opened && (
            <ConnectionNotice tone="offline">
              The canvas has stopped. Your clip stays here, and is saved once it is back.
            </ConnectionNotice>
          )}
          {unkept && !lost && opened && (
            <UnkeptNotice editor={editor} unkept={unkept} title={title} {...mending} />
          )}
          {back && !lost && !unkept && (
            <ConnectionNotice tone="back">
              The canvas is back, and your clip is saved.
            </ConnectionNotice>
          )}
        </ConnectionNoticeSlot>
        <main id="mc-main" className="mc-main" tabIndex={-1} aria-busy={!opened || undefined}>
          {opened && (
            <>
              <div className="mc-body">
                {staged && left && (
                  <aside
                    className="mc-left"
                    aria-label="Scenes"
                    data-over={overLeft || undefined}
                    data-region
                    tabIndex={-1}
                  >
                    <Scenes
                      groups={forScene}
                      renaming={renaming}
                      onRenaming={setRenaming}
                      onRecord={speaking ? undefined : views.openShoot}
                      onClose={overLeft ? views.closeOver : null}
                    />
                  </aside>
                )}
                {!clip.scenes.length ? (
                  <Start onAdd={() => setRenaming(editor.addScene())} />
                ) : staged ? (
                  <Preview
                    groups={groups}
                    bar={bar}
                    first={firstOf}
                    corners={[
                      <IconButton
                        size="sm"
                        key="left"
                        className="mc-corner"
                        label={left ? 'Hide the scenes' : 'Show the scenes'}
                        shortcut="Alt-1"
                        onClick={views.toggleLeft}
                      >
                        {left ? (
                          <PanelLeftClose size={16} aria-hidden="true" />
                        ) : (
                          <PanelLeft size={16} aria-hidden="true" />
                        )}
                      </IconButton>,
                      <IconButton
                        size="sm"
                        className="mc-corner"
                        key="right"
                        label={properties && !panel ? 'Hide the properties' : 'Show the properties'}
                        shortcut="Alt-2"
                        onClick={views.toggleRight}
                      >
                        {properties && !panel ? (
                          <PanelRightClose size={16} aria-hidden="true" />
                        ) : (
                          <PanelRight size={16} aria-hidden="true" />
                        )}
                      </IconButton>,
                    ]}
                  />
                ) : view === 'script' ? (
                  <Script
                    groups={forScene}
                    actions={
                      <Button size="sm" disabled={!record.enabled} onClick={record.run}>
                        <Mic size={14} aria-hidden="true" />
                        {record.title}
                      </Button>
                    }
                  />
                ) : (
                  <Storyboard groups={forScene} renaming={renaming} onRenaming={setRenaming} />
                )}
                {staged && right && (
                  <aside
                    id="mc-right"
                    className="mc-right"
                    aria-label={panel ? 'Suggestions and comments' : 'Properties'}
                    data-over={overRight || undefined}
                    data-region
                    tabIndex={-1}
                  >
                    {/* That of the review is in its heading, which stays while it scrolls. */}
                    {overRight && !panel && views.closeOver && (
                      <IconButton
                        label="Close"
                        shortcut="Escape"
                        size="sm"
                        className="mc-over-close"
                        onClick={views.closeOver}
                      >
                        <X size={16} aria-hidden="true" />
                      </IconButton>
                    )}
                    {panel ? (
                      <ReviewPanel />
                    ) : (
                      <Properties
                        onRecord={speaking ? undefined : (cue) => recordAgain(editor, cue, views)}
                      />
                    )}
                  </aside>
                )}
                {staged && views.closeOver && (
                  <div className="mc-shade" onPointerDown={views.closeOver} />
                )}
              </div>
              {clip.scenes.length > 0 && <h1 className="mc-spoken">{title}</h1>}
              {staged &&
                clip.scenes.length > 0 &&
                (speaking ? (
                  <Recorder start={speaking} onClose={() => setSpeaking(null)} />
                ) : (
                  <Timeline
                    groups={groups}
                    forScene={forScene}
                    forSound={forSound}
                    adding={adding}
                  />
                ))}
              <input
                ref={webPage}
                id="mc-web-page"
                type="file"
                hidden
                aria-label="A web page with comments"
                accept=".html,.htm,text/html"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  // The same file can be chosen again.
                  e.target.value = '';
                  if (file) void review.fromPage(file);
                }}
              />
              <SoundFile
                ref={musicFile}
                onFile={(file) => void addMusicFile(editor, file).catch(editor.failedTo)}
              />
              <SoundFile
                ref={soundFile}
                onFile={(file) => {
                  // From the start of the scene, as in the recorder.
                  const { scene } = editor.getState();
                  if (scene) addRecording(editor, file, { scene }).catch(editor.failedTo);
                }}
              />
            </>
          )}
        </main>
        <div className="mc-notices">
          {notice && (
            <div className="mc-notice" role="status" data-problem={notice.problem || undefined}>
              {notice.text}
              {notice.offer && (
                <Button
                  size="sm"
                  disabled={!editor.editable}
                  onClick={() => {
                    editor.hush();
                    notice.offer!.run();
                  }}
                >
                  {notice.offer.title}
                </Button>
              )}
              {notice.stays && (
                <IconButton label="Close" size="sm" onClick={editor.hush}>
                  <X size={14} aria-hidden="true" />
                </IconButton>
              )}
            </div>
          )}
        </div>
        <StatusBarShell>
          <ClaudeStatus name="AI" status={claude?.status} />
          <StatusGroup>
            {opened && clip.scenes.length > 0 && (
              <span>
                {clip.scenes.length === 1 ? '1 scene' : `${clip.scenes.length} scenes`},{' '}
                {clock(lengthOf(clip.scenes))}
              </span>
            )}
            {opened && clip.scenes.length > 0 && (
              <span>
                {clip.width} × {clip.height}
              </span>
            )}
            {opened && clip.scenes.length > 0 && <span>{clip.fps} fps</span>}
          </StatusGroup>
        </StatusBarShell>
        {opened && <Bringing />}
        <CommandMenu
          commands={commands}
          open={menu}
          onOpenChange={(open) => {
            // It would open behind the clip that fills the screen.
            if (open) leaveScreen();
            setMenu(open);
          }}
          files={projectFiles}
          otherwise={
            editor.connected
              ? (typed) =>
                  offer('ask.typed', `Ask AI: “${typed}”`, () => review.ask(typed), {
                    icon: <Sparkles size={16} aria-hidden="true" className="mc-clay" />,
                  })
              : undefined
          }
        />
        <ShortcutSheet
          commands={commands}
          open={sheet}
          onOpenChange={(open) => {
            if (open) leaveScreen();
            setSheet(open);
          }}
          more={[
            [
              'On the scene',
              [
                ['Pick one more', 'Shift-Click'],
                ['Go inside what is picked', 'Enter'],
                ['Go out of it again', 'Shift-Enter'],
                ['Go to its next part', 'Tab'],
                ['Move what is picked', 'Arrow'],
                ['Move it by ten', 'Shift-Arrow'],
                ['Keep its shape, or move it straight', 'Shift-Drag'],
                ['Drag without snapping', 'Alt-Drag'],
              ],
            ],
            [
              'While typing on the scene',
              [
                ['A new line', 'Enter'],
                ['Stop typing', 'Escape'],
              ],
            ],
            [
              'On the timeline',
              [
                ['Zoom in and out', 'Mod-Wheel'],
                ['Go along it', 'Shift-Wheel'],
              ],
            ],
          ]}
        />
        {shooting && <RecordDialog onClose={closeShoot} />}
        <SpeechDialog />
        <ExportDialog
          open={exporting}
          onOpenChange={setExporting}
          job={job}
          publishing={publishingJob.busy}
        />
        <PublishDialog open={publishing} onOpenChange={setPublishing} job={publishingJob} />
      </CanvasShell>
    </PageMenu>
  );
}
