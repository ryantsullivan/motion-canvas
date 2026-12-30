// The numbers behind a chart, to change in place, and what needs a look before the clip is shown.
import { useEffect, useRef, useState } from 'react';
import {
  Button,
  ColorField,
  Menu,
  MenuItem,
  PropertyGroup,
  PropertyRow,
  Select,
  IconButton,
} from '@canvas/design';
import { KINDS_OF_CHART, drawnAs } from './adding';
import type { Clip } from './clip';
import { WordsField } from './Fields';
import { useEditor } from './hooks';
import { kitColors, paint, swatchOf, workedOut } from './looks';
import { MoreHorizontal, Plus, TriangleAlert } from './icons';
import {
  cellsOf,
  filesOf,
  isChart,
  pasted,
  readRows,
  type Finding,
  type RowChange,
  type RowsRead,
} from './rows';
import type { Editor } from './editor';
import type { Element } from './studio';
import { spans } from './timing';

/** The most rows in the grid, which is made for the few that a chart shows. */
const MOST = 200;

/** Read a file of rows again whenever it changes. The last one that could be read stays meanwhile. */
function useRows(file: string): { read: RowsRead | null; problem: string | null } {
  const [, { clip }] = useEditor();
  const text = clip.rows[`data/${file}`];
  const [state, setState] = useState<{ read: RowsRead | null; problem: string | null }>({
    read: null,
    problem: null,
  });
  useEffect(() => {
    if (text === undefined)
      return setState({ read: null, problem: `There are no rows ${file} in the clip.` });
    let on = true;
    readRows(file, text).then(
      (read) => on && setState({ read, problem: null }),
      (error: Error) => on && setState((was) => ({ ...was, problem: error.message })),
    );
    return () => void (on = false);
  }, [file, text]);
  return state;
}

function Grid({ file }: { file: string }) {
  const [editor] = useEditor();
  const { read, problem } = useRows(file);
  const off = !editor.editable || !file.endsWith('.csv');
  const grid = useRef<HTMLTableSectionElement>(null);
  const adder = useRef<HTMLButtonElement>(null);
  /** The row that was just asked for. It is typed into at once. */
  const asked = useRef<number | null>(null);
  /** What was typed in a cell goes, as something is pasted over it. */
  const over = useRef(false);
  const count = read?.cells.length;
  useEffect(() => {
    const row = asked.current;
    asked.current = null;
    if (row === null) return;
    // A menu that closes gives the keys back to its button first.
    const later = setTimeout(() => {
      const cell = grid.current?.querySelector<HTMLInputElement>(`[data-cell="${row},0"] input`);
      cell?.focus();
      cell?.select();
    }, 50);
    return () => clearTimeout(later);
  }, [count]);
  if (!read) return problem ? <p className="mc-hint">{problem}</p> : null;
  const change = (...changes: RowChange[]) => void editor.changeRows(file, read, changes);
  const addRow = (after: number | null) => {
    asked.current = after === null ? 0 : after + 1;
    void editor.changeRows(file, read, [{ op: 'addRow', after }]).then((done) => {
      if (!done) asked.current = null;
    });
  };
  const onCell = (row: number, column: number, text: string) => {
    if (over.current) return;
    change({ op: 'set', row, column, text });
    if (columns[column]!.type === 'number' && text.trim() && !/\d/.test(text))
      editor.say(`“${text.trim()}” is not a number, so the chart cannot show it.`);
  };
  const { cells, columns, source } = read;
  /** Give a column another name, here and where charts name it. */
  const onName = (was: string, to: string, column: number, seen: RowsRead) => {
    if (over.current || was === to || columns.some(({ name }) => name === to)) return;
    void editor.changeRows(
      file,
      seen,
      [{ op: 'set', row: null, column, text: to }],
      new Map([[was, to]]),
    );
  };
  return (
    <>
      {problem && <p className="mc-hint">{problem}</p>}
      {read.newer !== undefined && (
        <div className="mc-newer" role="status">
          <p>The workbook has newer numbers than this clip.</p>
          <Button
            size="sm"
            disabled={!editor.editable}
            onClick={() => editor.setRows(file, read.newer!)}
          >
            Update the numbers
          </Button>
        </div>
      )}
      <div
        className="mc-grid"
        onPaste={(e) => {
          const at = (e.target as HTMLElement).closest<HTMLElement>('[data-cell]')?.dataset.cell;
          const given = cellsOf(
            e.clipboardData.getData('text/plain'),
            /<table\b/i.test(e.clipboardData.getData('text/html')),
          );
          // One cell is words for the field that has the keys.
          if (off || !at || (given.length < 2 && given[0]!.length < 2)) return;
          e.preventDefault();
          over.current = true;
          (e.target as HTMLElement).blur();
          over.current = false;
          const [row, column] = at.split(',').map(Number) as [number, number];
          const grid = e.currentTarget;
          void editor
            .pasteRows(file, read, pasted(read, row < 0 ? null : row, column, given))
            // The keys stay in the cell, so that Tab goes on from there.
            .then(() => {
              if (document.activeElement === document.body)
                grid.querySelector<HTMLElement>(`[data-cell="${at}"] input`)?.focus();
            });
        }}
        role="region"
        aria-label={`Rows of ${file}`}
        tabIndex={-1}
      >
        <table>
          <thead>
            <tr>
              {columns.map((column, n) => (
                <th key={n} scope="col" data-type={column.type} data-cell={`-1,${n}`}>
                  {off ? (
                    column.name
                  ) : (
                    <WordsField
                      whole
                      label={`Name of column ${n + 1}`}
                      value={column.name}
                      needed
                      onChange={(text) => onName(column.name, text.trim(), n, read)}
                    />
                  )}
                </th>
              ))}
              {!off && <td />}
            </tr>
          </thead>
          <tbody
            ref={grid}
            onKeyDown={(e) => {
              if (!(e.target instanceof HTMLInputElement)) return;
              const all = [...grid.current!.querySelectorAll<HTMLInputElement>('input')];
              if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
                // The menu of the row, which Tab passes by.
                e.preventDefault();
                const more = e.target.closest('tr')!.querySelector('button');
                more?.focus();
                more?.dispatchEvent(
                  new KeyboardEvent('keydown', {
                    key: 'ArrowDown',
                    bubbles: true,
                    cancelable: true,
                  }),
                );
                return;
              }
              // As in a spreadsheet, Tab goes on to the next cell and Enter to the one below. From the last
              // cell, Tab leaves the rows. From the last row, Enter goes to what adds one, so that pressing it
              // once more goes on, and nobody gets an empty row on the chart by it.
              if (e.key === 'Tab') {
                const to = all[all.indexOf(e.target) + (e.shiftKey ? -1 : 1)];
                if (!to) return;
                e.preventDefault();
                to.focus();
                to.select();
                return;
              }
              if (e.key !== 'Enter') return;
              const next = all[all.indexOf(e.target) + (e.shiftKey ? -1 : 1) * columns.length];
              if (next) {
                next.focus();
                next.select();
              } else if (!e.shiftKey) {
                e.preventDefault();
                // A key that is held stays in the last row.
                (e.repeat ? e.target : adder.current)?.focus();
              }
            }}
          >
            {cells.slice(0, MOST).map((row, r) => (
              <tr key={r}>
                {columns.map(({ name, type }, c) => (
                  <td key={c} data-type={type} data-cell={`${r},${c}`}>
                    {off ? (
                      row[c]
                    ) : (
                      <WordsField
                        whole
                        label={`${name}, ${c > 0 && row[0] ? row[0] : `row ${r + 1}`}`}
                        value={row[c] ?? ''}
                        onChange={(text) => onCell(r, c, text)}
                      />
                    )}
                  </td>
                ))}
                {!off && (
                  <td>
                    <Menu
                      label={`Row ${r + 1}`}
                      align="end"
                      trigger={
                        <IconButton label={`More for row ${r + 1}`} size="sm">
                          <MoreHorizontal size={14} aria-hidden="true" />
                        </IconButton>
                      }
                    >
                      <MenuItem onSelect={() => addRow(r)}>Add a row below</MenuItem>
                      <MenuItem
                        disabled={cells.length < 2}
                        onSelect={() => change({ op: 'removeRow', row: r })}
                      >
                        Delete row
                      </MenuItem>
                    </Menu>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {cells.length > MOST && (
        <p className="mc-hint">
          These are the first {MOST} of {cells.length} rows.
        </p>
      )}
      {!off && (
        <div>
          <Button
            ref={adder}
            // The Enter that led here is still held.
            onKeyDown={(e) => e.repeat && e.preventDefault()}
            size="sm"
            onClick={() => addRow(cells.length ? cells.length - 1 : null)}
          >
            <Plus size={14} aria-hidden="true" />
            Add a row
          </Button>
        </div>
      )}
      {source && (
        <p className="mc-hint">
          {read.lost
            ? `Copied from a workbook: ${read.lost}.`
            : `Copied from ${source.range} of ${source.workbook}. Change the numbers there, or ask the AI.`}
        </p>
      )}
      {!source && !file.endsWith('.csv') && (
        <p className="mc-hint">These rows are in a JSON file. Ask the AI to change them.</p>
      )}
    </>
  );
}

/** Which of its rows the chart points out. */
function Pick({ id, element, file }: { id: string; element: Element; file: string }) {
  const [editor, { scene }] = useEditor();
  const { read } = useRows(file);
  const prop = (name: string) => element.props[name];
  const plain = (name: string) => {
    const has = prop(name);
    return has && 'value' in has ? has.value : undefined;
  };
  const pick = plain('pick');
  // One that code works out, or that is a list, is for Claude.
  if (!read || scene === null || (prop('pick') && typeof pick !== 'string')) return null;
  const label = plain('label');
  const found = read.columns.findIndex((c) =>
    typeof label === 'string' ? c.name === label : c.type === 'text',
  );
  const names = read.cells.map((row) => row[Math.max(0, found)] ?? '').filter(Boolean);
  const value = plain('value');
  const series = Array.isArray(value) ? value.filter((v) => typeof v === 'string') : [];
  const all = [...new Set([...names, ...series, ...(typeof pick === 'string' ? [pick] : [])])];
  return (
    <PropertyRow label="Points out">
      <Select
        label="Points out"
        value={typeof pick === 'string' ? `=${pick}` : 'none'}
        options={[['none', 'Nothing'], ...all.map((name): [string, string] => [`=${name}`, name])]}
        disabled={!editor.editable}
        onChange={(to) =>
          void editor.editPicked([
            { op: 'setProp', id, name: 'pick', value: to === 'none' ? null : to.slice(1) },
          ])
        }
      />
    </PropertyRow>
  );
}

/** What kind of chart it is, and its color. */
function ChartLook({ element, file }: { element: Element; file: string | undefined }) {
  const [editor, { kit }] = useEditor();
  const { read } = useRows(file ?? '');
  const own = element.props.color;
  const numbers = read?.cells.flat().filter((cell) => /^\s*[-−(]/.test(cell) && /\d/.test(cell));
  // A ring has a few parts of a whole.
  const ring = !!read && read.cells.length <= 6 && !numbers?.length;
  const kinds = KINDS_OF_CHART.filter(
    ([name]) => name === element.name || name !== 'Donut' || ring,
  );
  return (
    <PropertyGroup label="Look">
      {kinds.some(([name]) => name === element.name) && element.direct && (
        <PropertyRow label="Kind">
          <Select
            label="Kind of chart"
            value={element.name}
            options={kinds}
            // What a spread gives it would be lost with its tag.
            disabled={!editor.editable || !file || element.spread}
            onChange={(name) => void drawnAs(editor, element, name)}
          />
        </PropertyRow>
      )}
      {element.name !== 'CountUp' && (
        <PropertyRow label="Color">
          <ColorField
            label="Color of the chart"
            value={swatchOf(own, kit, 'color.accent')}
            options={kitColors(kit)}
            other
            disabled={!editor.editable || workedOut(element, 'color')}
            onChange={(to) => paint(editor, 'color', to)}
          />
        </PropertyRow>
      )}
      {element.name === 'CountUp' && (
        <PropertyRow label="Color">
          <ColorField
            label="Color of the number"
            value={swatchOf(element.props.fill, kit, 'color.text')}
            options={kitColors(kit)}
            other
            disabled={!editor.editable || workedOut(element, 'fill')}
            onChange={(to) => paint(editor, 'fill', to)}
          />
        </PropertyRow>
      )}
    </PropertyGroup>
  );
}

/** The rows of the chart that is picked. */
export function ChartRows({ id, element }: { id: string; element: Element | undefined }) {
  const [, state] = useEditor();
  if (!element || !isChart(element)) return null;
  const files = filesOf(element);
  const picks = !['CountUp'].includes(element.name) && files[0];
  return (
    <div className="mc-data" id="mc-data" tabIndex={-1}>
      <ChartLook element={element} file={files[0]} />
      {files.map((file) => (
        <PropertyGroup key={file} label={files.length > 1 ? `Numbers, ${file}` : 'Numbers'}>
          <Grid file={file} />
        </PropertyGroup>
      ))}
      {!files.length && (
        <PropertyGroup label="Numbers">
          <p className="mc-hint">The scene works these numbers out. Ask the AI to change them.</p>
        </PropertyGroup>
      )}
      {picks && state.scene !== null && <Pick id={id} element={element} file={picks} />}
    </div>
  );
}

/** The scene that a sentence of the engine is about. */
export const sceneIn = (message: string) => /In the scene `([^`]+)`/.exec(message)?.[1];

/** What a finding says, with scenes by the name that the person knows. */
export const sentence = ({ message }: Pick<Finding, 'message'>, { scenes }: Clip) =>
  message.replace(/`([^`]*)`/g, (_, code: string) => {
    const name = scenes.find(({ id }) => id === code)?.name;
    return name ? `“${name}”` : code;
  });

/** Go to where a finding is: its scene, its second and its element. */
function show(editor: Editor, { scene, at, element }: Finding) {
  // Only this view has the moment and the element.
  editor.view('scenes');
  if (scene) editor.goToScene(scene, at);
  else if (at !== undefined) editor.goTo(at);
  if (element) editor.select([element]);
}

/** Each second of the clip with something to look at. */
export function Marks({ total }: { total: number }) {
  const [editor, { findings, clip }] = useEditor();
  const starts = new Map(spans(clip.scenes).map((span) => [span.scene.id, span]));
  const at = new Map<number, Finding[]>();
  for (const finding of findings) {
    const span = finding.scene ? starts.get(finding.scene) : undefined;
    if (finding.at === undefined || (finding.scene && !span)) continue;
    const time = (span?.start ?? 0) + Math.min(finding.at, span?.scene.seconds ?? total);
    at.set(time, [...(at.get(time) ?? []), finding]);
  }
  return [...at].map(([time, all]) => (
    <span
      key={time}
      className="mc-find"
      style={{ left: `${Math.min(1, time / total) * 100}%` }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <IconButton
        label={all.map((finding) => sentence(finding, clip)).join(' ')}
        size="sm"
        onClick={() => show(editor, all[0]!)}
      >
        <TriangleAlert size={12} aria-hidden="true" />
      </IconButton>
    </span>
  ));
}

/** Things to look at. A press on one goes to it. */
export function FindingList({
  found,
  go = true,
  onGo,
}: {
  found: Finding[];
  go?: boolean;
  onGo?: () => void;
}) {
  const [editor, { clip }] = useEditor();
  return (
    <ul className="mc-findings">
      {found.map((finding, n) => {
        const there = finding.scene
          ? clip.scenes.some((s) => s.id === finding.scene)
          : finding.at !== undefined;
        const says = sentence(finding, clip);
        return (
          <li key={n}>
            <TriangleAlert size={14} aria-hidden="true" />
            {go && there ? (
              <button
                type="button"
                onClick={() => {
                  show(editor, finding);
                  onGo?.();
                }}
              >
                {says}
              </button>
            ) : (
              <span>{says}</span>
            )}
            {finding.number !== undefined && (
              <Button
                size="sm"
                disabled={!editor.editable}
                onClick={() =>
                  editor.setClip({ knownNumbers: [...clip.knownNumbers, finding.number!] })
                }
              >
                It is right
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** What to look at before the clip is shown: of what is picked, or of the scene and the whole clip. */
export function Findings({ element }: { element?: string }) {
  const [, { findings, scene }] = useEditor();
  const shown = findings.filter((f) =>
    element === undefined ? true : f.scene === scene && f.element === element,
  );
  if (!shown.length) return null;
  return (
    <PropertyGroup label={element === undefined ? 'To check' : 'Check this'}>
      <FindingList found={shown} go={element === undefined} />
    </PropertyGroup>
  );
}
