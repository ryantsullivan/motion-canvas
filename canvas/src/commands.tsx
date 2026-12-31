// Every action of the canvas as one list, and which of them each right-click menu offers.
import type { Command, MenuEntry } from '@canvas/design';
import { beginsOf, CUT, HOWS, type How } from './begins';
import { AI_COMMANDS, offer, REVIEW_KEYS } from '@canvas/design';
import { CHARTS, insert, insertChart, isText, type Thing } from './adding';
import { addCue, cuesIn, removeCue } from './captioning';
import { byMenu, duplicate } from './carrying';
import { group, groupPicked, toGroup, ungroup } from './grouping';
import { hasNext } from './clip';
import type { Editor, State, View } from './editor';
import { present, watch } from './watch';
import {
  choose,
  filmed,
  fitScene,
  follow,
  gapOf,
  lastsUntil,
  mute,
  nudgePiece,
  removePiece,
  split,
} from './filming';
import {
  ArrowLeftToLine,
  ArrowRightToLine,
  Bold,
  BringToFront,
  Group,
  Ungroup,
  AudioLines,
  Captions,
  ChartArea,
  ChartColumn,
  ChartLine,
  ChartNoAxesColumnIncreasing,
  ChartPie,
  Check,
  Circle,
  Clapperboard,
  ClipboardPaste,
  Blend,
  Combine,
  Command as CommandIcon,
  Clock,
  Copy,
  CopyPlus,
  Crop,
  Diamond,
  Download,
  Eye,
  EyeOff,
  FileInput,
  Film,
  Hash,
  Heading,
  Image,
  ImagePlus,
  Keyboard,
  Layers,
  LayoutGrid,
  LogIn,
  LogOut,
  Maximize,
  MessageSquare,
  Minus,
  MonitorPlay,
  MoveRight,
  Music,
  Palette,
  PencilLine,
  Play,
  Plus,
  Redo2,
  RotateCw,
  Scissors,
  SquareDashed,
  ZoomIn,
  ZoomOut,
  ScrollText,
  SendToBack,
  SlidersHorizontal,
  Sparkles,
  Square,
  Squircle,
  Table,
  Trash2,
  Triangle,
  Type,
  Undo2,
  Video,
  Volume2,
  VolumeX,
  X,
} from './icons';
import {
  backgroundOf,
  backless,
  colorBehind,
  lookedAt,
  orderTo,
  reorder,
  setLook,
  type Way,
} from './looks';
import type { ReviewState } from './review/review';
import { filesOf } from './rows';
import { removeSound } from './soundActions';
import { canHear } from './speech';
import { addChange, changesFor, OTHER_WORDS, turnOf } from './changing';
import { soundCommands, type SoundViews } from './soundCommands';
import { lengthOf } from './timing';

export interface Views extends SoundViews {
  left: boolean;
  right: boolean;
  toggleLeft: () => void;
  toggleRight: () => void;
  /** Whether the right side shows the comments and suggestions. */
  review: boolean;
  toggleReview: () => void;
  /** Choose an exported web page that has comments in it. */
  choosePage: () => void;
  /** Closes the side that is over the scene, when there is one. */
  closeOver: (() => void) | null;
  openMenu: () => void;
  openSheet: () => void;
  openExport: () => void;
  /** Make the file that most people want, at once. */
  exportNow: () => void;
  /** Record the screen, the camera or both. */
  openShoot: () => void;
  saveFrame: () => void;
  openPublish: () => void;
  rename: (scene: string) => void;
}

/** What the command menu lists first: what can nearly always be done. */
const GROUPS = ['Comments and AI', 'Insert', 'Edit', 'Scenes', 'Play', 'Timing', 'Sound'];
const placeOf = ({ group }: Command) => {
  const at = GROUPS.indexOf(group);
  return at < 0 ? GROUPS.length : at;
};
const inOrder = (all: Command[]) => [...all].sort((a, b) => placeOf(a) - placeOf(b));

const pick = <T extends object, K extends keyof T>(from: T, names: K[]) =>
  Object.fromEntries(names.map((name) => [name, from[name]])) as Pick<T, K>;

/** Open the panel on the right and go to a field of it, once it is there. */
function toPanel(views: Views, field: string, otherwise = field) {
  if (!views.right || views.review) views.toggleRight();
  const until = performance.now() + 1000;
  const enter = () => {
    const late = performance.now() >= until;
    const wanted = late ? otherwise : field;
    const found = document.querySelector<HTMLElement>(`.mc-right :is(${wanted})`);
    if (found) {
      found.scrollIntoView({ block: 'nearest' });
      found.focus();
    } else if (!late) requestAnimationFrame(enter);
  };
  // What closes now, such as the command menu, gives the keys back first.
  setTimeout(enter, 60);
}

/** A field in which nothing is typed that is not taken yet has nothing of its own to undo. */
const untouched = (field: Element) => field.matches('[data-typed="false"], select');

/** Move the keyboard to the next part of the page, or the one before. */
function nextRegion(by: 1 | -1) {
  const all = [...document.querySelectorAll<HTMLElement>('[data-region]')];
  // The bar beside what is picked is a part inside another, and the inner one counts.
  const at = all.findLastIndex((region) => region.contains(document.activeElement));
  const region =
    all[(at < 0 ? (by > 0 ? 0 : -1) : at + by + all.length) % all.length] ?? all.at(at);
  const inside = region?.querySelector<HTMLElement>(
    '#mc-frame, [role="option"][tabindex="0"], input:not(:disabled), select:not(:disabled), button:not(:disabled)',
  );
  (inside ?? region)?.focus();
}

/** Commenting, and going through what Claude suggests. */
function reviewCommands(
  { review, connected }: Editor,
  { suggestions, seen, version, beside, settling }: ReviewState,
  { some, scenes, choosePage }: { some: boolean; scenes: boolean; choosePage: () => void },
) {
  const looks = seen !== null;
  /** What no longer fits has nothing to compare. */
  const unfit = !!suggestions.find((s) => s.id === seen)?.problem;
  const can = connected && !settling;
  const picture = (Icon: typeof Check) => <Icon size={16} aria-hidden="true" />;
  return {
    comment: {
      id: 'comment',
      title: some ? 'Comment' : 'Comment here',
      group: 'Comments and AI',
      icon: picture(MessageSquare),
      keys: 'Alt-M',
      keywords: ['note', 'feedback', 'say'],
      enabled: connected && scenes,
      run: () => review.write(),
    },
    ask: {
      id: 'ask',
      title: AI_COMMANDS.ask,
      group: 'Comments and AI',
      icon: <Sparkles size={16} aria-hidden="true" className="mc-clay" />,
      keys: 'Alt-A',
      keywords: ['change', 'help', 'question', 'claude', 'animate', 'transition', 'draw'],
      enabled: connected,
      run: () => review.write(true),
    },
    fromPage: {
      id: 'comment.page',
      title: 'Bring in comments from a web page',
      group: 'Review',
      icon: picture(FileInput),
      keys: '',
      keywords: ['import', 'html', 'feedback', 'copy', 'reviewer'],
      enabled: connected && scenes,
      run: choosePage,
    },
    accept: {
      id: 'suggestion.accept',
      title: seen === 'all' ? 'Accept all suggestions' : 'Accept the suggestion',
      group: 'Review',
      icon: picture(Check),
      keys: REVIEW_KEYS.accept,
      alsoKeys: ['Mod-Enter'],
      enabled: can && looks,
      run: () => void review.decide(true),
    },
    reject: {
      id: 'suggestion.reject',
      title: seen === 'all' ? 'Reject all suggestions' : 'Reject the suggestion',
      group: 'Review',
      icon: picture(X),
      keys: REVIEW_KEYS.reject,
      alsoKeys: ['Mod-Backspace', 'Mod-Delete'],
      enabled: can && looks,
      run: () => void review.decide(false),
    },
    nextSuggestion: {
      id: 'suggestion.next',
      title: 'Next suggestion',
      group: 'Review',
      keys: REVIEW_KEYS.next,
      // Without one that shows, a bracket is for the times of what is picked.
      alsoKeys: looks ? [']'] : [],
      enabled: suggestions.length > 0,
      run: () => review.go(1),
    },
    suggestionBefore: {
      id: 'suggestion.before',
      title: 'Previous suggestion',
      group: 'Review',
      keys: REVIEW_KEYS.previous,
      alsoKeys: looks ? ['['] : [],
      enabled: suggestions.length > 0,
      run: () => review.go(-1),
    },
    startSuggestions: {
      id: 'suggestion.look',
      title: 'Go through the suggestions',
      group: 'Review',
      keys: 'Shift-S',
      keywords: ['changes', 'review'],
      enabled: suggestions.length > 0,
      run: () => review.go(1),
    },
    flip: {
      id: 'suggestion.flip',
      title: version === 'after' ? 'Show it as it was' : 'Show it as suggested',
      group: 'Review',
      keys: 'B',
      keywords: ['before', 'after', 'compare'],
      enabled: looks && !unfit,
      run: () => review.flip(),
    },
    beside: {
      id: 'suggestion.beside',
      title: 'Before and after side by side',
      group: 'Review',
      keys: 'Shift-B',
      checked: beside,
      keywords: ['compare'],
      enabled: looks && !unfit,
      run: () => review.sideBySide(),
    },
  } satisfies Record<string, Command>;
}

export function commandsOf(editor: Editor, state: State, review: ReviewState, views: Views) {
  const { clip, scene, elements, view } = state;
  // Playing and frames are of the preview, which the other views do not have.
  const playable = view === 'scenes';
  const board = view === 'storyboard';
  const can = editor.editable;
  const index = clip.scenes.findIndex((s) => s.id === scene);
  const here = clip.scenes[index];
  const some = elements.length > 0;
  const one = elements.length === 1 ? elements[0]! : null;
  const element = one === null ? undefined : editor.elementOf(one);
  const track = one === null ? undefined : editor.trackOf(one);
  const moves = elements.some((id) => editor.trackOf(id));
  const film = filmed(editor, state);
  const meant = film?.pieces.filter((_, i) => film.index === null || i === film.index) ?? [];
  const silent = meant.length > 0 && meant.every((piece) => piece.muted);
  const several = film !== null && film.pieces.length > 1;
  const nudges = some && film !== null && film.index !== null;
  const heard = meant.some(
    ({ src }) => state.media.find((item) => item.file === src)?.sound !== false,
  );
  const icon = (Icon: typeof Play) => <Icon size={16} aria-hidden="true" />;
  const go = (by: number) => {
    const next = clip.scenes[index + by];
    if (next) editor.goToScene(next.id);
  };
  const r = reviewCommands(editor, review, {
    some,
    scenes: clip.scenes.length > 0,
    choosePage: views.choosePage,
  });
  const look = (
    to: View,
    title: string,
    Icon: typeof Play,
    keys: string,
    keywords: string[],
  ): Command => ({
    id: `view.${to}.open`,
    title,
    group: 'View',
    icon: icon(Icon),
    keys,
    keywords,
    checked: view === to,
    // A take that is being recorded would stop.
    enabled: !views.speaking || view === to,
    run: () => editor.view(to),
  });
  const looked = lookedAt(editor, state);
  const text = looked?.kind === 'text';
  const bold =
    text &&
    looked.all.every(({ id }) => (state.drawn.find((d) => d.id === id)?.fontWeight ?? 0) > 599);
  const order = (
    way: Way,
    title: string,
    Icon: typeof Play,
    keys: string,
    keywords: string[],
  ): Command => ({
    id: `order.${way}`,
    title,
    group: 'Look',
    icon: icon(Icon),
    keys,
    keywords: ['order', 'layer', ...keywords],
    enabled: can && orderTo(editor, state, way) !== null,
    run: () => reorder(editor, way),
  });
  const back = backgroundOf(editor, state);
  const sounds = clip.audio.some(({ id }) => id === state.sound);
  /** Something smaller than a scene is picked. */
  const thing = some || state.cue !== null || sounds;
  const remove = () => {
    const caption = state.cue === null ? undefined : cuesIn(state, scene)[state.cue];
    if (caption && scene !== null) removeCue(editor, scene, caption);
    else if (sounds) removeSound(editor);
    else if (several && state.piece !== null) removePiece(editor);
    else if (editor.nudges.underway || (editor.placing && !editor.pickedSince))
      void editor.nudges
        .settle()
        .then(() => editor.placed())
        .then(editor.removeElements);
    else editor.removeElements();
  };
  const things: Record<Thing, [title: string, Icon: typeof Play, keywords: string[]]> = {
    heading: ['Heading', Heading, ['title', 'text', 'words']],
    text: ['Text', Type, ['words', 'label', 'paragraph']],
    box: ['Box', Square, ['rectangle', 'shape', 'square']],
    rounded: ['Rounded', Squircle, ['rectangle', 'shape', 'box', 'card']],
    circle: ['Circle', Circle, ['shape', 'dot', 'round', 'ellipse']],
    triangle: ['Triangle', Triangle, ['shape']],
    line: ['Line', Minus, ['shape', 'rule', 'divider']],
    arrow: ['Arrow', MoveRight, ['shape', 'pointer']],
  };
  const begun = here ? beginsOf(here) : null;
  const begins = ([['cut', CUT], ...HOWS] as [How | 'cut', string][]).map(
    ([how, title]): Command => ({
      id: `begins.${how}`,
      title: `${title} from the scene before`,
      group: 'Scenes',
      keys: '',
      keywords: ['transition', 'dissolve', 'blend', 'effect', 'between', 'begin', 'crossfade'],
      checked: (begun?.with ?? 'cut') === how,
      enabled: can && index > 0 && !here?.hidden,
      run: () => scene !== null && editor.beginWith(scene, how === 'cut' ? null : how),
    }),
  );
  const inserts = Object.entries(things).map(([id, [title, Icon, keywords]]): Command => ({
    id: `insert.${id}`,
    title,
    group: 'Insert',
    icon: <Icon size={20} aria-hidden="true" />,
    keys: id === 'text' ? 'T' : '',
    keywords: ['insert', 'add', 'new', ...keywords],
    enabled: can && !views.speaking,
    chosen: () => isText(id as Thing) && editor.expectWords(),
    run: () => void insert(editor, id as Thing).catch(editor.failedTo),
  }));
  const chartIcons = [
    ChartColumn,
    ChartLine,
    ChartArea,
    ChartPie,
    ChartNoAxesColumnIncreasing,
    Table,
    Hash,
  ];
  const charts = CHARTS.map(([name, title], i): Command => {
    const Icon = chartIcons[i]!;
    return {
      id: `insert.${name}`,
      title,
      group: 'Insert',
      icon: <Icon size={20} aria-hidden="true" />,
      keys: '',
      keywords: ['insert', 'add', 'new', 'chart', 'graph', 'data', name],
      enabled: can && !views.speaking,
      run: () => void insertChart(editor, name).catch(editor.failedTo),
    };
  });
  const changes = Object.entries(changesFor(track, element)).map(([name, { label }]): Command => ({
    id: `change.${name}`,
    title: `${label} over time`,
    group: 'Timing',
    icon: icon(Diamond),
    keys: '',
    keywords: [
      'change',
      'keyframe',
      'animate',
      'animation',
      'motion',
      ...(OTHER_WORDS[name] ?? []),
    ],
    enabled: can && one !== null,
    run: () => addChange(editor, name),
  }));
  const c = {
    // First, so that their keys go before others that share them while a suggestion shows.
    ...r,
    undo: {
      id: 'undo',
      title: 'Undo',
      group: 'Edit',
      icon: icon(Undo2),
      keys: 'Mod-Z',
      whileTyping: untouched,
      enabled: editor.connected && state.canUndo,
      run: () => void editor.step('undo'),
    },
    undoClaude: {
      id: 'undo-claude',
      title: AI_COMMANDS.undo,
      group: 'Edit',
      keywords: ['claude'],
      icon: icon(Undo2),
      keys: 'Alt-Z',
      enabled: editor.connected && state.canUndo,
      run: () => void editor.step('undo', 'claude'),
    },
    redo: {
      id: 'redo',
      title: 'Redo',
      group: 'Edit',
      icon: icon(Redo2),
      keys: 'Mod-Shift-Z',
      alsoKeys: ['Mod-Y'],
      whileTyping: untouched,
      enabled: editor.connected && state.canRedo,
      run: () => void editor.step('redo'),
    },
    words: {
      id: 'words',
      title: 'Edit words',
      group: 'Edit',
      icon: icon(PencilLine),
      keys: 'Enter',
      keywords: ['text', 'type', 'title'],
      enabled: can && !!element?.texts.length,
      run: () => one !== null && editor.startTyping(one),
    },
    rows: {
      id: 'rows',
      title: 'Edit numbers',
      group: 'Edit',
      icon: icon(Table),
      keys: '',
      keywords: ['data', 'rows', 'chart', 'values', 'csv'],
      enabled: can && filesOf(element).length > 0,
      run: () => toPanel(views, '#mc-data tbody input', '#mc-data'),
    },
    remove: {
      id: 'delete',
      title: 'Delete',
      group: 'Edit',
      icon: icon(Trash2),
      keys: 'Delete',
      alsoKeys: ['Backspace'],
      keywords: ['remove'],
      enabled: can && (some || state.cue !== null),
      run: remove,
    },
    cut: {
      id: 'cut',
      title: 'Cut',
      group: 'Edit',
      icon: icon(Scissors),
      keys: 'Mod-X',
      native: true,
      enabled: can && (thing || index >= 0),
      run: () => void byMenu.copy(editor, remove),
    },
    copy: {
      id: 'copy',
      title: 'Copy',
      group: 'Edit',
      icon: icon(Copy),
      keys: 'Mod-C',
      native: true,
      enabled: thing || index >= 0,
      run: () => void byMenu.copy(editor),
    },
    paste: {
      id: 'paste',
      title: 'Paste',
      group: 'Edit',
      icon: icon(ClipboardPaste),
      keys: 'Mod-V',
      native: true,
      enabled: can,
      run: () => void byMenu.paste(editor),
    },
    double: {
      id: 'duplicate',
      title: 'Duplicate',
      group: 'Edit',
      icon: icon(CopyPlus),
      keys: thing ? 'Mod-D' : '',
      keywords: ['copy', 'again', 'twice'],
      enabled: can && thing,
      run: () => void duplicate(editor),
    },
    bold: {
      id: 'look.bold',
      title: 'Bold',
      group: 'Look',
      icon: icon(Bold),
      keys: 'Mod-B',
      checked: bold,
      keywords: ['weight', 'strong', 'font'],
      enabled: can && text,
      run: () => setLook(editor, 'fontWeight', bold ? 400 : 700),
    },
    color: {
      id: 'look.color',
      title: 'Color',
      group: 'Look',
      icon: icon(Palette),
      keys: '',
      keywords: ['fill', 'paint', 'colour', 'tint'],
      enabled: can && looked !== null,
      run: () => toPanel(views, '[aria-label^="Color"], [aria-label^="Fill"]'),
    },
    opacity: {
      id: 'look.opacity',
      title: 'Opacity',
      group: 'Look',
      keys: '',
      keywords: ['transparent', 'transparency', 'see-through', 'alpha'],
      enabled: can && looked !== null,
      run: () => toPanel(views, '[aria-label^="Opacity"]'),
    },
    align: {
      id: 'look.align',
      title: 'Align the words',
      group: 'Look',
      keys: '',
      keywords: ['left', 'center', 'right', 'middle'],
      enabled: can && text,
      run: () => toPanel(views, '[aria-label="Align"] [aria-pressed="true"]'),
    },
    place: {
      id: 'look.place',
      title: 'Size and position',
      group: 'Look',
      keys: '',
      keywords: [
        'resize',
        'text size',
        'font size',
        'scale',
        'width',
        'height',
        'bigger',
        'smaller',
        'move',
        'align',
        'place',
      ],
      enabled: can && some,
      run: () => toPanel(views, '[aria-label^="From the left"]'),
    },
    turn: {
      id: 'look.turn',
      title: 'Turn',
      group: 'Look',
      icon: icon(RotateCw),
      keys: '',
      keywords: ['rotate', 'rotation', 'angle', 'tilt', 'degrees'],
      enabled: can && some,
      run: () => toPanel(views, '[aria-label="Turn"]'),
    },
    crop: {
      id: 'look.crop',
      title: 'Crop',
      group: 'Look',
      icon: icon(Crop),
      keys: '',
      keywords: ['cut', 'trim', 'frame', 'fit', 'fill', 'video', 'photo', 'picture'],
      enabled: can && ['Film', 'image'].includes(element?.name ?? ''),
      run: () => {
        toPanel(views, '[aria-label="Which part shows"], [aria-label="How it fits"]');
        editor.say('Pull a side of it on the scene to crop it.');
      },
    },
    howIn: {
      id: 'arrive.how',
      title: 'How it arrives',
      group: 'Timing',
      icon: icon(LogIn),
      keys: '',
      keywords: [
        'animation',
        'animate',
        'transition',
        'effect',
        'fade',
        'rise',
        'slide',
        'enter',
        'speed',
      ],
      enabled: can && some,
      run: () => toPanel(views, '[aria-label="How it arrives"]'),
    },
    howOut: {
      id: 'leave.how',
      title: 'How it leaves',
      group: 'Timing',
      icon: icon(LogOut),
      keys: '',
      keywords: ['animation', 'transition', 'effect', 'fade', 'slide', 'exit', 'disappear'],
      enabled: can && some,
      run: () => toPanel(views, '[aria-label="How it leaves"]'),
    },
    background: {
      id: 'scene.background',
      title: 'Background',
      group: 'Scenes',
      icon: icon(Palette),
      keys: '',
      keywords: ['color', 'backdrop', 'paper', 'behind'],
      enabled: can && (back !== undefined || backless(editor, state)),
      run: () => {
        editor.select(back ? [back.id] : []);
        toPanel(views, back ? '[aria-label^="Fill"]' : '[aria-label^="Background"]');
      },
    },
    noBackground: {
      id: 'scene.background.none',
      title: 'Take the background away',
      group: 'Scenes',
      icon: icon(Palette),
      keys: '',
      keywords: ['clear', 'transparent', 'remove', 'delete', 'see-through', 'no background'],
      enabled: can && back !== undefined,
      run: () => {
        void colorBehind(editor, 'none').then(
          (gone) => gone && editor.say('The scene has no background now.'),
        );
      },
    },
    length: {
      id: 'scene.length',
      title: 'Length of the scene',
      group: 'Scenes',
      keys: '',
      keywords: ['duration', 'speed', 'seconds', 'longer', 'shorter', 'slower', 'faster', 'time'],
      enabled: can && playable && !!here,
      run: () => {
        editor.select([]);
        toPanel(views, '[aria-label^="Length of the scene"]');
      },
    },
    shape: {
      id: 'clip.shape',
      title: 'Shape of the clip',
      group: 'Clip',
      keys: '',
      keywords: [
        'resize',
        'size',
        'aspect',
        'ratio',
        'vertical',
        'tall',
        'portrait',
        'landscape',
        'square',
        'wide',
        '9:16',
        '1:1',
      ],
      enabled: can && playable,
      run: () => {
        editor.select([]);
        toPanel(views, '[aria-label="Shape of the clip"]');
      },
    },
    theme: {
      id: 'clip.colors',
      title: 'Brand and colors',
      group: 'Clip',
      keys: '',
      keywords: ['theme', 'dark', 'light', 'kit', 'font'],
      enabled: can && playable,
      run: () => {
        editor.select([]);
        toPanel(views, '[aria-label="Brand"], [aria-label="Colors"]');
      },
    },
    front: order('front', 'Bring to front', BringToFront, 'Mod-Alt-]', ['top', 'above']),
    forward: order('forward', 'Bring forward', BringToFront, 'Mod-]', ['up', 'above']),
    backward: order('backward', 'Send backward', SendToBack, 'Mod-[', ['down', 'below']),
    toBack: order('back', 'Send to back', SendToBack, 'Mod-Alt-[', ['bottom', 'behind']),
    group: {
      id: 'group',
      title: 'Group',
      group: 'Look',
      icon: icon(Group),
      keys: 'Mod-G',
      keywords: ['together', 'combine', 'one'],
      enabled: can && scene !== null,
      run: () => void group(editor).catch(editor.failedTo),
    },
    ungroup: {
      id: 'ungroup',
      title: 'Ungroup',
      group: 'Look',
      icon: icon(Ungroup),
      keys: 'Mod-Shift-G',
      keywords: ['apart', 'split', 'separate'],
      enabled: can && !!groupPicked(editor, state),
      run: () => void ungroup(editor).catch(editor.failedTo),
    },
    media: {
      id: 'media.add',
      title: 'Add a video or photo',
      group: 'Edit',
      icon: icon(ImagePlus),
      keys: 'Shift-A',
      keywords: ['import', 'upload', 'file', 'picture', 'image', 'movie', 'mp4', 'mov'],
      enabled: can,
      run: () => choose(editor, 'new'),
    },
    mediaHere: {
      id: 'media.here',
      title: 'Add a video or photo to this scene',
      group: 'Edit',
      icon: icon(ImagePlus),
      keys: '',
      keywords: ['import', 'upload', 'file', 'picture', 'image', 'overlay', 'logo'],
      enabled: can && index >= 0,
      run: () => choose(editor, 'here'),
    },
    shoot: {
      id: 'media.record',
      title: 'Record screen or camera',
      group: 'Edit',
      icon: icon(Video),
      keys: 'Shift-V',
      keywords: ['webcam', 'capture', 'share', 'film', 'face', 'demo', 'tutorial'],
      enabled: can && !views.speaking,
      run: views.openShoot,
    },
    split: {
      id: 'film.split',
      title: 'Split the video at the playhead',
      group: 'Video',
      icon: icon(Scissors),
      keys: 'S',
      keywords: ['cut', 'razor', 'trim'],
      enabled: can && playable && film !== null,
      run: () => split(editor),
    },
    mute: {
      id: 'film.mute',
      title: silent ? 'Turn the sound on' : 'Turn the sound off',
      group: 'Video',
      icon: icon(silent ? Volume2 : VolumeX),
      // Without a video picked, the key merges scenes.
      keys: some && film ? 'Shift-M' : '',
      keywords: ['mute', 'silent', 'audio', 'volume'],
      enabled: can && playable && film !== null && heard,
      run: () => mute(editor),
    },
    removePiece: {
      id: 'film.piece.delete',
      title: 'Delete this part of the video',
      group: 'Video',
      icon: icon(Trash2),
      keys: '',
      keywords: ['remove', 'cut'],
      enabled: can && several && film.index !== null,
      run: () => removePiece(editor),
    },
    follow: {
      id: 'film.follow',
      title: 'Close the gap before this part',
      group: 'Video',
      icon: icon(ArrowLeftToLine),
      keys: '',
      keywords: ['ripple', 'join', 'space'],
      enabled: can && gapOf(film) > 0,
      run: () => follow(editor),
    },
    fit: {
      id: 'film.fit',
      title: 'Make the scene as long as the video',
      group: 'Video',
      icon: icon(Film),
      keys: '',
      keywords: ['length', 'duration', 'fit'],
      enabled: can && film !== null && Math.abs(lastsUntil(film) - (here?.seconds ?? 0)) > 0.02,
      run: () => fitScene(editor),
    },
    caption: {
      id: 'caption.add',
      title: 'Add a caption here',
      group: 'Captions',
      icon: icon(Captions),
      keys: 'Shift-C',
      keywords: ['subtitle', 'words', 'text'],
      enabled: can && index >= 0,
      run: () => {
        // The storyboard has no place for captions.
        if (board) editor.view('scenes');
        if (view !== 'script' && !views.right) views.toggleRight();
        if (scene !== null) addCue(editor, scene, true);
      },
    },
    hear: {
      id: 'captions.hear',
      title: 'Write captions of what is said',
      group: 'Captions',
      icon: icon(AudioLines),
      keys: '',
      keywords: ['subtitles', 'transcribe', 'transcript', 'speech', 'automatic'],
      enabled: can && canHear(state),
      run: () => void editor.speech.start({ kind: 'captions' }),
    },
    hearHere: {
      id: 'captions.hear.scene',
      title: 'Write captions of what is said in this scene',
      group: 'Captions',
      icon: icon(AudioLines),
      keys: '',
      keywords: ['subtitles', 'transcribe', 'transcript', 'speech', 'automatic'],
      enabled: can && scene !== null && canHear(state, scene),
      run: () => scene !== null && void editor.speech.start({ kind: 'captions', scene }),
    },
    captions: {
      id: 'captions.show',
      title: 'Show captions',
      group: 'Captions',
      keys: 'C',
      checked: state.captionsShow,
      keywords: ['subtitles', 'hide'],
      enabled: playable,
      run: () => {
        editor.showCaptions({ captionsShow: !state.captionsShow });
        editor.say(state.captionsShow ? 'The captions are hidden here.' : 'The captions show.');
      },
    },
    play: {
      id: 'play',
      title: state.playing ? 'Pause' : 'Play',
      group: 'Play',
      icon: icon(Play),
      keys: 'Space',
      keywords: ['preview', 'stop'],
      enabled: playable && index >= 0,
      run: editor.toggle,
    },
    watch: {
      id: 'play.full',
      title: 'Watch it full screen',
      group: 'Play',
      icon: icon(Maximize),
      keys: 'F',
      keywords: ['present', 'maximize', 'big', 'large', 'fullscreen'],
      enabled: playable && index >= 0,
      run: () => watch(editor),
    },
    playPicked: {
      id: 'play.picked',
      title: some ? 'Play what it does' : 'Play what moves in the scene',
      group: 'Play',
      icon: icon(Play),
      keys: 'Shift-Space',
      // A sound that is picked has this key.
      enabled:
        playable &&
        index >= 0 &&
        state.sound === null &&
        (!some || state.elements.some((id) => editor.trackOf(id) !== undefined)),
      run: editor.playPicked,
    },
    loop: {
      id: 'loop',
      title: 'Repeat this scene',
      group: 'Play',
      keys: 'L',
      checked: state.loop,
      keywords: ['loop'],
      enabled: playable,
      run: () => {
        editor.toggleLoop();
        editor.say(state.loop ? 'It plays on to the next scene.' : 'This scene repeats.');
      },
    },
    back: {
      id: 'frame.back',
      title: 'One frame back',
      group: 'Play',
      keys: 'ArrowLeft',
      alsoKeys: [','],
      enabled: playable && index >= 0,
      run: () => editor.byFrames(-1),
    },
    on: {
      id: 'frame.on',
      title: 'One frame on',
      group: 'Play',
      keys: 'ArrowRight',
      alsoKeys: ['.'],
      enabled: playable && index >= 0,
      run: () => editor.byFrames(1),
    },
    secondBack: {
      id: 'second.back',
      title: 'One second back',
      group: 'Play',
      keys: 'Shift-ArrowLeft',
      enabled: playable && index >= 0,
      run: () => editor.byFrames(-clip.fps),
    },
    secondOn: {
      id: 'second.on',
      title: 'One second on',
      group: 'Play',
      keys: 'Shift-ArrowRight',
      enabled: playable && index >= 0,
      run: () => editor.byFrames(clip.fps),
    },
    start: {
      id: 'start',
      title: 'Go to the start',
      group: 'Play',
      keys: 'Home',
      enabled: playable && index >= 0,
      run: () => editor.goTo(0),
    },
    end: {
      id: 'end',
      title: 'Go to the end',
      group: 'Play',
      keys: 'End',
      enabled: playable && index >= 0,
      run: () => editor.goTo(lengthOf(clip.scenes)),
    },
    before: {
      id: 'scene.before',
      title: 'Scene before',
      group: 'Scenes',
      keys: 'ArrowUp',
      alsoKeys: board ? ['ArrowLeft'] : [],
      enabled: index > 0,
      run: () => go(-1),
    },
    after: {
      id: 'scene.after',
      title: 'Next scene',
      group: 'Scenes',
      keys: 'ArrowDown',
      alsoKeys: board ? ['ArrowRight'] : [],
      enabled: index >= 0 && index < clip.scenes.length - 1,
      run: () => go(1),
    },
    add: {
      id: 'scene.add',
      title: 'Add a scene',
      group: 'Scenes',
      icon: icon(Plus),
      keys: 'Shift-N',
      keywords: ['new', 'insert'],
      enabled: can,
      run: () => {
        const added = editor.addScene();
        if (board || views.left) views.rename(added);
      },
    },
    duplicate: {
      id: 'scene.duplicate',
      title: 'Duplicate scene',
      group: 'Scenes',
      icon: icon(CopyPlus),
      // Something that is picked has this key.
      keys: thing ? '' : 'Mod-D',
      keywords: ['copy'],
      enabled: can && index >= 0,
      run: () => scene !== null && editor.duplicateScene(scene),
    },
    rename: {
      id: 'scene.rename',
      title: 'Rename scene',
      group: 'Scenes',
      icon: icon(PencilLine),
      keys: 'F2',
      keywords: ['name', 'title'],
      enabled: can && index >= 0,
      run: () => {
        if (view === 'script') editor.view('storyboard');
        else if (playable && !views.left) views.toggleLeft();
        if (scene !== null) views.rename(scene);
      },
    },
    earlier: {
      id: 'scene.earlier',
      title: 'Move scene earlier',
      group: 'Scenes',
      icon: icon(ArrowLeftToLine),
      keys: 'Alt-ArrowUp',
      keywords: ['order', 'reorder'],
      enabled: can && index > 0,
      run: () => scene !== null && editor.moveScene(scene, index - 1),
    },
    later: {
      id: 'scene.later',
      title: 'Move scene later',
      group: 'Scenes',
      icon: icon(ArrowRightToLine),
      keys: 'Alt-ArrowDown',
      keywords: ['order', 'reorder'],
      enabled: can && index >= 0 && index < clip.scenes.length - 1,
      run: () => scene !== null && editor.moveScene(scene, index + 1),
    },
    merge: {
      id: 'scene.merge',
      title: 'Merge with next scene',
      group: 'Scenes',
      icon: icon(Combine),
      // With a video or a sound picked, the key mutes that.
      keys: (some && film) || state.sound !== null ? '' : 'Shift-M',
      keywords: ['join', 'combine', 'one'],
      enabled: can && hasNext(clip, index),
      run: () => scene !== null && editor.mergeWithNext(scene),
    },
    hide: {
      id: 'scene.hide',
      title: here?.hidden ? 'Put scene back in the clip' : 'Leave scene out of the clip',
      group: 'Scenes',
      icon: icon(here?.hidden ? Eye : EyeOff),
      keys: 'Shift-H',
      keywords: ['hide', 'show', 'skip'],
      enabled: can && !!here,
      run: () => here && editor.setScene(here.id, { hidden: here.hidden ? undefined : true }),
    },
    all: {
      id: 'select.all',
      title: 'Pick everything in the scene',
      group: 'Edit',
      icon: icon(SquareDashed),
      keys: 'Mod-A',
      keywords: ['select all'],
      enabled: scene !== null && editor.elementsOf(scene).length > 0,
      run: editor.selectAll,
    },
    zoomIn: {
      id: 'timeline.zoomIn',
      title: 'Zoom in on the timeline',
      group: 'View',
      icon: icon(ZoomIn),
      keys: '=',
      keywords: ['zoom', 'larger'],
      enabled: scene !== null,
      run: () => editor.zoomTimeline(1.6),
    },
    zoomOut: {
      id: 'timeline.zoomOut',
      title: 'Zoom out of the timeline',
      group: 'View',
      icon: icon(ZoomOut),
      keys: 'Minus',
      keywords: ['zoom', 'smaller'],
      enabled: editor.zoomed().scale > 1,
      run: () => editor.zoomTimeline(1 / 1.6),
    },
    zoomFit: {
      id: 'timeline.zoomFit',
      title: 'Show the whole scene in the timeline',
      group: 'View',
      icon: icon(ZoomOut),
      keys: '0',
      keywords: ['zoom', 'fit'],
      enabled: editor.zoomed().scale > 1,
      run: () => editor.panTimeline(0, 1),
    },
    removeScene: {
      id: 'scene.delete',
      title: 'Delete scene',
      group: 'Scenes',
      icon: icon(Trash2),
      keys: 'Mod-Backspace',
      alsoKeys: ['Mod-Delete'],
      keywords: ['remove'],
      enabled: can && !!here,
      run: () => scene !== null && editor.removeScene(scene),
    },
    arrive: {
      id: 'arrive',
      title: 'Arrive here',
      group: 'Timing',
      icon: icon(LogIn),
      keys: '[',
      keywords: ['enter', 'start', 'in', 'appear'],
      enabled: can && some,
      run: editor.arriveHere,
    },
    leave: {
      id: 'leave',
      title: 'Leave here',
      group: 'Timing',
      icon: icon(LogOut),
      keys: ']',
      keywords: ['exit', 'end', 'out', 'disappear'],
      enabled: can && some,
      run: editor.leaveHere,
    },
    sooner: {
      id: 'sooner',
      title: 'One frame sooner',
      group: 'Timing',
      keys: 'Alt-ArrowLeft',
      keywords: ['nudge', 'move', 'earlier'],
      enabled: can && (moves || nudges),
      run: () => (nudges ? nudgePiece(editor, -1) : editor.nudge(-1)),
    },
    delayed: {
      id: 'delayed',
      title: 'One frame later',
      group: 'Timing',
      keys: 'Alt-ArrowRight',
      keywords: ['nudge', 'move', 'delay'],
      enabled: can && (moves || nudges),
      run: () => (nudges ? nudgePiece(editor, 1) : editor.nudge(1)),
    },
    still: {
      id: 'still',
      title: 'Take all motion away',
      group: 'Timing',
      keys: '',
      keywords: ['remove', 'animation', 'clear'],
      enabled: can && moves,
      run: () =>
        editor.changePicked(({ film, rotate }) => ({
          film,
          // How it is turned is where it is, and not motion.
          ...(rotate && turnOf({ rotate }) !== undefined ? { rotate } : {}),
        })),
    },
    export: {
      id: 'export',
      title: 'Export',
      group: 'Clip',
      icon: icon(Download),
      keys: 'Mod-Shift-E',
      keywords: ['video', 'mp4', 'download', 'render', 'save', 'share'],
      enabled: clip.scenes.length > 0,
      run: views.exportNow,
    },
    exportAs: {
      id: 'export.as',
      title: 'Choose a format and size',
      group: 'Clip',
      icon: icon(SlidersHorizontal),
      keys: '',
      keywords: ['export', 'gif', 'webm', 'mov', 'web page', 'lottie', 'part', '4k', 'captions'],
      enabled: clip.scenes.length > 0,
      run: views.openExport,
    },
    saveFrame: {
      id: 'export.frame',
      title: 'Save this frame as a picture',
      group: 'Clip',
      icon: icon(Image),
      keys: '',
      keywords: ['png', 'still', 'poster', 'screenshot', 'thumbnail', 'download'],
      enabled: !!here,
      run: views.saveFrame,
    },
    publish: {
      id: 'publish',
      title: 'Publish the clip',
      group: 'Clip',
      icon: icon(MonitorPlay),
      keys: 'Shift-P',
      keywords: ['doc', 'deck', 'design', 'embed', 'version', 'share'],
      enabled: clip.scenes.length > 0,
      run: views.openPublish,
    },
    templates: {
      id: 'clip.templates',
      title: 'New clip, from a title, a template or a deck',
      group: 'Clip',
      icon: icon(CopyPlus),
      keys: '',
      keywords: ['new clip', 'start', 'example', 'slides', 'import', 'explainer'],
      enabled: true,
      run: () => location.assign('./'),
    },
    storyboard: look('storyboard', 'Storyboard', LayoutGrid, 'Alt-3', ['cards', 'beats', 'claim']),
    stage: look('scenes', 'Scenes', Clapperboard, 'Alt-4', ['preview', 'timeline', 'edit']),
    script: look('script', 'Script', ScrollText, 'Alt-5', ['narration', 'voice', 'words']),
    home: {
      id: 'home',
      title: 'All files',
      group: 'Clip',
      icon: icon(LayoutGrid),
      keys: '',
      keywords: ['open', 'home', 'clips', 'files', 'back'],
      enabled: true,
      // The page of all files is a link in the bar at the top.
      run: () => document.querySelector<HTMLElement>('.dc-breadcrumb-home')?.click(),
    },
    menu: {
      id: 'menu',
      title: 'Command menu',
      group: 'View',
      icon: icon(CommandIcon),
      keys: 'Mod-K',
      whileTyping: true,
      enabled: true,
      run: views.openMenu,
    },
    sheet: {
      id: 'shortcuts',
      title: 'Keyboard shortcuts',
      group: 'View',
      icon: icon(Keyboard),
      keys: 'Mod-/',
      keywords: ['keys', 'help'],
      whileTyping: true,
      enabled: true,
      run: views.openSheet,
    },
    scenes: {
      id: 'view.scenes',
      title: 'List of scenes',
      group: 'View',
      keys: 'Alt-1',
      checked: views.left,
      keywords: ['panel', 'left', 'show', 'hide'],
      enabled: playable,
      run: views.toggleLeft,
    },
    properties: {
      id: 'view.properties',
      title: 'Properties',
      group: 'View',
      keys: 'Alt-2',
      checked: views.right && !views.review,
      keywords: ['panel', 'right', 'show', 'hide'],
      enabled: playable,
      run: views.toggleRight,
    },
    review: {
      id: 'view.review',
      title: 'Suggestions and comments',
      group: 'View',
      keys: REVIEW_KEYS.open,
      alsoKeys: ['Alt-C'],
      whileTyping: true,
      checked: views.review,
      keywords: ['panel', 'right', 'show', 'hide', 'review', 'notes'],
      enabled: true,
      run: views.toggleReview,
    },
    nextPart: {
      id: 'region.next',
      title: 'Go to the next part of the page',
      group: 'View',
      keys: 'F6',
      whileTyping: true,
      enabled: true,
      run: () => nextRegion(1),
    },
    partBefore: {
      id: 'region.before',
      title: 'Go to the part before',
      group: 'View',
      keys: 'Shift-F6',
      whileTyping: true,
      enabled: true,
      run: () => nextRegion(-1),
    },
    escape: {
      id: 'escape',
      title: 'Back one step',
      group: 'View',
      keys: 'Escape',
      enabled:
        some ||
        state.cue !== null ||
        state.sound !== null ||
        !!views.closeOver ||
        review.seen !== null,
      run: () => {
        // From the bar beside what is picked, the keys go back to the scene first.
        if (document.activeElement?.closest('.mc-beside'))
          document.getElementById('mc-frame')?.focus({ preventScroll: true });
        else if (views.closeOver) views.closeOver();
        else if (review.seen !== null) editor.review.look(null);
        else editor.select([]);
      },
    },
  } satisfies Record<string, Command>;
  const order4: MenuEntry = {
    id: 'order',
    title: 'Order',
    icon: icon(Layers),
    within: [[c.front, c.forward, c.backward, c.toBack]],
  };
  const together = [
    ...(can && toGroup(editor, state).length > 1 ? [c.group] : []),
    ...(c.ungroup.enabled ? [c.ungroup] : []),
  ];
  const carry = [c.cut, c.copy, c.paste, c.double];
  const own = [
    ...(element?.texts.length ? [c.words] : []),
    ...(filesOf(element).length ? [c.rows] : []),
  ];
  const times = [c.arrive, c.leave, c.playPicked, c.still];
  // A video has a lot of its own, so its times stand together.
  const timing: MenuEntry[][] = film
    ? [
        [c.split, c.mute, c.removePiece, c.follow],
        [{ id: 'timing', title: 'Timing', icon: icon(Clock), within: [[c.fit], times] }],
      ]
    : [times];
  const forElement: MenuEntry[][] =
    state.cue === null
      ? [carry, [...own, ...together, order4], ...timing, [c.comment, c.ask], [c.remove]]
      : [
          carry,
          [
            offer('caption.words', 'Edit words', () => void editor.typeCue(state.cue!), {
              icon: icon(PencilLine),
              enabled: can,
            }),
          ],
          [c.comment, c.ask],
          [c.remove],
        ];
  const forScene: MenuEntry[][] = [
    [c.cut, c.copy, c.paste, c.duplicate],
    [
      c.rename,
      c.background,
      {
        id: 'scene.insert',
        title: 'Add',
        icon: icon(Plus),
        within: [[c.add], [c.mediaHere, c.shoot, c.caption]],
      },
      ...(c.hearHere.enabled ? [c.hearHere] : []),
    ],
    ...(film ? [[c.split, c.mute, c.fit]] : []),
    [
      {
        id: 'scene.order',
        title: 'Move, merge or leave out',
        icon: icon(ArrowRightToLine),
        within: [
          // What is first, last or alone cannot go everywhere.
          [...(index > 0 ? [c.earlier] : []), ...(hasNext(clip, index) ? [c.later] : [])],
          [...(hasNext(clip, index) ? [c.merge] : []), c.hide],
        ],
      },
      ...(index > 0
        ? [{ id: 'scene.begins', title: 'Transition', icon: icon(Blend), within: [begins] }]
        : []),
      c.saveFrame,
    ],
    [c.comment, c.ask],
    [c.removeScene],
  ];
  const forPage: MenuEntry[][] = [
    [c.undo, c.redo],
    [c.paste, c.add, c.media, c.shoot],
    [c.export, c.publish],
    [c.menu, c.sheet],
    [c.comment, c.ask, c.fromPage],
  ];
  const bar = {
    ...pick(c, ['words', 'rows', 'bold', 'split', 'mute', 'playPicked', 'comment', 'ask']),
    more: [
      carry,
      [...own, ...together, order4],
      ...(film ? [[c.follow, c.fit]] : []),
      times,
      [c.remove],
    ],
  };
  const forView = [c.storyboard, c.stage, c.script];
  const { commands, forSound, adding, record } = soundCommands(editor, state, views);
  const others: MenuEntry[][] = [
    [
      c.mediaHere,
      c.shoot,
      { id: 'insert.sound', title: 'Sound', icon: icon(Music), within: adding as Command[][] },
      c.caption,
    ],
    [c.add],
  ];
  const every = inOrder([
    ...(Object.values(c) as Command[]),
    ...inserts,
    ...charts,
    ...begins,
    ...changes,
    ...commands,
  ]);
  // While a suggestion is looked at, its keys are only for it: the same ones delete the scene otherwise.
  const taken = [r.accept, r.reject, r.nextSuggestion, r.suggestionBefore];
  const keysOf = ({ keys, alsoKeys = [] }: Command) => [keys, ...alsoKeys].filter(Boolean);
  const theirs = new Set(taken.flatMap(keysOf));
  const free =
    review.seen === null
      ? every
      : every.map((one) =>
          taken.some(({ id }) => id === one.id) || !keysOf(one).some((key) => theirs.has(key))
            ? one
            : { ...one, keys: '', alsoKeys: undefined },
        );
  return {
    /** What a delete takes away, which cutting does too. */
    remove,
    bar,
    inserts: { things: inserts, charts, others },
    firstOf: [inserts[0]!, c.mediaHere, c.shoot],
    /** What the bar at the top has. */
    top: {
      ...pick(c, ['undo', 'redo', 'undoClaude', 'ask', 'review', 'menu', 'sheet']),
      present: {
        ...c.watch,
        title: 'Present full screen',
        enabled: index >= 0,
        run: () => (playable ? watch(editor) : present(editor)),
      } as Command,
      steps: [
        [c.nextSuggestion, c.suggestionBefore, c.accept, c.reject],
        [c.flip, c.beside],
        [c.comment, c.fromPage],
      ] as MenuEntry[][],
      view: [[c.scenes, c.properties], ...(playable ? [[c.zoomIn, c.zoomOut, c.zoomFit]] : [])],
      exports: [
        [{ ...c.export, title: 'Export a video' }, c.exportAs, c.saveFrame],
        [c.publish],
      ] as MenuEntry[][],
    },
    commands: free,
    /** Their shared keys work in a field too, where the older ones mean something else. */
    typing: taken.map((one): Command => ({ ...one, alsoKeys: undefined, whileTyping: true })),
    forElement,
    forScene,
    forPage,
    forView,
    forSound: [carry, ...forSound],
    adding,
    record,
  };
}
