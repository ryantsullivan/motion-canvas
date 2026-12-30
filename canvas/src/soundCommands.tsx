// The commands of the sounds: adding them, and what a picked one can do.
import type { ReactNode } from 'react';
import { offer, type Command, type MenuEntry } from '@canvas/design';
import type { Editor, State } from './editor';
import { AudioLines, Mic, Music, Play, Trash2, Volume2, VolumeX, Zap } from './icons';
import { EFFECTS, isMusic, MUSIC, saidIn, type Cue } from './sounds';
import * as act from './soundActions';

export interface SoundViews {
  /** Speak the narration into the microphone, of the scene in the preview alone when `one` is true. */
  openRecorder: (one?: boolean) => void;
  /** The recorder is open. */
  speaking: boolean;
  /** Choose a sound file. */
  chooseRecording: () => void;
  /** Choose a file to play under the clip. */
  chooseMusic: () => void;
}

/** Speak what a narration says once more. */
export function recordAgain(editor: Editor, cue: Cue, views: Pick<SoundViews, 'openRecorder'>) {
  const { clip } = editor.getState();
  const one = clip.scenes.some(({ id, hidden }) => id === cue.scene && !hidden);
  if (one) editor.goToScene(cue.scene!);
  views.openRecorder(one);
}

export function soundCommands(editor: Editor, state: State, views: SoundViews) {
  const { clip, sound, hearing } = state;
  const can = editor.editable;
  /** Only a kit turns the AI voice on. Without it, there is no word of it. */
  const allowed = state.kit?.voice === true;
  const cue = clip.audio.find(({ id }) => id === sound);
  const here = act.atPlayhead(editor) !== null;
  const icon = (Icon: typeof Play): ReactNode => <Icon size={16} aria-hidden="true" />;
  const [bed, ...more] = clip.audio.filter(isMusic);
  const styled = bed && !more.length ? bed : undefined;
  const c = {
    hearing: {
      id: 'sound.hearing',
      title: 'Hear the sound',
      group: 'Play',
      keys: 'M',
      checked: hearing,
      keywords: ['mute', 'volume', 'silent', 'audio'],
      enabled: true,
      run: () => {
        editor.toggleHearing();
        editor.say(hearing ? 'The sound is off. Press M to hear it again.' : 'The sound is on.');
      },
    },
    record: {
      id: 'sound.record',
      title: 'Record narration',
      group: 'Sound',
      icon: icon(Mic),
      keys: 'Shift-R',
      keywords: ['narrate', 'voice', 'voice over', 'voiceover', 'microphone', 'speak', 'script'],
      enabled: can && clip.scenes.some((scene) => !scene.hidden),
      run: () => views.openRecorder(),
    },
    aiVoice: {
      id: 'sound.ai',
      title: 'Read the script with an AI voice',
      group: 'Sound',
      icon: icon(AudioLines),
      keys: '',
      keywords: [
        'narration',
        'narrate',
        'voice over',
        'voiceover',
        'speech',
        'generate',
        'text to speech',
      ],
      enabled: can && clip.scenes.some(({ id, hidden }) => !hidden && saidIn(clip, id).trim()),
      run: () => void editor.speech.start({ kind: 'voice', scenes: [] }),
    },
    file: {
      id: 'sound.file',
      title: 'Use a recording',
      group: 'Sound',
      icon: icon(AudioLines),
      keys: '',
      keywords: ['upload', 'import', 'mp3', 'wav', 'voice', 'audio'],
      enabled: can && here,
      run: views.chooseRecording,
    },
    musicFile: {
      id: 'sound.music.file',
      title: 'Use your own music',
      group: 'Sound',
      icon: icon(Music),
      keys: '',
      keywords: ['upload', 'import', 'mp3', 'wav', 'song', 'audio', 'file'],
      enabled: can && clip.scenes.length > 0,
      run: views.chooseMusic,
    },
    music: {
      id: 'sound.music',
      title: 'Add music',
      group: 'Sound',
      icon: icon(Music),
      keys: '',
      keywords: ['bed', 'song', 'tune', 'audio'],
      enabled: can && !styled && clip.scenes.length > 0,
      run: () => act.addMusic(editor, 'warm'),
    },
    play: {
      id: 'sound.play',
      title: 'Play from this sound',
      group: 'Sound',
      icon: icon(Play),
      keys: 'Shift-Space',
      enabled: !!cue && act.placeIn(editor, cue) !== null,
      run: () => act.playSound(editor),
    },
    mute: {
      id: 'sound.mute',
      title: cue?.muted ? 'Unmute this sound' : 'Mute this sound',
      group: 'Sound',
      icon: icon(cue?.muted ? Volume2 : VolumeX),
      keys: 'Shift-M',
      enabled: can && !!cue,
      run: () => cue && act.toggleMute(editor, [cue]),
    },
    sooner: {
      id: 'sound.sooner',
      title: 'This sound one frame sooner',
      group: 'Sound',
      keys: 'Alt-ArrowLeft',
      keywords: ['nudge', 'move', 'earlier'],
      enabled: can && !!cue,
      run: () => act.nudgeSound(editor, -1),
    },
    delayed: {
      id: 'sound.delayed',
      title: 'This sound one frame later',
      group: 'Sound',
      keys: 'Alt-ArrowRight',
      keywords: ['nudge', 'move', 'delay'],
      enabled: can && !!cue,
      run: () => act.nudgeSound(editor, 1),
    },
    remove: {
      id: 'sound.delete',
      title: 'Delete this sound',
      group: 'Sound',
      icon: icon(Trash2),
      keys: 'Delete',
      alsoKeys: ['Backspace'],
      keywords: ['remove'],
      enabled: can && !!cue,
      run: () => act.removeSound(editor),
    },
  } satisfies Record<string, Command>;
  const adding: MenuEntry[][] = [
    [
      {
        id: 'sound.styles',
        title: styled ? 'Change the music' : 'Music',
        icon: icon(Music),
        within: [
          MUSIC.map(([preset, name]) => ({
            ...offer(`sound.music.${preset}`, name, () => act.addMusic(editor, preset), {
              enabled: can,
            }),
            ...(styled
              ? { checked: styled.kind === 'music' && (styled.preset ?? 'warm') === preset }
              : {}),
          })),
          [{ ...c.musicFile, title: 'From a file' }],
        ],
      },
      {
        id: 'sound.effects',
        title: 'Effect at the playhead',
        icon: icon(Zap),
        within: [
          EFFECTS.map(([preset, name]) =>
            offer(`sound.effect.${preset}`, name, () => act.addEffect(editor, preset), {
              enabled: can && here,
            }),
          ),
        ],
      },
    ],
    [c.record, c.file, ...(allowed ? [c.aiVoice] : [])],
  ];
  const forSound: MenuEntry[][] = [
    [c.play, c.mute],
    cue?.kind === 'narration'
      ? [
          offer('sound.again', 'Record again', () => recordAgain(editor, cue, views), {
            icon: icon(Mic),
            enabled: can,
          }),
        ]
      : [],
    [c.remove],
  ];
  const commands = (Object.values(c) as Command[]).filter((it) => it !== c.aiVoice || allowed);
  return { commands, adding, forSound, record: c.record };
}
