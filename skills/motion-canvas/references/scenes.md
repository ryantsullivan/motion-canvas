# Writing a scene

## The code

A scene is one React component that draws SVG in the pixels of the frame: 1920 by 1080 for `16:9`, 1080
by 1920 for `9:16`, 1080 by 1080 for `1:1` and 1080 by 1350 for `4:5`.

```tsx
import { color, font } from '@kit';

const MONTHS = [
  { name: 'January', days: 14 },
  { name: 'April', days: 16 },
];
/** Pixels for a day. */
const TALL = 30;

export default function ByMonth() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text data-dc-id="title" x={160} y={190} fontSize={80} fontWeight={600} fill={color.text}>
        It has not improved all year
      </text>
      {MONTHS.map(({ name, days }, i) => (
        <g key={name}>
          <rect
            data-dc-id="bar"
            x={220 + i * 400}
            y={880 - days * TALL}
            width={240}
            height={days * TALL}
            fill={color.accent}
          />
          <text x={340 + i * 400} y={950} fontSize={36} textAnchor="middle" fill={color.textMuted}>
            {name}
          </text>
        </g>
      ))}
    </g>
  );
}
```

- **It imports only** `react`, `@kit`, `@motion`, `@chart`, rows from `../data/`, drawings from `../parts/`, and pictures from the clip's own `../media/`, such as
  `import photo from '../media/office.jpg'` for an `<image href={photo} … />`.
- **`@kit` has the look**: `color` (such as `canvas`, `surface`, `text`, `textMuted`, `accent`,
  `accentSoft`, `border`), `chart` (a list, for series), `font` (`sans`, `serif`, `mono`) and `theme`.
  `open_clip` answers with the names this clip has. Write no other color or font into a scene, so that another
  brand works by itself. A clip without a brand kit can have colors of its own: see below.
- **Everything that moves has a `data-dc-id`** that says what it is: `title`, `last-bar`. The person sees
  it as "Title" and "Last bar" on the timeline. Elements in a loop share one id, and `stagger` starts them
  one after another.
- **Words are plain text** right inside a `<text>`, so that the person can type over them. SVG does not
  break lines: a further line of the same text is `<tspan x={160} dy="1.2em">` with the `x` of its `<text>`, and
  what moves by itself is a `<text>` of its own. When the person set a width, the `<text>` has `data-wrap`, and lines
  that were only broken for it have `data-soft="true"`: keep both when you change the words. Check with `look` that no line runs off the frame.
- **A video is a `Film`** from `@motion`, a box on the frame with an id: `<Film data-dc-id="tour" x={960} y={0}
width={960} height={1080} />`. Its track says what plays: `"film": [{ "src": "media/tour.mp4", "at": 0, "in": 2,
"out": 6 }]`, with `at` in the scene and `in` and `out` in the file. Several pieces are a cut. `muted` takes
  the sound of one away. Make the scene as long as the last piece lasts, or shorter.
- **What several scenes show is drawn once**, with `write_part`: `import Loaf from '../parts/loaf'`, then
  `<g data-dc-id="loaf" transform="translate(900 500)"><Loaf size={200} /></g>`. A part draws around its own middle
  and takes what differs as props (`open`, `burnt`, `size`). It has no words and no ids, so the `<g>` around it is what
  moves. What opens or turns inside it is a prop, which a scene can read from a track with `useValue`.
- **Numbers come from rows**, and `@chart` draws them: see `data.md`. What you draw yourself, as here, has its
  data in a list at the top, and sizes that are worked out from it.
- **No HTML**, no CSS animation, no `<animate>`, no `Math.random`, no clock and no timers. A frame is the
  same each time it is drawn.

## The timing

Timing goes in `timeline`, by element id, in seconds from the start of the scene:

```json
{
  "version": 1,
  "tracks": {
    "title": { "enter": { "at": 0.1, "dur": 0.5, "preset": "rise" } },
    "bar": { "enter": { "at": 0.7, "dur": 0.6, "preset": "grow-up", "stagger": 0.15 } },
    "number": {
      "--days": [
        [0.4, 0],
        [2.2, 15, "out"]
      ]
    }
  }
}
```

- `enter` and `exit` take the presets `fade`, `rise`, `drop`, `slide-left`, `slide-right`, `scale`,
  `grow-up`, `grow-right`, `draw` and `cut`, and `build` for a chart or a diagram.
- Keyframes are `[time, value]` or `[time, value, ease]`, for `x`, `y`, `scale`, `rotate`, `opacity`,
  `draw`, `blur`, `fill`, `stroke`, or a property of your own that starts with `--`. `x` and `y` are how
  far it is from where the code puts it.
- **A number that counts up** reads its property, in a component of its own inside the text:

  ```tsx
  import { useValue } from '@motion';

  function Count() {
    return <>{Math.round(useValue('number', '--days', 0))}</>;
  }
  // <text data-dc-id="number" …><Count /></text>
  ```

- `camera` has keyframes for `x` and `y`, the point in the middle of the frame, `zoom` and `rotate`. An
  element with `data-fixed` stays where it is.

## What makes a scene clear

- **One idea in each scene.** If it needs an "and", it is two scenes.
- **Say the point, then show it.** The title is a sentence that claims something, not a topic.
- **Large and few.** Titles from 72 pixels, everything else from 32, at most about twelve words on the
  frame besides labels. Keep 120 pixels free at every edge, and line things up on one left edge.
- **One thing in the accent color**: the bar, the number or the word that carries the point.
- **Movement leads the eye.** Things arrive in the order they are said, and nothing moves without a
  reason. Entrances take 0.4 to 0.7 seconds, with 0.1 to 0.2 between copies.
- **Leave time to read.** About three words a second, plus a second at the end in which nothing moves.
- **Fill the frame.** A scene with everything in one corner looks unfinished. Balance it, or make the main
  thing larger.

## What makes it worth watching

A clip that only fades words and charts in is a slide show. Before you write a scene, say what happens in it.

- **Things act.** Show the event and not its result: the loaf jumps off the shelf, the lid opens, the bin takes
  it. A jump is `x` with `linear`, and `y` that goes up with `out` and down with `in`, with some `rotate`. Turn,
  squash or open the part that would do so.
- **Draw the subject**, with a second tone for shade and one or two details, large enough to matter. Draw what more
  than one scene shows as a part, before the scenes, so that it looks the same in all of them.
- **Give it colors of its own** when there is no brand kit, with `colors` in `new_clip` or `edit_clip`: a ground that
  belongs to the subject and is seldom white, dark or warm words on it, one strong accent, and a color and its shade
  for each thing you draw (`crust`, `crustShade`, `night`). Scenes use them by name, as `color.crust`.
- **Count in things.** When a number is small enough to draw, about 200 at most, draw that many of them, let
  some go, and count beside it. A chart can be stacks of the thing itself, with its rows from `../data/`.
  Every copy is drawn again for every frame, so give a small one three or four shapes and no face, or an export takes
  minutes. Where the camera is near, draw only the copies in the frame. `check` says when a scene is slow.
- **People are one part** with props for how they sit or stand, how they feel and what they look like. A round head, a
  soft body, arms and legs as thick lines with round ends, two eyes and a mouth are enough: the pose and the mouth
  tell the mood. Let them differ in hair, skin, clothes and age, as people do.
- **Nothing passes over the words.** `check` does not see that, so `look` at the moments at which something moves
  near them.
- **Carry something over.** Let a clock, a shelf or the things on it stay in place from one scene to the next
  and change there. When the story turns, change the ground color too. The next scene can open in a
  circle from the thing that causes the turn: `"begins": { "with": "circle", "seconds": 0.7, "x": 1200, "y": 400 }`.
- **No dead time.** After a scene has landed, keep it still for as long as its words need and a second at most
  beyond that. When it is longer, make it shorter or let one more thing happen. An empty frame at the start of a scene is
  dead time too: have something there from the first frame.
