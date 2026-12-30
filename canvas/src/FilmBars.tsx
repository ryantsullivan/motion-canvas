import { Tooltip } from '@canvas/design';
import type { PointerEvent, ReactNode } from 'react';
import type { Track } from './clip';
import { Strip } from './Strip';
import { endOf, movePiece, piecesOf, trimPiece, type Piece } from './films';
import { VolumeX } from './icons';
import type { Item } from './studio';
import { clock, presence } from './timing';

const percent = (part: number) => `${part * 100}%`;

/** The pieces of a video in a row of the timeline: drag one to move it, and its edges to trim it. */
export function FilmBars({
  track,
  length,
  media,
  picked,
  claude,
  pull,
  pick,
}: {
  track: Track;
  /** How long the scene is. */
  length: number;
  media: Item[];
  /** The piece that is picked, when this video is. */
  picked: number | null;
  claude: true | undefined;
  /** Follow a drag of what is at `grabbed`. `change` gives the track when it is `by` seconds later. */
  pull: (
    e: PointerEvent,
    grabbed: number,
    change: (by: number) => Track,
    press?: () => void,
  ) => void;
  pick: (e: PointerEvent, piece: number) => void;
}): ReactNode {
  const pieces = piecesOf(track);
  const { enter, exit } = presence(track, length);
  const withPieces = (film: readonly Piece[]): Track => ({ ...track, film });
  return (
    <>
      {pieces.map((piece, index) => {
        const { at, src, muted } = piece;
        const end = Math.min(endOf(piece), length);
        if (at >= length) return null;
        const file = media.find((item) => item.file === src);
        const trim = (e: PointerEvent, side: 'start' | 'end') =>
          pull(e, side === 'start' ? at : end, (by) =>
            withPieces(
              trimPiece(pieces, index, side, (side === 'start' ? at : end) + by, file?.seconds),
            ),
          );
        const name = src.split('/').at(-1)!;
        return (
          <Tooltip
            // Not its time, or it would be another one while it is dragged.
            key={index}
            content={`${name}, from ${clock(piece.in ?? 0)} to ${clock(piece.out)}`}
            side="top"
          >
            <div
              className="mc-bar mc-piece"
              data-piece={index}
              data-on={picked === index || undefined}
              data-silent={muted || undefined}
              data-claude={claude}
              style={{ left: percent(at / length), width: percent((end - at) / length) }}
              onPointerDown={(e) => {
                if (e.button === 0 && !(e.shiftKey || e.metaKey || e.ctrlKey)) pick(e, index);
                pull(
                  e,
                  at,
                  (by) => withPieces(movePiece(pieces, index, at + by, length)),
                  () => (e.shiftKey || e.metaKey || e.ctrlKey) && pick(e, index),
                );
              }}
            >
              <Strip src={src} from={piece.in ?? 0} to={piece.out} />
              {muted && <VolumeX size={12} aria-hidden="true" />}
              <span className="mc-piece-name">{name}</span>
              <span className="mc-edge" data-side="start" onPointerDown={(e) => trim(e, 'start')} />
              <span className="mc-edge" data-side="end" onPointerDown={(e) => trim(e, 'end')} />
            </div>
          </Tooltip>
        );
      })}
      {enter && (
        <span
          className="mc-ramp mc-over-film"
          data-side="in"
          style={{ left: percent(enter.at / length), width: percent(enter.dur / length) }}
        />
      )}
      {exit && (
        <span
          className="mc-ramp mc-over-film"
          data-side="out"
          style={{ left: percent(exit.at / length), width: percent(exit.dur / length) }}
        />
      )}
    </>
  );
}
