import { createElement, useContext } from "react";
import { MomentContext, at, useValue } from "@motion";
import { chart, color, font, theme } from "@kit";
import { drawings, tables } from "@data";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
function useBuild(id) {
	const moment = useContext(MomentContext);
	if (!moment) throw new Error("A chart only works in a scene that is playing.");
	moment.onRead();
	const { time } = moment;
	const { enter, exit } = moment.timeline.tracks?.[id] ?? {};
	const far = (from, dur, ease) => dur < 5e-4 ? Number(time > from - 5e-4) : at([[0, 0], [
		1,
		1,
		ease
	]], Math.min(1, Math.max(0, (time - from) / dur)));
	const left = exit?.preset === "build" ? 1 - far(exit.at, exit.dur, exit.ease ?? "in") : 1;
	const part = (n) => enter?.preset === "build" ? far(enter.at + n * (enter.stagger ?? 0), enter.dur, enter.ease ?? "out") * left : left;
	return {
		part,
		ground: Math.min(1, part(0))
	};
}
/** Which two states to draw between, and how far it is from the first to the second. */
function useStates(id, count) {
	const now = useValue(id, "--state", 0);
	const held = Math.min(Math.max(0, now), count - 1);
	const from = Math.min(Math.floor(held), Math.max(0, count - 2));
	return [
		from,
		Math.min(from + 1, count - 1),
		held - from
	];
}
var mix = (a, b, part) => a + (b - a) * part;
var clamp = (n) => Math.min(1, Math.max(0, n));
// charts/rows.ts
var list = (names) => names.map((name) => `"${name}"`).join(", ") || "none";
function rowsOf(source) {
	if (typeof source !== "string") {
		if (source) return source;
		throw new Error("A chart needs `rows`: the name of a file in the clip’s data folder.");
	}
	if (Object.hasOwn(tables, source)) return tables[source];
	throw new Error(`There are no rows "${source}" in the clip’s data folder.`);
}
function columnsOf(rows) {
	if (rows.columns) return rows.columns;
	return [...new Set(rows.flatMap((row) => Object.keys(row)))].map((name) => ({
		name,
		type: rows.some((row) => typeof row[name] === "number") ? "number" : "text"
	}));
}
/**
* The column of that name, or the first of its type when none is named. `other` is the column that is
* used already: rows whose names are numbers have a second column with the values.
*/
function columnOf(rows, name, type, other) {
	const columns = columnsOf(rows);
	const found = name === void 0 ? columns.find((column) => column.type === type && column.name !== other) ?? columns.find((column) => column.name !== other) ?? columns[0] : columns.find((column) => column.name === name);
	if (found) return found;
	const all = list(columns.map((column) => column.name));
	throw new Error(`The rows have no column "${name ?? ""}". They have ${all}.`);
}
var numberIn = (row, column) => {
	const value = row?.[column];
	return typeof value === "number" && Number.isFinite(value) ? value : null;
};
var wordsIn = (row, column) => {
	const value = row[column];
	return value === null || value === void 0 ? "" : String(value);
};
/**
* The rows with their columns turned into rows: the first column gives the new names. A table with a
* year in each column becomes one with a year in each row.
*/
function turned(source, as = "name") {
	const rows = rowsOf(source);
	const [head, ...rest] = columnsOf(rows);
	if (!head) return rows;
	const names = rows.map((row) => wordsIn(row, head.name));
	const out = rest.map((column) => ({
		[as]: column.name,
		...Object.fromEntries(rows.map((row, i) => [names[i], row[column.name] ?? null]))
	}));
	const columns = [{
		name: as,
		type: "text"
	}, ...rows.map((row, i) => {
		const numeric = rest.filter((column) => typeof row[column.name] === "number");
		const formats = numeric.map((column) => rows.formats?.[i]?.[column.name] ?? column);
		const numbers = numeric.length > 0;
		const places = formats.map((format) => format.decimals);
		const decimals = places.every((n) => n !== void 0) ? Math.max(...places) : void 0;
		return {
			...numbers ? {
				...formats[0],
				decimals
			} : {},
			name: names[i],
			type: numbers ? "number" : "text"
		};
	})];
	return Object.assign(out, { columns });
}
/** The decimals that a number needs, at most `most`. */
function decimalsOf(value, most = 2) {
	for (let d = 0; d < most; d++) {
		const scaled = value * 10 ** d;
		if (Math.abs(Math.round(scaled) - scaled) < 1e-9 * Math.max(1, Math.abs(scaled))) return d;
	}
	return most;
}
var grouped = (value, decimals) => {
	const [whole = "0", part] = (value * (1 + 1e-12)).toFixed(decimals).split(".");
	const parts = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
	return part ? `${parts}.${part}` : parts;
};
var SHORT = [
	[1e12, "T"],
	[1e9, "B"],
	[1e6, "M"],
	[1e3, "K"]
];
/**
* How to write the numbers of one chart: all in the same way, so that one that counts up does not
* change its form on the way.
*/
function writer(format, values, short, plain = false) {
	const times = format.times ?? 1;
	const all = values.map((value) => Math.abs(value * times));
	const most = Math.max(0, ...all);
	const [size, letter] = (short ?? most >= 1e5) && SHORT.find(([size]) => most >= size) || [1, ""];
	const places = size === 1 || all.some((value) => value > 0 && value < size) ? 2 : 1;
	const needed = Math.max(0, ...all.map((value) => decimalsOf(value / size, places)));
	const decimals = size === 1 ? format.decimals ?? needed : needed;
	return (value) => {
		const digits = grouped(Math.abs(value * times / size), decimals);
		const body = plain ? digits.replaceAll(",", "") : digits;
		return `${value < 0 && /[1-9]/.test(body) ? "−" : ""}${format.prefix ?? ""}${body}${letter}${format.suffix ?? ""}`;
	};
}
/** About how wide a text is, in parts of its size. A scene cannot measure letters. */
function widthOf(text, size, bold = false) {
	let wide = 0;
	for (const c of text) if ("iljtfrI.,:;'|!()[] ".includes(c)) wide += .31;
	else if ("mwMW%@—".includes(c)) wide += .88;
	else if (/[A-Z&$€£]/.test(c)) wide += .68;
	else if (/[\d]/.test(c)) wide += .6;
	else if (c.codePointAt(0) > 11904) wide += 1;
	else wide += .56;
	return wide * size * (bold ? 1.05 : 1);
}
/** Break words into lines of a width, at most `most` of them, the last cut short when it has to be. */
function broken(text, width, size, most = 2) {
	const lines = [];
	for (const word of text.split(/\s+/).filter(Boolean)) {
		const last = lines.at(-1);
		if (last !== void 0 && widthOf(`${last} ${word}`, size) <= width) lines[lines.length - 1] = `${last} ${word}`;
		else lines.push(word);
	}
	return (lines.length > most ? [...lines.slice(0, most - 1), lines.slice(most - 1).join(" ")] : lines).map((line) => cut(line, width, size));
}
function cut(text, width, size) {
	if (widthOf(text, size) <= width) return text;
	const letters = [...text];
	while (letters.length > 1 && widthOf(`${letters.join("")}…`, size) > width) letters.pop();
	return `${letters.join("").trimEnd()}…`;
}
/** Round values for an axis, about `count` of them, that reach from `low` to `high` or past them. */
function ticks(low, high, count) {
	if (!(high > low)) high = low + 1;
	const rough = (high - low) / Math.max(1, count);
	const size = 10 ** Math.floor(Math.log10(rough));
	const step = [
		1,
		2,
		5,
		10
	].map((n) => n * size).find((step) => step >= rough * .999) ?? rough;
	const [from, to] = [Math.floor(low / step + 1e-9), Math.ceil(high / step - 1e-9)];
	return Array.from({ length: Math.min(50, to - from) + 1 }, (_, i) => Number(((from + i) * step).toPrecision(12)));
}
/** A length in the drawing, short enough to read and the same in every JavaScript engine. */
var r = (n) => Math.round(n * 100) / 100 + 0;
function stateOf(reads) {
	const rows = rowsOf(reads.rows);
	const label = columnOf(rows, reads.label, "text");
	const columns = (reads.value === void 0 ? [void 0] : [reads.value].flat()).map((name) => columnOf(rows, name, "number", label.name));
	if (columns.length > 6) throw new Error(`A chart shows at most 6 series, and this one has ${columns.length}.`);
	const state = {
		names: [],
		series: columns.map((c) => c.name),
		values: /* @__PURE__ */ new Map()
	};
	for (const row of rows) {
		let name = wordsIn(row, label.name);
		for (let n = 2; state.values.has(name); n++) name = `${wordsIn(row, label.name)}\u200b${n}`;
		state.names.push(name);
		state.values.set(name, columns.map((column) => numberIn(row, column.name)));
	}
	return {
		state,
		format: columns[0]
	};
}
var below = (values = []) => Number(values.reduce((sum, v) => sum + (v ?? 0), 0) < 0);
/** A name as it shows, without what tells it from another one like it. */
var shown = (name) => name.replace(/\u200b\d+$/, "");
/** A color for each name, so that no two that a state shows together have the same one. */
function tintsOf(states) {
	const tints = /* @__PURE__ */ new Map();
	for (const name of states.flatMap((s) => s.names)) {
		if (tints.has(name)) continue;
		const beside = states.filter((s) => s.values.has(name)).flatMap((s) => s.names);
		const taken = new Set(beside.map((other) => tints.get(other)));
		let tint = 0;
		while (taken.has(tint)) tint++;
		tints.set(name, tint);
	}
	return tints;
}
/** What is picked now: `--pick` on the track moves it, and the prop says it otherwise. */
function usePick(id, pick) {
	const now = useValue(id, "--pick", "");
	return now ? [now] : [pick ?? []].flat();
}
function useGrid(id, props) {
	const { rows, label, value } = props;
	const read = (props.states?.length ? props.states : [{}]).map((own) => stateOf({
		rows,
		label,
		value,
		...own
	}));
	const states = read.map(({ state }) => state);
	const [from, to, far] = useStates(id, states.length);
	const [a, b] = [states[from], states[to]];
	const count = Math.max(...states.map((s) => s.series.length));
	const tints = tintsOf(states);
	const enough = Math.max(0, ...tints.values()) < chart.length;
	const items = [.../* @__PURE__ */ new Set([...a.names, ...b.names])].map((name) => {
		const [i, j] = [a.names.indexOf(name), b.names.indexOf(name)];
		const [was, will] = [a.values.get(name), b.values.get(name)];
		const series = Array.from({ length: count }, (_, k) => k);
		const had = (k) => Number(i >= 0 && k < a.series.length);
		const has = (k) => Number(j >= 0 && k < b.series.length);
		return {
			id: name,
			name: shown(name),
			tint: enough ? tints.get(name) : i >= 0 && far < 1 ? i : j,
			place: mix(i < 0 ? j : i, j < 0 ? i : j, far),
			there: mix(Number(i >= 0), Number(j >= 0), far),
			values: series.map((k) => mix(was?.[k] ?? 0, will?.[k] ?? 0, far)),
			held: series.map((k) => mix(was?.[k] ?? will?.[k] ?? 0, will?.[k] ?? was?.[k] ?? 0, far)),
			grown: series.map((k) => mix(had(k), has(k), far)),
			under: mix(below(was ?? will), below(will ?? was), far),
			known: series.map((k) => far < 1 && was?.[k] != null || far > 0 && will?.[k] != null)
		};
	});
	const all = states.map((s) => s.names.map((name) => s.values.get(name).map((v) => v ?? 0)));
	const given = states.map((s) => s.names.map((name) => s.values.get(name).filter((v) => v !== null)));
	const pick = usePick(id, props.pick);
	const room = Array.from({ length: count }, (_, k) => mix(Number(k < a.series.length), Number(k < b.series.length), far));
	const [near, other] = far > .5 ? [b, a] : [a, b];
	const leaving = far > 0 && far < 1 ? other.series.slice(near.series.length) : [];
	const same = a.series.join("\n") === b.series.join("\n");
	return {
		items: items.filter((item) => item.there > 0),
		series: [...near.series, ...leaving],
		said: [...near.series, ...leaving.map((name) => near.series.includes(name) ? "" : name)],
		room,
		several: clamp(room.reduce((sum, part) => sum + part, 0) - 1),
		named: same ? [{
			series: a.series,
			there: 1
		}] : [{
			series: a.series,
			there: 1 - far
		}, {
			series: b.series,
			there: far
		}],
		every: states.map((s) => s.series),
		names: states.map((s) => s.names.map(shown)),
		most: Math.max(1, ...states.map((s) => s.names.length)),
		all,
		given,
		format: read[0].format,
		write: writer(read[0].format, all.flat(2), props.short),
		picked: (name) => pick.includes(name),
		picks: pick.length > 0,
		accent: props.color ?? accent(),
		tint: (n) => n === 0 && props.color || seriesColor(n)
	};
}
/** What steps back when something else is picked. */
var quiet = () => color.chartSeq2 ?? color.borderStrong ?? "#b0b8c2";
var ink = () => color.text ?? "#15191e";
var soft = () => color.textMuted ?? "#4d5762";
var rule = () => color.border ?? "#e0e4e9";
var paper = () => color.canvas ?? "#ffffff";
var accent = () => color.accent ?? "#2456c7";
var seriesColor = (n) => chart[n % chart.length] ?? accent();
/** The color of one mark: by series when there are several, or else by whether it is picked. */
function paint(grid, item, series) {
	const lit = grid.picked(item) || grid.picked(grid.series[series] ?? "");
	const back = grid.picks && !lit;
	return {
		fill: blend(back ? quiet() : grid.accent, grid.tint(series), grid.several),
		opacity: mix(1, back ? .35 : 1, grid.several)
	};
}
/** A color on its way to another one. */
function blend(from, to, far) {
	if (far <= 0 || far >= 1 || from === to) return far >= 1 ? to : from;
	const read = (hex) => [
		1,
		3,
		5
	].map((n) => parseInt(hex.slice(n, n + 2), 16));
	const [a, b] = [read(from), read(to)];
	const mixed = a.map((v, n) => Math.round(mix(v, b[n], far)));
	if (mixed.some(Number.isNaN)) return far > .5 ? to : from;
	return `#${mixed.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}
var light = (hex) => {
	const [r, g, b] = (/^#([\da-f]{2})([\da-f]{2})([\da-f]{2})/i.exec(hex)?.slice(1) ?? [
		"0",
		"0",
		"0"
	]).map((part) => {
		const c = parseInt(part, 16) / 255;
		return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
	});
	return .2126 * r + .7152 * g + .0722 * b;
};
/** White or near black, whichever is easier to read on a color. */
var inkOn = (fill) => light(fill) > .18 ? "#101418" : "#ffffff";
/** The names of the series in a row, as far as there is room, with a mark in the color of each. */
function legendOf(series, width, size) {
	let [x, line] = [0, 0];
	return series.map((name, n) => {
		const wide = size * 1.1 + widthOf(name, size);
		if (x > 0 && x + wide > width) [x, line] = [0, line + 1];
		const at = {
			name,
			n,
			x,
			y: line * size * 1.5
		};
		x += wide + size * 1.2;
		return at;
	});
}
// charts/parts.tsx
/** Where a chart is. It fills the middle of a wide frame unless it says otherwise. */
var areaOf = (props) => ({
	id: props["data-dc-id"] ?? "chart",
	x: props.x ?? 160,
	y: props.y ?? 320,
	width: props.width ?? 1600,
	height: props.height ?? 640,
	size: props.size ?? 36
});
function Whole({ area, children }) {
	return /* @__PURE__ */ jsx("g", {
		"data-dc-id": area.id,
		fontFamily: font.sans,
		fontSize: area.size,
		children
	});
}
function Words(props) {
	const { x, y, children, size, anchor, fill = ink(), bold, opacity = 1 } = props;
	if (opacity <= 0) return null;
	return /* @__PURE__ */ jsx("text", {
		x: r(x),
		y: r(y),
		fontSize: size,
		fontWeight: bold ? 600 : void 0,
		textAnchor: anchor,
		fill,
		opacity: opacity < 1 ? r(opacity) : void 0,
		children
	});
}
/** How tall the names of the series are above a chart, with the room under them. */
function legendHeight(grid, area) {
	return grid.named.reduce((all, { series, there }) => {
		if (series.length < 2) return all;
		return all + (legendOf(series, area.width, area.size).at(-1).y + area.size * 2) * there;
	}, 0);
}
function Legend({ grid, area, there }) {
	const { size } = area;
	return grid.named.map((naming, side) => {
		if (naming.series.length < 2 || there * naming.there <= 0) return null;
		return /* @__PURE__ */ jsx("g", {
			opacity: r(there * naming.there),
			children: legendOf(naming.series, area.width, size).map(({ name, n, x, y }) => /* @__PURE__ */ jsxs("g", { children: [/* @__PURE__ */ jsx("rect", {
				x: r(area.x + x),
				y: r(area.y + y + size * .2),
				width: r(size * .7),
				height: r(size * .7),
				rx: 4,
				fill: grid.tint(n)
			}), /* @__PURE__ */ jsx(Words, {
				x: area.x + x + size * 1.1,
				y: area.y + y + size * .85,
				fill: soft(),
				children: name
			})] }, n))
		}, side);
	});
}
/** A bar from where it stands to its end, rounded only at the end. `along` is from left to right. */
function barPath(along, base, end, side, thick, round = 8) {
	const long = Math.abs(end - base);
	const c = Math.min(round, thick / 2, long);
	const [b, e, k, s, t] = [
		base,
		end,
		end - (end >= base ? 1 : -1) * c,
		side,
		side + thick
	].map(r);
	const [s2, t2] = [r(side + c), r(side + thick - c)];
	return along ? `M${b} ${s}H${k}Q${e} ${s} ${e} ${s2}V${t2}Q${e} ${t} ${k} ${t}H${b}Z` : `M${s} ${b}V${k}Q${s} ${e} ${s2} ${e}H${t2}Q${t} ${e} ${t} ${k}V${b}Z`;
}
// charts/bars.tsx
/** The space between two bars that would touch. */
var GAP = 4;
var marksOf = (item, stacked) => {
	let [above, below] = [0, 0];
	return item.values.flatMap((value, series) => {
		if (!item.known[series]) return [];
		if (!stacked) return [{
			series,
			from: 0,
			to: value,
			value
		}];
		const from = value < 0 ? below : above;
		if (value < 0) below += value;
		else above += value;
		return [{
			series,
			from,
			to: from + value,
			value
		}];
	});
};
/** The total of a stack: over it, or under it when the total is below 0. */
var totalOf = (item, marks) => {
	const ends = marks.map((mark) => mark.to);
	const to = mix(Math.max(0, ...ends), Math.min(0, ...ends), item.under);
	return {
		series: 0,
		value: marks.reduce((sum, mark) => sum + mark.value, 0),
		to
	};
};
/** Whether a number is written on the side of what is below 0, from 0 to 1. */
var underOf = (item, mark, stacked) => stacked ? item.under : Number(mark.to < 0);
/**
* Where the bars of one row are beside each other, from the first one's start. The bar of a series that
* a state lacks gets narrower with its number, so that none is ever over another.
*/
var beside = (grid, stacked, all) => {
	const room = stacked ? [1] : grid.room;
	const side = room.reduce((sum, part) => sum + part, 0);
	const thick = (all - GAP * (side - 1)) / side;
	const before = (n) => room.slice(0, n).reduce((sum, part) => sum + part, 0);
	return (series) => stacked ? {
		from: 0,
		thick: all,
		there: 1
	} : {
		from: before(series) * (thick + GAP),
		thick: thick * room[series],
		there: room[series]
	};
};
/** The least and the most that a chart of bars has to have room for. They always start at 0. */
var reach = (grid, stacked) => {
	const ends = grid.all.flat().flatMap((values) => stacked ? [values.reduce((sum, v) => sum + Math.max(0, v), 0), values.reduce((sum, v) => sum + Math.min(0, v), 0)] : values);
	const [low, high] = [Math.min(0, ...ends), Math.max(0, ...ends)];
	return low === high ? [0, 1] : [low, high];
};
/** A bar for each row: `<BarChart data-dc-id="days" rows="days.csv" pick="October" />`. */
function BarChart(props) {
	const area = areaOf(props);
	const grid = useGrid(area.id, props);
	const names = grid.items.map((item) => item.name);
	const room = area.width / grid.most * .92;
	const fits = names.every((name) => broken(name, room, area.size).every((line) => !line.endsWith("…")));
	const Bars = (props.direction ? props.direction === "across" : !fits || grid.most > 12) ? Across : Up;
	return /* @__PURE__ */ jsx(Bars, {
		area,
		grid,
		stacked: Boolean(props.stacked) && grid.room.length > 1
	});
}
function Up({ area, grid, stacked }) {
	const { size } = area;
	const { part, ground } = useBuild(area.id);
	const [low, high] = reach(grid, stacked);
	const now = stacked ? 1 : grid.room.reduce((sum, part) => sum + part, 0);
	const sizes = (wide, side) => {
		const band = wide / grid.most;
		const all = Math.min(band * .64, 260 * side);
		return {
			band,
			all,
			thick: (all - GAP * (side - 1)) / side
		};
	};
	const longest = Math.max(...grid.all.flat(2).map((v) => widthOf(grid.write(v), 1, true)));
	const lettersOf = (side) => {
		const several = Math.min(1, side - 1);
		const wanted = size * mix(1.2, 1, several);
		const spare = size * mix(.6, -.1, several);
		return Math.min(wanted, (sizes(area.width, side).thick + spare) / longest);
	};
	const letters = lettersOf(now);
	const said = lettersOf(stacked ? 1 : grid.room.length) >= size * .62;
	const marks = said || stacked ? [] : ticks(low, high, 4).filter((tick) => tick <= high && tick >= low);
	const gutter = Math.max(0, ...marks.map((tick) => widthOf(grid.write(tick), size * .85) + size * .5));
	const [x, width] = [area.x + gutter, area.width - gutter];
	const { band, all } = sizes(width, now);
	const bar = beside(grid, stacked, all);
	const lines = Math.max(...grid.items.map((i) => broken(i.name, band * .92, size).length), 1);
	const top = area.y + legendHeight(grid, area) + size * 1.6;
	const bottom = area.y + area.height - size * (.5 + 1.2 * lines) - (low < 0 ? size * 1.5 : 0);
	const at = (value) => bottom - (value - low) / (high - low) * (bottom - top);
	const zero = at(0);
	return /* @__PURE__ */ jsxs(Whole, {
		area,
		children: [
			/* @__PURE__ */ jsx(Legend, {
				grid,
				area,
				there: ground
			}),
			marks.map((tick) => /* @__PURE__ */ jsxs("g", {
				opacity: r(ground),
				children: [/* @__PURE__ */ jsx("line", {
					x1: r(x),
					x2: r(x + width),
					y1: r(at(tick)),
					y2: r(at(tick)),
					stroke: rule(),
					strokeWidth: 2
				}), /* @__PURE__ */ jsx(Words, {
					x: x - size * .4,
					y: at(tick) + size * .3,
					size: r(size * .85),
					anchor: "end",
					fill: soft(),
					children: grid.write(tick)
				})]
			}, tick)),
			grid.items.map((item) => {
				const grown = part(item.place);
				const there = clamp(grown) * item.there;
				const left = x + (item.place + .5) * band - all / 2;
				const marks = marksOf(item, stacked);
				const lit = !grid.picks || grid.picked(item.name);
				return /* @__PURE__ */ jsxs("g", { children: [
					marks.map((mark) => {
						const { fill, opacity } = paint(grid, item.name, mark.series);
						const { from: aside, thick } = bar(mark.series);
						const s = left + aside;
						const [from, to] = [at(mark.from * grown), at(mark.to * grown)];
						const outer = !stacked || mark === marks.at(-1);
						const start = mark.from === 0 ? from : from - Math.sign(from - to) * GAP;
						const tall = Math.abs(to - from);
						const text = grid.write(mark.value * grown);
						if (tall < .5) return null;
						return /* @__PURE__ */ jsxs("g", {
							opacity: opacity * item.there,
							children: [/* @__PURE__ */ jsx("path", {
								d: barPath(false, start, to, s, thick, outer ? 8 : 0),
								fill
							}), stacked && tall > size * 1.5 && widthOf(text, size) < thick - size * .5 && /* @__PURE__ */ jsx(Words, {
								x: s + thick / 2,
								y: (start + to) / 2 + size * .36,
								anchor: "middle",
								fill: inkOn(fill),
								opacity: grid.several,
								children: text
							})]
						}, mark.series);
					}),
					(stacked ? [totalOf(item, marks)] : said ? marks : []).map((mark) => /* @__PURE__ */ jsx(Words, {
						x: left + bar(mark.series).from + bar(mark.series).thick / 2,
						y: at(mark.to * grown) + mix(-size * .45, size * 1.25, underOf(item, mark, stacked)),
						size: r(stacked ? size * 1.2 : letters),
						anchor: "middle",
						bold: true,
						fill: lit ? ink() : soft(),
						opacity: there * bar(mark.series).there,
						children: grid.write(mark.value * grown)
					}, mark.series)),
					broken(item.name, band * .92, size).map((line, n) => /* @__PURE__ */ jsx(Words, {
						x: left + all / 2,
						y: area.y + area.height - size * (.3 + 1.2 * (lines - 1 - n)),
						anchor: "middle",
						fill: grid.picks && lit ? ink() : soft(),
						bold: grid.picks && lit,
						opacity: there,
						children: line
					}, n))
				] }, item.id);
			}),
			/* @__PURE__ */ jsx("line", {
				x1: r(x),
				x2: r(x + width * ground),
				y1: r(zero),
				y2: r(zero),
				stroke: color.borderStrong ?? rule(),
				strokeWidth: 3
			})
		]
	});
}
function Across({ area, grid, stacked }) {
	const { size } = area;
	const { part, ground } = useBuild(area.id);
	const top = area.y + legendHeight(grid, area);
	const band = (area.height - (top - area.y)) / grid.most;
	const most = area.width * .36;
	const wide = Math.min(most, Math.max(...grid.items.map((i) => widthOf(i.name, size, true))));
	const [low, high] = reach(grid, stacked);
	const said = Math.max(...grid.all.flat(2).map((v) => widthOf(grid.write(v), size, true))) + size;
	const left = area.x + wide + size * .7 + (low < 0 ? said : 0);
	const right = area.x + area.width - said;
	const at = (value) => left + (value - low) / (high - low) * (right - left);
	const side = stacked ? 1 : grid.room.reduce((sum, part) => sum + part, 0);
	const all = Math.min(band * .66, 110 * side);
	const bar = beside(grid, stacked, all);
	return /* @__PURE__ */ jsxs(Whole, {
		area,
		children: [
			/* @__PURE__ */ jsx(Legend, {
				grid,
				area,
				there: ground
			}),
			grid.items.map((item) => {
				const grown = part(item.place);
				const there = clamp(grown) * item.there;
				const middle = top + (item.place + .5) * band;
				const marks = marksOf(item, stacked);
				const lit = !grid.picks || grid.picked(item.name);
				const ended = (mark) => underOf(item, mark, stacked) === 1;
				const ends = stacked ? [totalOf(item, marks)] : marks;
				return /* @__PURE__ */ jsxs("g", { children: [
					/* @__PURE__ */ jsx(Words, {
						x: area.x + wide,
						y: middle + size * .36,
						anchor: "end",
						fill: grid.picks && lit ? ink() : soft(),
						bold: grid.picks && lit,
						opacity: there,
						children: cut(item.name, wide * 1.02, size)
					}),
					marks.map((mark) => {
						const { fill, opacity } = paint(grid, item.name, mark.series);
						const { from: aside, thick } = bar(mark.series);
						const s = middle - all / 2 + aside;
						const [from, to] = [at(mark.from * grown), at(mark.to * grown)];
						const outer = !stacked || mark === marks.at(-1);
						const start = mark.from === 0 ? from : from + Math.sign(to - from) * GAP;
						const text = grid.write(mark.value * grown);
						if (Math.abs(to - from) < .5) return null;
						return /* @__PURE__ */ jsxs("g", {
							opacity: opacity * item.there,
							children: [/* @__PURE__ */ jsx("path", {
								d: barPath(true, start, to, s, thick, outer ? 8 : 0),
								fill
							}), stacked && Math.abs(to - from) > widthOf(text, size) + size && thick > size && /* @__PURE__ */ jsx(Words, {
								x: (start + to) / 2,
								y: middle + size * .36,
								anchor: "middle",
								fill: inkOn(fill),
								opacity: grid.several,
								children: text
							})]
						}, mark.series);
					}),
					(all - GAP * (side - 1)) / side >= size * .8 && ends.map((mark) => /* @__PURE__ */ jsx(Words, {
						x: at(mark.to * grown) + mix(size * .4, -size * .4 - (ended(mark) ? 0 : widthOf(grid.write(mark.value * grown), size, true)), underOf(item, mark, stacked)),
						y: middle - all / 2 + bar(mark.series).from + bar(mark.series).thick / 2 + size * .36,
						anchor: ended(mark) ? "end" : "start",
						bold: true,
						fill: lit ? ink() : soft(),
						opacity: there * bar(mark.series).there,
						children: grid.write(mark.value * grown)
					}, mark.series))
				] }, item.id);
			}),
			/* @__PURE__ */ jsx("line", {
				x1: r(at(0)),
				x2: r(at(0)),
				y1: r(top),
				y2: r(mix(top, area.y + area.height, ground)),
				stroke: color.borderStrong ?? rule(),
				strokeWidth: 3
			})
		]
	});
}
/** From one total to another, step by step. */
function Waterfall(props) {
	const area = areaOf(props);
	const grid = useGrid(area.id, props);
	const { part, ground } = useBuild(area.id);
	const { x, y, width, height, size } = area;
	const rows = rowsOf(props.rows ?? props.states?.[0]?.rows);
	const label = columnOf(rows, props.label ?? props.states?.[0]?.label, "text").name;
	const totals = props.totals ?? (rows[0] ? [wordsIn(rows[0], label)] : []);
	/** Where each step starts and ends. */
	const steps = (values) => {
		let sum = 0;
		return values.map(({ name, value }) => {
			const total = totals.includes(name);
			const from = total ? 0 : sum;
			sum = total ? value : sum + value;
			return {
				from,
				to: sum,
				total
			};
		});
	};
	const items = [...grid.items].sort((a, b) => a.place - b.place);
	const now = steps(items.map(({ name, values }) => ({
		name,
		value: values[0]
	})));
	const ends = grid.all.flatMap((values, state) => steps(values.map((v, i) => ({
		name: grid.names[state][i],
		value: v[0]
	}))).map((s) => s.to));
	const [low, high] = [Math.min(0, ...ends), Math.max(1e-9, ...ends)];
	const band = width / grid.most;
	const lines = Math.max(...items.map((i) => broken(i.name, band * .94, size).length), 1);
	const [top, bottom] = [y + size * 1.7, y + height - size * (.6 + 1.2 * lines)];
	const at = (value) => bottom - (value - low) / (high - low) * (bottom - top);
	const thick = Math.min(band * .7, 240);
	return /* @__PURE__ */ jsxs(Whole, {
		area,
		children: [/* @__PURE__ */ jsx("line", {
			x1: r(x),
			x2: r(x + width * ground),
			y1: r(at(0)),
			y2: r(at(0)),
			stroke: color.borderStrong ?? rule(),
			strokeWidth: 3
		}), items.map((item, i) => {
			const { from, to, total } = now[i];
			const grown = part(item.place);
			const there = clamp(grown);
			const left = x + (item.place + .5) * band - thick / 2;
			const end = mix(from, to, grown);
			const value = item.values[0];
			const up = end >= from;
			const lit = grid.picked(item.name);
			const fill = lit || total && !grid.picks ? grid.accent : total ? quiet() : grid.tint(up ? 2 : 1);
			const sign = !total && value > 0 ? "+" : "";
			return /* @__PURE__ */ jsxs("g", {
				opacity: item.there < 1 ? item.there : void 0,
				children: [
					i > 0 && there > 0 && /* @__PURE__ */ jsx("line", {
						x1: r(left - (band - thick)),
						x2: r(left),
						y1: r(at(from === 0 && total ? now[i - 1].to : from)),
						y2: r(at(from === 0 && total ? now[i - 1].to : from)),
						stroke: soft(),
						strokeWidth: 2,
						opacity: r(there)
					}),
					Math.abs(at(end) - at(from)) >= .5 && /* @__PURE__ */ jsx("path", {
						d: barPath(false, at(from), at(end), left, thick, 8),
						fill,
						opacity: grid.picks && !lit && !total ? .35 : void 0
					}),
					/* @__PURE__ */ jsx(Words, {
						x: left + thick / 2,
						y: Math.min(at(end), at(from)) - size * .45,
						size: r(size * 1.1),
						anchor: "middle",
						bold: true,
						opacity: there,
						children: sign + grid.write(value * grown)
					}),
					broken(item.name, band * .94, size).map((line, n) => /* @__PURE__ */ jsx(Words, {
						x: left + thick / 2,
						y: y + height - size * (.3 + 1.2 * (lines - 1 - n)),
						anchor: "middle",
						fill: total || lit ? ink() : soft(),
						opacity: there,
						children: line
					}, n))
				]
			}, item.id);
		})]
	});
}
// charts/diagram.tsx
/** Where a drawing is on the frame: as large as fits, in the middle of its place. */
function fit(drawing, x, y, width, height) {
	const [bx, by, bw, bh] = drawing.box;
	const scale = Math.min(width / bw, height / bh);
	return {
		scale,
		x: x + (width - bw * scale) / 2 - bx * scale,
		y: y + (height - bh * scale) / 2 - by * scale
	};
}
/** `<Diagram data-dc-id="flow" of="flow.svg" />` */
function Diagram(props) {
	const id = props["data-dc-id"] ?? "diagram";
	const { x = 160, y = 160, width = 1600, height = 760 } = props;
	const { part } = useBuild(id);
	const drawing = Object.hasOwn(drawings, props.of) ? drawings[props.of] : void 0;
	if (!drawing) throw new Error(`There is no diagram "${props.of}" in the clip’s media folder.`);
	const at = fit(drawing, x, y, width, height);
	const has = (pick) => drawing.parts.some((p) => p.id === pick);
	for (const pick of [props.pick ?? []].flat()) if (!has(pick)) throw new Error(`The diagram has no part "${pick}". It has ${drawing.parts.map((p) => `"${p.id}"`).join(", ")}.`);
	const picks = usePick(id, props.pick).filter(has);
	const paints = props.colors === "own" ? (value) => value : repaint;
	const draw = (shape, key, far) => {
		if (typeof shape === "string") return shape;
		const own = shape.part === void 0 ? void 0 : drawing.parts[shape.part];
		const inner = own ? part(own.turn) : far;
		if (own && inner <= 0) return null;
		const attributes = { key };
		for (const [name, value] of Object.entries(shape.props ?? {})) attributes[name] = name === "id" ? `${id}-${value}` : name === "href" ? value.replace(/^#/, `#${id}-`) : paints(value).replace(/url\(\s*(["']?)#/g, `url($1#${id}-`);
		if (shape.tag === "text" || shape.props?.fontFamily) attributes.fontFamily = familyOf(shape);
		const joining = own?.joins || far < 1 && shape.line;
		const back = own && picks.length > 0 && !picks.includes(own.id) ? .3 : 1;
		if (shape.line && inner < 1) {
			const points = cutLine(shape.line, inner);
			return createElement("polyline", {
				...attributes,
				d: void 0,
				points: points.map(([px, py]) => `${r(px)},${r(py)}`).join(" "),
				opacity: back < 1 ? r(back * Number(shape.props?.opacity ?? 1)) : shape.props?.opacity
			});
		}
		const inside = shape.inside?.map((child, n) => draw(child, n, inner));
		if (!own) {
			if (far < 1 && far >= 0 && !shape.line && !containsLine(shape) && onLine.has(shape)) attributes.opacity = r(clamp(far * 4 - 3) * Number(shape.props?.opacity ?? 1));
			return createElement(shape.tag, attributes, ...inside ?? []);
		}
		const there = joining ? 1 : clamp(inner);
		const [bx, by, bw, bh] = own.box;
		const [cx, cy] = [bx + bw / 2, by + bh / 2];
		const scale = joining ? 1 : mix(.9, 1, inner);
		const moves = Math.abs(scale - 1) > 1e-4;
		const drawn = createElement(shape.tag, attributes, ...inside ?? []);
		if (there >= 1 && back === 1 && !moves) return drawn;
		return /* @__PURE__ */ jsx("g", {
			opacity: r(there * back),
			transform: moves ? `translate(${r(cx * (1 - scale))} ${r(cy * (1 - scale))}) scale(${r(scale * 1e3) / 1e3})` : void 0,
			children: drawn
		}, key);
	};
	/** What belongs to a connector and is not its line. */
	const onLine = /* @__PURE__ */ new Set();
	const mark = (shape, joins) => {
		if (typeof shape === "string") return;
		if (joins) onLine.add(shape);
		const own = shape.part === void 0 ? void 0 : drawing.parts[shape.part];
		shape.inside?.forEach((child) => mark(child, own ? own.joins : joins));
	};
	drawing.shapes.forEach((shape) => mark(shape, false));
	return /* @__PURE__ */ jsx("g", {
		"data-dc-id": id,
		transform: `translate(${r(at.x)} ${r(at.y)}) scale(${Math.round(at.scale * 1e5) / 1e5})`,
		children: drawing.shapes.map((shape, n) => draw(shape, n, part(0)))
	});
}
var containsLine = (shape) => Boolean(shape.inside?.some((s) => typeof s !== "string" && (s.line || containsLine(s))));
/** The first part of a line, by its length. */
function cutLine(line, far) {
	const steps = line.slice(1).map(([x, y], n) => Math.hypot(x - line[n][0], y - line[n][1]));
	let left = steps.reduce((a, b) => a + b, 0) * clamp(far);
	const out = [line[0]];
	for (const [n, step] of steps.entries()) {
		const [a, b] = [line[n], line[n + 1]];
		if (left >= step) out.push(b);
		else {
			const part = step ? left / step : 0;
			out.push([mix(a[0], b[0], part), mix(a[1], b[1], part)]);
			break;
		}
		left -= step;
	}
	return out;
}
var familyOf = (shape) => /mono/i.test(shape.props?.fontFamily ?? "") ? font.mono : font.sans;
/** What the names of a diagram's colors are in a clip. */
function kitColor(name) {
	const soft = color.accentSoft ?? color.surface;
	const names = {
		page: color.canvas,
		ink: color.text,
		"ink-muted": color.textMuted,
		"ink-faint": color.textMuted,
		line: color.borderStrong ?? color.border,
		"line-strong": color.textMuted,
		grid: color.border,
		surface: color.surface,
		"surface-raised": color.surface,
		accent: color.accent,
		"accent-fill": soft,
		font: font.sans,
		"font-mono": font.mono
	};
	if (Object.hasOwn(names, name)) return names[name];
	const [, kind, n] = /^(series|fill)-(\d)$/.exec(name) ?? [];
	if (!kind) return void 0;
	const own = chart[(Number(n) - 1) % chart.length] ?? color.accent;
	return kind === "series" || !own ? own : tint(own);
}
/** A light version of a color, for the inside of a box. */
function tint(hex) {
	const mixed = blend(paper(), hex, theme === "dark" ? .24 : .12);
	return mixed === paper() ? hex : mixed;
}
var SAVED = {
	"#1f1e1c": "ink",
	"#5f5d58": "ink-muted",
	"#8b8983": "ink-faint",
	"#c9c6bf": "line",
	"#7d7a73": "line-strong",
	"#e8e6e1": "grid",
	"#f6f5f2": "surface",
	"#ffffff": "surface-raised",
	"#257de0": "series-1",
	"#e6f0fc": "fill-1",
	"#f47230": "series-2",
	"#00b894": "series-3",
	"#f2a600": "series-4",
	"#ee7fac": "series-5",
	"#008a17": "series-6",
	"#6a4ce2": "series-7",
	"#ec4647": "series-8",
	"#fdece3": "fill-2",
	"#e0f6f1": "fill-3",
	"#fdf3dc": "fill-4",
	"#fcedf3": "fill-5",
	"#e0f0e2": "fill-6",
	"#ebe7fb": "fill-7",
	"#fce5e5": "fill-8"
};
function repaint(value) {
	const name = /^var\(--dc-diagram-([\w-]+)(?:,[^)]*)?\)$/.exec(value.trim())?.[1] ?? SAVED[value.toLowerCase()];
	return name && kitColor(name) || value;
}
// charts/donut.tsx
var MOST = 6;
/** `<Donut data-dc-id="share" rows="share.csv" pick="Mobile" />` */
function Donut(props) {
	const area = areaOf(props);
	const grid = useGrid(area.id, props);
	const { part, ground } = useBuild(area.id);
	const { x, y, width, height, size } = area;
	const items = [...grid.items].sort((a, b) => a.place - b.place);
	if (items.some((item) => item.values[0] < 0)) throw new Error("A donut shows the parts of a whole, and one of them is less than 0.");
	if (grid.most > MOST) throw new Error(`A donut shows at most ${MOST} parts. A bar chart has room for more.`);
	const value = (n) => items[n].values[0];
	const total = items.reduce((all, _, n) => all + value(n), 0) || 1;
	const share = (n) => `${(value(n) / total * 100).toFixed(0)}%`;
	const legend = Math.min(width * .6, Math.max(...items.map((i) => widthOf(i.name, size))) + size * 6);
	const wide = Math.min(height, width - legend - size * 2);
	const beside = wide > size * 6;
	const round = (beside ? wide : Math.min(width, height)) / 2;
	const [cx, cy] = [beside ? x + round : x + width / 2, y + height / 2];
	const thick = round * .34;
	const lit = items.findIndex((item) => grid.picked(item.name));
	const says = props.middle ?? (lit >= 0 ? "pick" : "total");
	let turn = 0;
	const arcs = items.map((_, n) => {
		const from = turn;
		turn += value(n) / total;
		return {
			from,
			to: mix(from, turn, clamp(part(n)))
		};
	});
	const sofar = items.reduce((all, _, n) => all + value(n) * clamp(part(n)), 0);
	const rows = Math.min(size * 1.9, height / grid.most);
	const count = items.reduce((all, item) => all + item.there, 0);
	const fill = (n) => lit < 0 ? grid.tint(items[n].tint) : n === lit ? grid.accent : quiet();
	return /* @__PURE__ */ jsxs(Whole, {
		area,
		children: [
			arcs.map(({ from, to }, n) => /* @__PURE__ */ jsx("path", {
				d: ring(cx, cy, round, round - thick, from, to),
				fill: fill(n),
				stroke: paper(),
				strokeWidth: 5,
				strokeLinejoin: "round"
			}, items[n].id)),
			says === "pick" && lit >= 0 ? /* @__PURE__ */ jsx(Words, {
				x: cx,
				y: cy + round * .13,
				size: r(round * .38),
				anchor: "middle",
				bold: true,
				opacity: clamp(part(lit)),
				children: share(lit)
			}) : /* @__PURE__ */ jsx(Words, {
				x: cx,
				y: cy + round * .1,
				size: r(Math.min(round * .3, round * 1.1 / widthOf(says === "total" ? grid.write(total) : says, 1, true))),
				anchor: "middle",
				bold: true,
				opacity: ground,
				children: says === "total" ? grid.write(sofar) : says
			}),
			beside && items.map((item, n) => {
				const line = y + height / 2 + (item.place - (count - 1) / 2) * rows;
				const left = cx + round + size * 2;
				const strong = lit < 0 || n === lit;
				return /* @__PURE__ */ jsxs("g", {
					opacity: r(clamp(part(n)) * item.there),
					children: [
						/* @__PURE__ */ jsx("rect", {
							x: r(left),
							y: r(line - size * .4),
							width: r(size * .8),
							height: r(size * .8),
							rx: 5,
							fill: fill(n)
						}),
						/* @__PURE__ */ jsx(Words, {
							x: left + size * 3.6,
							y: line + size * .36,
							anchor: "end",
							bold: true,
							fill: strong ? ink() : soft(),
							children: share(n)
						}),
						/* @__PURE__ */ jsx(Words, {
							x: left + size * 4.1,
							y: line + size * .36,
							fill: strong ? ink() : soft(),
							children: cut(item.name, x + width - left - size * 4.1, size)
						})
					]
				}, item.id);
			})
		]
	});
}
/** Part of a ring, clockwise from the top. `from` and `to` are parts of a full turn. */
function ring(cx, cy, out, inn, from, to) {
	if (to - from < 1e-5) return "";
	const end = Math.min(to, from + .99999);
	const point = (radius, turn) => {
		const angle = (turn - .25) * Math.PI * 2;
		return `${r(cx + radius * Math.cos(angle))} ${r(cy + radius * Math.sin(angle))}`;
	};
	const large = end - from > .5 ? 1 : 0;
	return `M${point(out, from)}A${r(out)} ${r(out)} 0 ${large} 1 ${point(out, end)}L${point(inn, end)}A${r(inn)} ${r(inn)} 0 ${large} 0 ${point(inn, from)}Z`;
}
// charts/lines.tsx
/** The points up to `end`, with the last one where the line is cut off. */
function upTo(points, end) {
	const kept = points.filter((p) => p.x <= end + 1e-6);
	const next = points[kept.length];
	const last = kept.at(-1);
	if (!next || !last || end - last.x < 1e-6) return kept;
	const part = (end - last.x) / (next.x - last.x);
	return [...kept, {
		...last,
		x: end,
		y: mix(last.y, next.y, part),
		floor: mix(last.floor, next.floor, part),
		value: mix(last.value, next.value, part)
	}];
}
var path = (points) => points.map((p, i) => `${i ? "L" : "M"}${r(p.x)} ${r(p.y)}`).join("");
/** Move labels apart so that none is on top of another, and keep them between two heights. */
function apart(at, room, top, bottom) {
	const order = at.map((y, i) => ({
		y,
		i
	})).sort((a, b) => a.y - b.y);
	order.forEach((label, n) => {
		if (n > 0) label.y = Math.max(label.y, order[n - 1].y + room);
	});
	let limit = bottom;
	for (const label of order.reverse()) {
		label.y = Math.max(top, Math.min(label.y, limit));
		limit = label.y - room;
	}
	const out = [...at];
	for (const { y, i } of order) out[i] = y;
	return out;
}
/** A line for each series: `<LineChart data-dc-id="visits" rows="visits.csv" value={['web', 'app']} />`. */
var LineChart = (props) => /* @__PURE__ */ jsx(Lines, {
	...props,
	filled: false,
	stacked: false
});
/** Like a line chart, with what is under the lines filled. */
var AreaChart = ({ stacked = true, ...props }) => /* @__PURE__ */ jsx(Lines, {
	...props,
	filled: true,
	stacked,
	zero: true
});
function Lines({ filled, stacked = false, zero, ...props }) {
	const area = areaOf(props);
	const grid = useGrid(area.id, props);
	const { part, ground } = useBuild(area.id);
	const { x, y, width, height, size } = area;
	const count = grid.room.length;
	const piled = stacked && count > 1;
	const items = [...grid.items].sort((a, b) => a.place - b.place);
	const ends = grid.given.flat().flatMap((v) => piled && v.length ? [sum(v)] : v);
	const [least, greatest] = ends.length ? [Math.min(...ends), Math.max(...ends)] : [0, 1];
	const from0 = zero ?? (least >= 0 && least < greatest * .6);
	const marks = ticks(from0 ? Math.min(0, least) : least, from0 ? Math.max(0, greatest) : greatest, Math.max(2, Math.min(5, Math.floor(height / (size * 3)))));
	const [low, high] = [marks[0], marks.at(-1)];
	const format = scaleWriter(props, grid, marks);
	const gutter = Math.max(...marks.map((tick) => widthOf(format(tick), size * .85))) + size * .6;
	const named = !piled && count > 1 && count <= 4;
	const says = grid.room.map((_, n) => {
		const longest = Math.max(...grid.all.map((s) => widthOf(grid.write(s.at(-1)?.[n] ?? 0), size, true)));
		const name = Math.max(...grid.every.map((series) => widthOf(series[n] ?? "", size)));
		return named ? Math.max(longest, Math.min(name, width * .22)) : longest;
	});
	const beside = piled ? size : Math.max(...says) + size * .8;
	const top = y + (named ? size * .4 : legendHeight(grid, area) + size * .6);
	const bottom = y + height - size * 1.8;
	const [left, right] = [x + gutter, x + width - beside];
	const up = (value) => bottom - (value - low) / (high - low) * (bottom - top);
	const step = grid.most > 1 ? (right - left) / (grid.most - 1) : 0;
	const lines = grid.series.map((_, n) => items.flatMap((item) => {
		if (!item.known[n]) return [];
		const base = piled ? sum(item.values.slice(0, n)) : Math.max(low, Math.min(0, high));
		const value = piled ? item.values[n] : mix(base, item.held[n], item.grown[n]);
		const top = piled ? base + value : value;
		return [{
			x: grid.most > 1 ? left + item.place * step : (left + right) / 2,
			y: up(top),
			floor: up(base),
			value,
			id: item.id,
			name: item.name
		}];
	}));
	const drawn = lines.map((points, n) => {
		const far = clamp(part(piled ? 0 : n));
		const end = points[0] ? mix(points[0].x, points.at(-1).x, far) : 0;
		return {
			points: far > 0 ? upTo(points, end) : [],
			far
		};
	});
	const room = named ? size * 2.5 : size * 1.4;
	const last = lines.map((points) => points.at(-1)?.y ?? bottom);
	const free = apart(last, room, top + size * .5, bottom - (named ? size : 0));
	const labels = drawn.map(({ points, far }, n) => (points.at(-1)?.y ?? bottom) + (free[n] - last[n]) * clamp(far * 4 - 3));
	const every = nameEvery(items, step, size);
	const litSeries = grid.series.some((name) => grid.picked(name));
	return /* @__PURE__ */ jsxs(Whole, {
		area,
		children: [
			!named && /* @__PURE__ */ jsx(Legend, {
				grid,
				area,
				there: ground
			}),
			marks.map((tick) => /* @__PURE__ */ jsxs("g", {
				opacity: r(ground),
				children: [/* @__PURE__ */ jsx("line", {
					x1: r(left),
					x2: r(right),
					y1: r(up(tick)),
					y2: r(up(tick)),
					stroke: tick === 0 ? color.borderStrong ?? rule() : rule(),
					strokeWidth: 2
				}), /* @__PURE__ */ jsx(Words, {
					x: left - size * .5,
					y: up(tick) + size * .3,
					size: r(size * .85),
					anchor: "end",
					fill: soft(),
					children: format(tick)
				})]
			}, tick)),
			items.map((item, i) => {
				const lit = grid.picked(item.name);
				const near = items.some((o, k) => grid.picked(o.name) && k !== i && Math.abs(k - i) < every);
				if (!lit && (i % every !== 0 || near)) return null;
				const at = grid.most > 1 ? left + item.place * step : (left + right) / 2;
				const edge = grid.most > 1 && at - widthOf(item.name, size) / 2 < x;
				return /* @__PURE__ */ jsx(Words, {
					x: edge ? x : at,
					y: y + height - size * .3,
					anchor: edge ? "start" : "middle",
					fill: lit ? ink() : soft(),
					bold: lit,
					opacity: ground * item.there,
					children: item.name
				}, item.id);
			}),
			drawn.map(({ points, far }, n) => {
				const last = points.at(-1);
				if (!last || far <= 0) return null;
				const back = litSeries && !grid.picked(grid.series[n]);
				const tint = blend(grid.accent, grid.tint(n), grid.several);
				const floor = [...points].reverse().map((p) => `L${r(p.x)} ${r(p.floor)}`);
				return /* @__PURE__ */ jsxs("g", {
					opacity: grid.room[n] < 1 ? r(grid.room[n]) : void 0,
					children: [
						/* @__PURE__ */ jsxs("g", {
							opacity: back ? .35 : 1,
							children: [filled && /* @__PURE__ */ jsx("path", {
								d: `${path(points)}${floor.join("")}Z`,
								fill: tint,
								opacity: piled ? .85 : .18
							}), /* @__PURE__ */ jsx("path", {
								d: path(points),
								fill: "none",
								stroke: piled ? paper() : back ? quiet() : tint,
								strokeWidth: piled ? 3 : back ? 4 : 6,
								strokeLinejoin: "round",
								strokeLinecap: "round"
							})]
						}),
						!piled && /* @__PURE__ */ jsxs(Fragment, { children: [
							last.x < right - 1 && far >= 1 ? null : /* @__PURE__ */ jsx("circle", {
								cx: r(last.x),
								cy: r(last.y),
								r: 10,
								fill: tint,
								stroke: paper(),
								strokeWidth: 4
							}),
							/* @__PURE__ */ jsx(Words, {
								x: last.x + size * .6,
								y: labels[n] + size * (named ? 0 : .36),
								bold: true,
								opacity: back ? .6 : 1,
								children: grid.write(last.value)
							}),
							named && /* @__PURE__ */ jsx(Words, {
								x: last.x + size * .6,
								y: labels[n] + size * 1.15,
								fill: soft(),
								opacity: clamp(far * 4 - 3),
								children: cut(grid.said[n], Math.max(...says) + 1, size)
							})
						] }),
						!piled && lines[n].map((p, i, all) => ({
							...p,
							under: isLow(all, i, bottom - size * 1.8)
						})).filter((p) => grid.picked(p.name) && p.x <= last.x + .5).map((p) => /* @__PURE__ */ jsxs("g", { children: [/* @__PURE__ */ jsx("circle", {
							cx: r(p.x),
							cy: r(p.y),
							r: 14,
							fill: tint,
							stroke: paper(),
							strokeWidth: 5
						}), p.x < right - widthOf(grid.write(p.value), size) && /* @__PURE__ */ jsx(Words, {
							x: p.x,
							y: p.under ? p.y + size * 1.6 : p.y - size * .8,
							size: r(size * 1.2),
							anchor: "middle",
							bold: true,
							children: grid.write(p.value)
						})] }, p.id))
					]
				}, n);
			})
		]
	});
}
/** Whether the line comes down to a point and goes up from it, so that only what is under it is free. */
var isLow = (points, i, lowest) => {
	const beside = [points[i - 1], points[i + 1]].flatMap((p) => p ? [p.y] : []);
	const y = points[i].y;
	return beside.length > 0 && beside.every((other) => other < y) && y <= lowest;
};
var sum = (values) => values.reduce((a, b) => a + b, 0);
/** The axis is written like the values, with only the decimals that its own numbers need. */
function scaleWriter(props, grid, marks) {
	const { decimals: _, ...format } = grid.format;
	const most = Math.max(0, ...grid.all.flat(2).map(Math.abs)) * (format.times ?? 1);
	const write = writer(format, marks, props.short ?? most >= 1e5);
	const zero = writer(format, [0]);
	return (tick) => tick === 0 ? zero(0) : write(tick);
}
/** Which names have room: every one, every second one, and so on. */
function nameEvery(items, step, size) {
	const widest = Math.max(0, ...items.map((item) => widthOf(item.name, size)));
	return step > 0 ? Math.max(1, Math.ceil((widest + size * .8) / step)) : 1;
}
// charts/values.tsx
/** The row that a name or a place stands for. `last` is the last one, and `total` all together. */
function rowAt(rows, at, label) {
	const names = columnOf(rows, label, "text");
	const n = typeof at === "number" ? at < 0 ? rows.length + at : at : (() => {
		const found = rows.findIndex((row) => wordsIn(row, names.name) === at);
		return found < 0 && at === "last" ? rows.length - 1 : found;
	})();
	const row = rows[n];
	if (!row) throw new Error(`The rows have no row "${at}".`);
	return {
		row,
		n
	};
}
/** How a number is written: as its own cell is, or else as its column is. */
var formatAt = (rows, n, column) => rows.formats?.[n]?.[column.name] ?? column;
function readOne(source, at, value, label) {
	const rows = rowsOf(source);
	const column = columnOf(rows, value, "number", label ?? (!(typeof at === "number" || at === "last" || at === "total") || rows.length > 1 ? columnOf(rows, label, "text").name : void 0));
	if (at === "total" && !rows.some((row) => Object.values(row).includes("total"))) {
		const all = rows.map((row) => numberIn(row, column.name) ?? 0);
		return {
			number: Number(all.reduce((a, b) => a + b, 0).toPrecision(12)),
			format: column
		};
	}
	const { row, n } = rowAt(rows, at, label);
	const number = numberIn(row, column.name);
	if (number === null) throw new Error(`"${column.name}" has no number in the row "${at}".`);
	return {
		number,
		format: formatAt(rows, n, column)
	};
}
/** One number from the rows, counting up: `<CountUp data-dc-id="now" rows="days.csv" row="October" />`. */
function CountUp(props) {
	const id = props["data-dc-id"] ?? "count";
	const { part } = useBuild(id);
	const states = props.states?.length ? props.states : [{}];
	const read = states.map((own) => {
		const one = {
			rows: props.rows,
			label: props.label,
			value: props.value,
			row: props.row,
			...own
		};
		return readOne(one.rows, one.row ?? 0, one.value, one.label);
	});
	const [from, to, far] = useStates(id, states.length);
	const grown = part(0);
	const now = mix(read[from].number, read[to].number, far);
	const start = props.from ?? 0;
	const write = writer(read[0].format, read.map((one) => one.number), props.short);
	return /* @__PURE__ */ jsxs("text", {
		"data-dc-id": id,
		x: props.x ?? 960,
		y: props.y ?? 600,
		fontFamily: font.sans,
		fontSize: props.size ?? 240,
		fontWeight: props.weight ?? 600,
		textAnchor: props.anchor ?? "middle",
		fill: props.fill ?? ink(),
		opacity: grown < .999 ? r(clamp(grown * 6)) : void 0,
		children: [
			props.before ?? "",
			write(mix(start, now, grown)),
			props.after ?? ""
		]
	});
}
/** A few numbers beside each other, with what each one is under it. */
function ValueStrip(props) {
	const area = areaOf({
		height: 260,
		y: 410,
		...props
	});
	const { part } = useBuild(area.id);
	const states = props.states?.length ? props.states : [{}];
	const [from, to, far] = useStates(area.id, states.length);
	const read = states.map((own) => {
		const { rows: source, label, value } = {
			rows: props.rows,
			label: props.label,
			value: props.value,
			...own
		};
		const rows = rowsOf(source);
		if (Array.isArray(value)) {
			const { row, n } = rowAt(rows, props.row ?? "last", label);
			return value.map((name) => {
				const column = columnOf(rows, name, "number");
				return {
					name,
					number: numberIn(row, column.name),
					format: formatAt(rows, n, column)
				};
			});
		}
		const names = columnOf(rows, label, "text");
		const column = columnOf(rows, value, "number", names.name);
		return rows.map((row, n) => ({
			name: wordsIn(row, names.name),
			number: numberIn(row, column.name),
			format: formatAt(rows, n, column)
		}));
	});
	const [a, b] = [read[from], read[to]];
	const count = Math.max(...read.map((one) => one.length));
	const band = area.width / count;
	const picks = usePick(area.id, props.pick);
	const most = Math.max(0, ...read.flat().map((one) => Math.abs(one.number ?? 0)));
	const short = props.short ?? most >= 1e5;
	const said = Array.from({ length: count }, (_, n) => {
		const all = read.flatMap((one) => one[n]?.number ?? []);
		const write = writer((a[n] ?? b[n])?.format ?? {}, all, short);
		return {
			write,
			longest: Math.max(0, ...all.map((v) => widthOf(write(v), 1, true)))
		};
	});
	const size = Math.min(area.height * .5, ...said.map((s) => band * .84 / Math.max(1, s.longest)));
	return /* @__PURE__ */ jsx(Whole, {
		area,
		children: said.map(({ write }, n) => {
			const grown = part(n);
			const [was, will] = [a[n] ?? b[n], b[n] ?? a[n]];
			const there = mix(Number(n < a.length), Number(n < b.length), far);
			if (!was || !will || grown <= 0 || there <= 0) return null;
			const left = area.x + n * band;
			const name = (far > .5 ? will : was).name;
			const number = was.number === null || will.number === null ? null : mix(was.number, will.number, far);
			return /* @__PURE__ */ jsxs("g", {
				opacity: r(clamp(grown * 3) * there),
				children: [
					/* @__PURE__ */ jsx("line", {
						x1: r(left),
						x2: r(left),
						y1: r(area.y),
						y2: r(area.y + area.height * clamp(grown)),
						stroke: picks.includes(name) ? props.color ?? accent() : rule(),
						strokeWidth: picks.includes(name) ? 6 : 3
					}),
					/* @__PURE__ */ jsx(Words, {
						x: left + band * .08,
						y: area.y + area.height * .52,
						size: r(size),
						bold: true,
						fill: picks.includes(name) ? props.color ?? accent() : ink(),
						children: number === null ? "–" : write(number * grown)
					}),
					/* @__PURE__ */ jsx(Words, {
						x: left + band * .08,
						y: area.y + area.height * .52 + area.size * 1.6,
						fill: soft(),
						children: cut(name, band * .88, area.size)
					})
				]
			}, n);
		})
	});
}
/** A number in a column of words is written as it is, such as a year, or as the workbook has that cell. */
function asWord(row, column, number, own, short) {
	const more = own && (own.prefix || own.suffix || own.times);
	if (!own || !more && own.decimals === void 0) return wordsIn(row, column);
	return writer(own, [number], short, own.plain && !more)(number);
}
/** The rows as a table that builds up line by line. `pick` marks lines by their first word. */
function DataTable(props) {
	const area = areaOf(props);
	const { part, ground } = useBuild(area.id);
	const states = props.states?.length ? props.states : [{}];
	const [from, to, far] = useStates(area.id, states.length);
	const read = states.map((own) => rowsOf(own.rows ?? props.rows));
	const [a, b] = [read[from], read[to]];
	const columns = (props.columns ?? columnsOf(read[0]).map((c) => c.name)).map((name) => columnOf(read[0], name, "text"));
	const lines = Math.max(...read.map((rows) => rows.length));
	const tall = Math.min(area.height / (lines + 1), area.size * 2.4);
	const size = Math.min(area.size, tall * .56);
	const picks = usePick(area.id, props.pick);
	const first = columns[0]?.name ?? "";
	/** The row that a line shows now. A state can have fewer of them. */
	const shown = (n) => {
		const of = far > .5 && b[n] || !a[n] ? b : a;
		return of[n] && {
			of,
			row: of[n]
		};
	};
	const cells = columns.map((column) => {
		const write = writer(column, read.flatMap((rows) => rows.flatMap((row) => numberIn(row, column.name) ?? [])), props.short ?? false);
		const words = Array.from({ length: lines }, (_, n) => {
			const now = shown(n);
			if (!now) return "";
			const number = numberIn(now.row, column.name);
			const own = now.of.formats?.[n]?.[column.name];
			if (number === null) return wordsIn(now.row, column.name);
			if (column.type === "text") return asWord(now.row, column.name, number, own, props.short ?? false);
			const [was, will] = [numberIn(a[n], column.name), numberIn(b[n], column.name)];
			return (own ? writer(own, [was ?? number, will ?? number], props.short ?? false) : write)(mix(was ?? number, will ?? number, far));
		});
		const every = read.flatMap((rows) => rows.map((row, n) => {
			const number = numberIn(row, column.name);
			const own = rows.formats?.[n]?.[column.name];
			if (number === null) return wordsIn(row, column.name);
			if (column.type === "text") return asWord(row, column.name, number, own, props.short ?? false);
			return (own ? writer(own, [number], props.short ?? false) : write)(number);
		}));
		return {
			column,
			words,
			need: Math.max(widthOf(column.name, size * .9), ...every.map((word) => widthOf(word, size, true))) + size * 1.4
		};
	});
	const whole = cells.reduce((all, cell) => all + cell.need, 0);
	const stretch = area.width / whole;
	let left = area.x;
	const placed = cells.map((cell) => {
		const wide = cell.need * stretch;
		const at = {
			...cell,
			left,
			wide
		};
		left += wide;
		return at;
	});
	const right = (type) => type === "number";
	return /* @__PURE__ */ jsxs(Whole, {
		area,
		children: [
			placed.map(({ column, left, wide }) => /* @__PURE__ */ jsx(Words, {
				x: right(column.type) ? left + wide - size * .5 : left + size * .5,
				y: area.y + tall * .62,
				size: r(size * .9),
				anchor: right(column.type) ? "end" : "start",
				fill: soft(),
				opacity: ground,
				children: cut(column.name, wide - size, size * .9)
			}, column.name)),
			/* @__PURE__ */ jsx("line", {
				x1: r(area.x),
				x2: r(area.x + area.width * ground),
				y1: r(area.y + tall),
				y2: r(area.y + tall),
				stroke: soft(),
				strokeWidth: 3
			}),
			Array.from({ length: lines }, (_, n) => {
				const there = clamp(part(n)) * mix(Number(n < a.length), Number(n < b.length), far);
				if (there <= 0) return null;
				const top = area.y + tall * (n + 1);
				const row = shown(n)?.row;
				const lit = Boolean(row && [wordsIn(row, first), placed[0]?.words[n] ?? ""].some((w) => picks.includes(w)));
				return /* @__PURE__ */ jsxs("g", {
					opacity: r(there),
					children: [
						lit && /* @__PURE__ */ jsx("rect", {
							x: r(area.x),
							y: r(top + 2),
							width: r(area.width),
							height: r(tall - 4),
							fill: props.color ?? accent(),
							opacity: .12
						}),
						placed.map(({ column, words, left, wide }) => /* @__PURE__ */ jsx(Words, {
							x: right(column.type) ? left + wide - size * .5 : left + size * .5,
							y: top + tall / 2 + size * .36 + (1 - there) * tall * .3,
							size: r(size),
							anchor: right(column.type) ? "end" : "start",
							bold: lit,
							children: cut(words[n], wide - size * .6, size)
						}, column.name)),
						/* @__PURE__ */ jsx("line", {
							x1: r(area.x),
							x2: r(area.x + area.width),
							y1: r(top + tall),
							y2: r(top + tall),
							stroke: rule(),
							strokeWidth: 2
						})
					]
				}, n);
			})
		]
	});
}
export { AreaChart, BarChart, CountUp, DataTable, Diagram, Donut, LineChart, ValueStrip, Waterfall, rowsOf, turned };
