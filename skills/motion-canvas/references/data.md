# Numbers, charts and diagrams

A number in a clip comes from a row in its `data/` folder. The person can then change it in one place, and
everything that shows it changes with it. Never type a figure into a scene's code that a row has.

## Rows

`bind_data` writes them: `{path, file: "days.csv", csv: "month,days\nJanuary,14\n…"}`. The first line names
the columns, and the first column names the rows. Write numbers as they should show, `$1,200` or `12%`, and
the charts write them the same way. `json` takes a list of objects, and `from` copies a file of the project.
Use `set` to change single cells.

**From a workbook.** When the numbers are in a sheet-canvas workbook, publish the range there, then copy it
with `from: "<name>.sheet/publish/<range>.json"`. The clip keeps its copy. When the workbook has newer
numbers, `check` says so and the person sees a button for it. Copy them again only when they agree.

Take the numbers from what the person gave you. When you need one that they did not give, say which rows
are stand-ins.

## Charts

The same call puts a chart on a scene that has code: add `scene`, `chart` and `props`. It writes the
element, its import and its entrance. You can write one yourself too:

```tsx
import { BarChart } from '@chart';

<BarChart data-dc-id="days" rows="days.csv" pick="October" />;
```

`rows` is the file's name, as plain words in quotes. `label` and `value` name columns, and are the first
one with words and the first one with numbers when missing. In a file with numbers alone the first column
has the names, so say `value` there.

| What the scene says                   | Use                                                             |
| ------------------------------------- | --------------------------------------------------------------- |
| One thing is larger than the others   | `BarChart`. Long names go beside the bars by themselves.        |
| What a total is made of, over time    | `BarChart` with a list in `value` and `stacked`, or `AreaChart` |
| It rose, fell or turned               | `LineChart`, with one to four columns in `value`                |
| How one total became another          | `Waterfall`, with the rows that are totals in `totals`          |
| A share of a whole, two to five parts | `Donut`                                                         |
| One number                            | `CountUp`, with `row`, and words `before` and `after`           |
| Three or four numbers side by side    | `ValueStrip`                                                    |
| The exact values matter               | `DataTable`, with at most six rows and four columns             |

- **Place it** with `x`, `y`, `width`, `height` and `size`, the size of its words. The defaults leave room for
  a title on a 16:9 frame. On another shape, `bind_data` gives a new chart a place that fits, and in code of your
  own you give all of them.
- **A `CountUp` is a line of text and has no box.** `x` is its middle, or its left or right end with `anchor` `start` or
  `end`. `y` is the line that it stands on, `size` the size of its letters, and `fill` its color.
- **Point one thing out** with `pick`: the row or the column that the title is about. The kit decides how it
  stands out. Do not color bars yourself. When the person asks for another color, give the chart `color`.
- **One chart in a scene**, and one message in its title. The title says what the chart shows, with the number
  in it: `The approval takes 9 of 15 days`.
- `rowsOf('days.csv')` gives the rows to draw something of your own.

## Its movement

A chart has one track, by its id. The preset `build` brings it part by part, and `stagger` is the time from
one bar, line or slice to the next. Bars grow, lines draw themselves, and numbers count with them.

```json
"days": {
  "enter": { "at": 0.5, "dur": 0.7, "preset": "build", "stagger": 0.3 },
  "--state": [[4, 0], [5, 1, "in-out"]],
  "--pick": [[0, "January"], [3, "October"]]
}
```

- **Before and after is a morph, and not two charts.** Give `states`, such as
  `states={[{ rows: 'today.csv' }, { rows: 'trial.csv' }]}`, with the same rows in the same order, and move
  `--state` from 0 to 1. A state can also have another `value`. The scale stays, so the change is honest.
- Leave a second between the last bar and the morph, so that the first state is read.
- `--pick` moves the highlight while the story goes on.

## Diagrams

`place_diagram` puts a diagram of another canvas on a scene: `from` an SVG file, such as one in
`<doc>.canvas/diagrams/`, or `embed` for a view of another canvas. It takes the clip's colors, its boxes come
in order, and each connector draws itself just before the box that it leads to. It answers with its parts,
their ids and where each is.

- `pick` makes the other parts step back.
- `focus` moves the camera: `[{ "part": "approve", "at": 3 }, { "at": 5 }]` goes to that box and back to the
  whole. Go to one or two boxes, not to all of them.

## Before you hand it over

Run `check`. It finds numbers in titles, in the script and in the captions that are in no row and do not
follow from one, as a total, a share or a change would. Fix the number, or add the row that it is from. When
a number is right and has no row, such as a date or a target, leave it and tell the person.
