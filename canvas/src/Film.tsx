import { Button, PropertyGroup, PropertyRow, Select, Switch, Tooltip } from '@canvas/design';
import { NumberField } from './Fields';
import { changePiece, filmed, fitScene, lastsUntil, mute, split } from './filming';
import {
  PLACES,
  SHORTEST,
  boxOf,
  gainOf,
  movePiece,
  percentOf,
  trimPiece,
  type Piece,
} from './films';
import { useEditor } from './hooks';
import { Film as FilmIcon, Scissors } from './icons';
import type { Edit, Element, Setting } from './studio';
import { inSeconds } from './timing';

const plain = (setting: Setting | undefined) =>
  setting && 'value' in setting ? setting.value : undefined;

/** Which part of a picture that is cut off shows, as SVG says it. */
const SIDES_OF: Record<string, string> = {
  start: 'xMinYMin',
  middle: 'xMidYMid',
  end: 'xMaxYMax',
};

/** Where a video or a photo is on the frame, and whether all of it shows. */
export function PlaceGroup({ element }: { element: Element }) {
  const [editor, state] = useEditor();
  const { clip, scene, media } = state;
  if (scene === null) return null;
  const film = element.name === 'Film';
  const [src] = (editor.trackOf(element.id)?.film ?? []).map((piece) => piece.src);
  const item = media.find(({ file }) => file === src);
  const now = ['x', 'y', 'width', 'height'].map((name) => {
    const setting = element.props[name];
    return setting === undefined && (name === 'x' || name === 'y') ? 0 : plain(setting);
  });
  // The photo's own shape is not in the code, so the shape it is drawn in stands for it.
  const drawn = Number(now[2]) / Number(now[3]);
  const shape =
    item?.width && item.height ? item.width / item.height : drawn > 0 ? drawn : undefined;
  const same = (place: string) => {
    const { x, y, width, height } = boxOf(place, clip, shape);
    return [x, y, width, height].every((n, i) => Math.abs(n - Number(now[i])) < 2);
  };
  const place = PLACES.find(([name]) => same(name))?.[0] ?? 'own';
  const fit = plain(element.props[film ? 'fit' : 'preserveAspectRatio']);
  const whole = film ? fit === 'contain' : !String(fit ?? '').endsWith('slice');
  const cut = film ? undefined : String(fit).split(' ')[0];
  const side =
    (film
      ? (plain(element.props.align) as string | undefined)
      : Object.keys(SIDES_OF).find((name) => SIDES_OF[name] === cut)) ?? 'middle';
  const set = (props: Record<string, unknown>) =>
    void editor.edit(
      scene,
      Object.entries(props).map(([name, value]): Edit => ({
        op: 'setProp',
        id: element.id,
        name,
        value,
      })),
    );
  return (
    <PropertyGroup label="On the frame">
      <PropertyRow label="Where">
        <Select
          label="Where it is"
          value={place}
          options={place === 'own' ? [['own', 'A place of its own'], ...PLACES] : PLACES}
          disabled={!editor.editable}
          onChange={(to) => to !== 'own' && set({ ...boxOf(to, clip, shape) })}
        />
      </PropertyRow>
      <PropertyRow label="Fit">
        <Select
          label="How it fits"
          value={whole ? 'whole' : 'fill'}
          options={[
            ['fill', 'Fill the frame'],
            ['whole', 'Show all of it'],
          ]}
          disabled={!editor.editable}
          onChange={(to) =>
            set(
              film
                ? { fit: to === 'whole' ? 'contain' : null }
                : {
                    preserveAspectRatio: `${SIDES_OF.middle} ${to === 'whole' ? 'meet' : 'slice'}`,
                  },
            )
          }
        />
      </PropertyRow>
      {!whole && (
        <PropertyRow label="Shows">
          <Select
            label="Which part shows"
            value={side}
            options={[
              ['middle', 'The middle'],
              ['start', 'The left or the top'],
              ['end', 'The right or the bottom'],
            ]}
            disabled={!editor.editable}
            onChange={(to) =>
              set(
                film
                  ? { align: to === 'middle' ? null : to }
                  : { preserveAspectRatio: `${SIDES_OF[to]} slice` },
              )
            }
          />
        </PropertyRow>
      )}
    </PropertyGroup>
  );
}

/** The part of the video that is picked: when it plays, which part of the file it is, and its sound. */
export function FilmGroup() {
  const [editor, state] = useEditor();
  const { clip, scene, media, mix } = state;
  const film = filmed(editor, state);
  if (!film) return null;
  const { pieces, index } = film;
  const length = clip.scenes.find((s) => s.id === scene)?.seconds ?? 1;
  const off = !editor.editable;
  const piece = index === null ? undefined : pieces[index];
  const next = index === null ? undefined : pieces[index + 1];
  // The engine names the sound of a part by where it is (`footage.rs`).
  const unheard = mix.problems.find(({ cue }) => cue === `film-${scene}-${film.id}-${index}`);
  const item = media.find(({ file }) => file === piece?.src);
  const set = (next: readonly Piece[]) =>
    void editor.setTrack(film.id, { ...film.track, film: next });
  const until = lastsUntil(film);
  return (
    <PropertyGroup
      label={
        pieces.length > 1 && index !== null
          ? `Video, part ${index + 1} of ${pieces.length}`
          : 'Video'
      }
    >
      {piece && index !== null ? (
        <>
          <PropertyRow label="File">
            <Tooltip content={piece.src} side="left">
              <span className="mc-fact mc-cut-off">{piece.src.split('/').at(-1)}</span>
            </Tooltip>
          </PropertyRow>
          <PropertyRow label="Starts">
            <NumberField
              label="Video: starts at"
              unit="s"
              step={0.1}
              min={0}
              value={piece.at}
              disabled={off}
              onChange={(at) => set(movePiece(pieces, index, at, length))}
            />
          </PropertyRow>
          <PropertyRow label="From">
            <NumberField
              label="Video: from this time in the file"
              unit="s"
              step={0.1}
              // Not so early that it would go on into the next part.
              min={next ? Math.max(0, piece.out - (next.at - piece.at)) : 0}
              max={piece.out - SHORTEST}
              value={piece.in ?? 0}
              disabled={off}
              onChange={(from) => changePiece(editor, (piece) => ({ ...piece, in: from }))}
            />
          </PropertyRow>
          <PropertyRow label="To">
            <NumberField
              label="Video: to this time in the file"
              unit="s"
              step={0.1}
              min={(piece.in ?? 0) + SHORTEST}
              max={item?.seconds}
              value={piece.out}
              disabled={off}
              onChange={(to) =>
                set(trimPiece(pieces, index, 'end', piece.at + to - (piece.in ?? 0), item?.seconds))
              }
            />
          </PropertyRow>
          {item?.sound === true ? (
            <>
              <PropertyRow label="Sound">
                <Switch
                  label="Sound of the video"
                  checked={!piece.muted}
                  disabled={off}
                  onChange={() => mute(editor)}
                />
              </PropertyRow>
              {!piece.muted && (
                <PropertyRow label="Volume">
                  <NumberField
                    label="Volume of the video"
                    unit="%"
                    step={5}
                    min={0}
                    max={398}
                    value={percentOf(piece.gain)}
                    disabled={off}
                    onChange={(percent) =>
                      changePiece(editor, (piece) => ({ ...piece, gain: gainOf(percent) }))
                    }
                  />
                </PropertyRow>
              )}
              {unheard && <p className="mc-hint">{unheard.message}</p>}
            </>
          ) : (
            item && <p className="mc-hint">This video has no sound.</p>
          )}
        </>
      ) : (
        <p className="mc-hint">Pick a part of the video on the timeline to change it.</p>
      )}
      <div className="mc-row-of-buttons">
        <Button size="sm" disabled={off} onClick={() => split(editor)}>
          <Scissors size={14} aria-hidden="true" />
          Split
        </Button>
        {Math.abs(until - length) > 0.02 && (
          <Button size="sm" disabled={off} onClick={() => fitScene(editor)}>
            <FilmIcon size={14} aria-hidden="true" />
            Make the scene {inSeconds(Math.round(until * 10) / 10)}
          </Button>
        )}
      </div>
    </PropertyGroup>
  );
}
