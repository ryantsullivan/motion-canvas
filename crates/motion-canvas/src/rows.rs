//! The rows that charts read: CSV, JSON, and a copy of a range that a workbook publishes. How a number
//! is written in the file is kept, so that a chart writes `$1,200` and `12%` as the file does.

use std::collections::HashMap;
use std::ops::Range;

use serde::Serialize;
use serde_json::{Map, Number, Value, json};

/// How the numbers of a column, or of one cell, are written.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Format {
    #[serde(skip_serializing_if = "String::is_empty")]
    pub prefix: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub suffix: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub decimals: Option<usize>,
    /// What a value is multiplied by, for a share such as 0.25 that is written as 25%.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub times: Option<f64>,
    /// A workbook writes it without anything between the thousands, such as an order number.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub plain: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Column {
    pub name: String,
    /// `number` or `text`. A column of years is text, since it names rows.
    #[serde(rename = "type")]
    pub kind: &'static str,
    #[serde(flatten)]
    pub format: Format,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Rows {
    pub columns: Vec<Column>,
    /// A number, a text, a boolean or null for each column.
    pub cells: Vec<Vec<Value>>,
    /// Formats of single cells, where a column has several.
    pub formats: Option<Vec<Vec<Option<Format>>>>,
    /// Where they were copied from, for a range that a workbook publishes.
    pub source: Option<Source>,
}

/// The `source` of a published range, with its name.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Source {
    pub workbook: String,
    pub name: String,
    pub range: String,
    pub hash: String,
}

/// The format of a range that a workbook publishes, as its file names it.
pub const PUBLISHED: &str = "sheet-range.v1";

/// Read the file of that name. The error reads on from the file's name.
pub fn read(name: &str, text: &str) -> Result<Rows, String> {
    match name.ends_with(".json") {
        true => read_json(text),
        false => read_csv(text),
    }
}

impl Rows {
    /// The rows as objects by column, for JavaScript.
    pub fn objects(&self) -> Vec<Value> {
        let names = || self.columns.iter().map(|column| column.name.clone());
        let row = |cells: &Vec<Value>| names().zip(cells.iter().cloned()).collect::<Map<_, _>>();
        self.cells.iter().map(|cells| Value::Object(row(cells))).collect()
    }

    pub fn column(&self, name: &str) -> Option<usize> {
        self.columns.iter().position(|column| column.name == name)
    }

    /// What `@data` has of the file.
    pub fn for_scene(&self) -> Value {
        let formats = self.formats.as_ref().map(|rows| {
            let row = |cells: &Vec<Option<Format>>| {
                let named = self.columns.iter().zip(cells);
                let some = named.filter_map(|(c, f)| Some((c.name.clone(), json!(f.as_ref()?))));
                Value::Object(some.collect())
            };
            rows.iter().map(row).collect::<Vec<_>>()
        });
        json!({ "rows": self.objects(), "columns": self.columns, "formats": formats })
    }
}

/// One field of a CSV file, with where it is in the text, quotes included.
#[derive(Debug)]
struct Field {
    text: String,
    span: Range<usize>,
}

/// The records of a CSV file as RFC 4180 has them, without blank lines.
fn records(text: &str) -> Vec<Vec<Field>> {
    let start = if text.starts_with('\u{feff}') { '\u{feff}'.len_utf8() } else { 0 };
    let mut out = Vec::new();
    let mut record: Vec<Field> = Vec::new();
    let (mut field, mut from) = (String::new(), start);
    // Inside quotes now, and whether this field had any.
    let (mut inside, mut quoted) = (false, false);
    let mut chars = text[start..].char_indices().map(|(at, c)| (at + start, c)).peekable();
    let end = |record: &mut Vec<Field>, field: &mut String, quoted: &mut bool, span| {
        let text = std::mem::take(field);
        let text = if *quoted { text } else { text.trim().to_string() };
        record.push(Field { text, span });
        *quoted = false;
    };
    // A blank line is no record, and a line with only `""` is one.
    let blank = |record: &[Field]| matches!(record, [only] if only.span.is_empty() || (only.text.is_empty() && !text[only.span.clone()].contains('"')));
    while let Some((at, c)) = chars.next() {
        if inside {
            match c {
                '"' if chars.peek().is_some_and(|(_, next)| *next == '"') => {
                    chars.next();
                    field.push('"');
                }
                '"' => inside = false,
                c => field.push(c),
            }
            continue;
        }
        match c {
            '"' if field.trim().is_empty() && !quoted => {
                (inside, quoted) = (true, true);
                field.clear();
            }
            ',' => {
                end(&mut record, &mut field, &mut quoted, from..at);
                from = at + 1;
            }
            '\r' | '\n' => {
                end(&mut record, &mut field, &mut quoted, from..at);
                from = at + 1;
                if c == '\r' && chars.peek().is_some_and(|(_, next)| *next == '\n') {
                    chars.next();
                    from += 1;
                }
                let done = std::mem::take(&mut record);
                if !blank(&done) {
                    out.push(done);
                }
            }
            c => field.push(c),
        }
    }
    if from < text.len() || !record.is_empty() {
        end(&mut record, &mut field, &mut quoted, from..text.len());
        if !blank(&record) {
            out.push(record);
        }
    }
    out
}

fn read_csv(text: &str) -> Result<Rows, String> {
    let mut records = records(text).into_iter();
    let head = records.next().ok_or("has no rows. Its first line names the columns")?;
    let names = unique(head.into_iter().map(|field| field.text).collect());
    let mut cells = Vec::new();
    let mut written: Vec<Vec<Format>> = names.iter().map(|_| Vec::new()).collect();
    for record in records {
        let mut texts = record.into_iter().map(|field| field.text);
        let row = written.iter_mut().map(|written| {
            let (value, format) = cell(&texts.next().unwrap_or_default());
            written.extend(format);
            value
        });
        cells.push(row.collect::<Vec<_>>());
    }
    let formats = written.iter().map(|all| common(all)).collect();
    Ok(table(names, cells, formats))
}

/// The columns with their types, worked out from what they hold.
fn table(names: Vec<String>, cells: Vec<Vec<Value>>, formats: Vec<Format>) -> Rows {
    let columns = names.into_iter().zip(formats).enumerate();
    let columns = columns.map(|(n, (name, format))| {
        let all = || cells.iter().map(|row| &row[n]).filter(|value| !value.is_null());
        let numbers = all().filter(|value| value.is_number()).count();
        let year = |v: &Value| {
            v.as_f64().is_some_and(|y| y.fract() == 0.0 && (1900.0..2100.0).contains(&y))
        };
        let years =
            n == 0 && format.prefix.is_empty() && format.suffix.is_empty() && all().all(year);
        let kind =
            if numbers > 0 && numbers * 2 >= all().count() && !years { "number" } else { "text" };
        Column { name, kind, format }
    });
    let columns = columns.collect();
    Rows { columns, cells, formats: None, source: None }
}

/// The names that a header gives, each different and none empty.
pub fn unique(given: Vec<String>) -> Vec<String> {
    let base = |(n, name): (usize, &String)| match name.trim() {
        "" => format!("column {}", n + 1),
        name => name.to_string(),
    };
    let bases: Vec<String> = given.iter().enumerate().map(base).collect();
    let mut out: Vec<String> = Vec::new();
    for (n, base) in bases.iter().enumerate() {
        let name = if bases[..n].contains(base) {
            let numbered = (2..).map(|n| format!("{base} {n}"));
            let mut free = numbered.filter(|name| !out.contains(name) && !bases.contains(name));
            free.next().expect("numbers never end")
        } else {
            base.clone()
        };
        out.push(name);
    }
    out
}

/// The format most of a column's numbers have, with the most decimals of any.
fn common(all: &[Format]) -> Format {
    let most = |of: fn(&Format) -> &String| {
        let mut counts: HashMap<&String, usize> = HashMap::new();
        all.iter().for_each(|format| *counts.entry(of(format)).or_default() += 1);
        // The first of those that are as common, so that the answer never varies.
        let best = counts.values().max().copied();
        all.iter().map(of).find(|text| counts.get(text).copied() == best).cloned()
    };
    Format {
        prefix: most(|f| &f.prefix).unwrap_or_default(),
        suffix: most(|f| &f.suffix).unwrap_or_default(),
        decimals: all.iter().filter_map(|f| f.decimals).max().map(|d| d.min(3)),
        ..Format::default()
    }
}

const CURRENCIES: &str = "$€£¥₹₩₽₺₪";

/// Read one cell: a number with how it is written, or else its text. An empty one is null.
pub fn cell(raw: &str) -> (Value, Option<Format>) {
    let text = raw.trim();
    if text.is_empty() {
        return (Value::Null, None);
    }
    match number(text) {
        Some((value, format)) => (value, Some(format)),
        None => (json!(text), None),
    }
}

/// A number as people write them, or nothing. `007` is a name and not seven.
pub fn number(text: &str) -> Option<(Value, Format)> {
    let science = text.contains(['e', 'E'])
        && text.starts_with(|c: char| c.is_ascii_digit() || "+-.".contains(c))
        && text.bytes().all(|b| b.is_ascii_digit() || b"+-.eE".contains(&b));
    if science {
        return Some((plain(text.parse().ok()?)?, Format::default()));
    }
    // As in accounts: (1,200) is less than nothing.
    let (body, mut less) = match text.strip_prefix('(').and_then(|text| text.strip_suffix(')')) {
        Some(body) => (body.trim(), true),
        None => (text, false),
    };
    let mut signs = usize::from(less);
    let mut sign = |body: &mut &str| {
        for (mark, minus) in [('-', true), ('\u{2212}', true), ('+', false)] {
            if let Some(rest) = body.strip_prefix(mark) {
                *body = rest.trim_start();
                signs += 1;
                less |= minus;
                return;
            }
        }
    };
    let mut body = body;
    sign(&mut body);
    let prefix = body.chars().next().filter(|c| CURRENCIES.contains(*c));
    if let Some(prefix) = prefix {
        body = body[prefix.len_utf8()..].trim_start();
        sign(&mut body);
    }
    if signs > 1 {
        return None;
    }
    let (digits, suffix) = match body.strip_suffix('%') {
        Some(digits) => (digits.trim_end(), "%"),
        None => (body, ""),
    };
    let (whole, part) = match digits.split_once('.') {
        Some((whole, part)) => (whole, Some(part)),
        None => (digits, None),
    };
    let only_digits = |text: &str| text.bytes().all(|b| b.is_ascii_digit());
    if part.is_some_and(|part| part.is_empty() || !only_digits(part)) {
        return None;
    }
    let mut groups = whole.split(',');
    let first = groups.next()?;
    let grouped = whole.contains(',');
    let right = only_digits(first)
        && (!grouped || (1..=3).contains(&first.len()))
        && groups.all(|group| group.len() == 3 && only_digits(group));
    let empty = first.is_empty() && part.is_none();
    let id = first.len() > 1 && first.starts_with('0') && part.is_none();
    if !right || empty || id {
        return None;
    }
    let value: f64 = format!("0{}", digits.replace(',', "")).parse().ok()?;
    let format = Format {
        prefix: prefix.map(String::from).unwrap_or_default(),
        suffix: suffix.into(),
        decimals: Some(part.map_or(0, str::len)),
        ..Format::default()
    };
    Some((plain(if less { -value } else { value })?, format))
}

/// A number as JSON, whole ones without a decimal point.
fn plain(value: f64) -> Option<Value> {
    if value.fract() == 0.0 && value.abs() < 9e15 {
        return Some(json!(value as i64));
    }
    Number::from_f64(value).map(Value::Number)
}

fn read_json(text: &str) -> Result<Rows, String> {
    let json: Value = serde_json::from_str(text.trim_start_matches('\u{feff}'))
        .map_err(|e| format!("is not JSON: {e}"))?;
    if json["format"] == PUBLISHED {
        return published(&json);
    }
    let shape = "must be a list of rows, each an object with the same fields, or a list of lists with \
                 the names of the columns first";
    let rows = json.as_array().filter(|rows| !rows.is_empty()).ok_or(shape)?;
    if rows.iter().all(Value::is_object) {
        let mut names: Vec<String> = Vec::new();
        for name in rows.iter().flat_map(|row| row.as_object().into_iter().flat_map(Map::keys)) {
            if !names.contains(name) {
                names.push(name.clone());
            }
        }
        let cells = rows.iter().map(|row| names.iter().map(|name| of_json(&row[name])).collect());
        let cells = cells.collect();
        let formats = names.iter().map(|_| Format::default()).collect();
        return Ok(table(names, cells, formats));
    }
    let lists: Option<Vec<&Vec<Value>>> = rows.iter().map(Value::as_array).collect();
    let lists = lists.ok_or(shape)?;
    let names = lists[0].iter().map(|name| match name {
        Value::String(name) => name.clone(),
        Value::Null => String::new(),
        other => other.to_string(),
    });
    let names = unique(names.collect());
    let row = |row: &&Vec<Value>| {
        (0..names.len()).map(|n| of_json(row.get(n).unwrap_or(&Value::Null))).collect()
    };
    let cells = lists[1..].iter().map(row).collect();
    let formats = names.iter().map(|_| Format::default()).collect();
    Ok(table(names, cells, formats))
}

/// A value of a JSON file as a cell. A date is its text, and an error of a workbook is nothing.
fn of_json(value: &Value) -> Value {
    match value {
        Value::Object(fields) => fields.get("date").cloned().unwrap_or(Value::Null),
        Value::Array(_) => json!(value.to_string()),
        value => value.clone(),
    }
}

fn published(json: &Value) -> Result<Rows, String> {
    let list = |of: &Value| of.as_array().cloned().unwrap_or_default();
    let columns = list(&json["columns"]);
    if columns.is_empty() {
        return Err("has no columns".into());
    }
    let text = |of: &Value| of.as_str().unwrap_or_default().to_string();
    let names = unique(columns.iter().map(|column| text(&column["name"])).collect());
    let cells = list(&json["rows"]);
    let cells = cells.iter().map(|row| (0..names.len()).map(|n| of_json(&row[n])).collect());
    let cells = cells.collect();
    let formats = columns.iter().map(|column| excel(&text(&column["format"]))).collect();
    let mut rows = table(names, cells, formats);
    // The workbook knows better what a column is.
    for (column, given) in rows.columns.iter_mut().zip(&columns) {
        match given["type"].as_str() {
            Some("number") => column.kind = "number",
            Some("text" | "date" | "boolean") => column.kind = "text",
            _ => {}
        }
    }
    let own = list(&json["formats"]);
    if !own.is_empty() {
        let cell = |cell: &Value| cell.as_str().map(excel);
        let wide = rows.columns.len();
        let row = |n: usize| (0..wide).map(|c| own.get(n).and_then(|row| cell(&row[c]))).collect();
        rows.formats = Some((0..rows.cells.len()).map(row).collect());
    }
    let source = &json["source"];
    rows.source = Some(Source {
        workbook: text(&source["workbook"]),
        name: text(&json["name"]),
        range: text(&source["range"]),
        hash: text(&source["hash"]),
    });
    Ok(rows)
}

/// What a workbook's number format puts around a number, such as `$#,##0.0` or `0%`.
fn excel(format: &str) -> Format {
    let mut out = Format::default();
    let section = format.split(';').next().unwrap_or_default();
    if section.is_empty() || section.eq_ignore_ascii_case("general") || section == "@" {
        return out;
    }
    let (mut digits, mut point, mut decimals, mut thousands) = (false, false, 0, 0);
    let mut grouped = false;
    let mut chars = section.chars().peekable();
    let put = |out: &mut Format, digits: bool, c: char| match digits {
        true => out.suffix.push(c),
        false => out.prefix.push(c),
    };
    while let Some(c) = chars.next() {
        match c {
            '"' => chars.by_ref().take_while(|c| *c != '"').for_each(|c| put(&mut out, digits, c)),
            '\\' => chars.next().into_iter().for_each(|c| put(&mut out, digits, c)),
            // Room as wide as the next letter, and a letter to fill with.
            '_' | '*' => drop(chars.next()),
            // `[$€-407]` is a currency, and `[Red]` a color.
            '[' => {
                let inside: String = chars.by_ref().take_while(|c| *c != ']').collect();
                if let Some(sign) = inside.strip_prefix('$') {
                    let sign = sign.split('-').next().unwrap_or_default();
                    sign.chars().for_each(|c| put(&mut out, digits, c));
                }
            }
            '0' | '#' | '?' => {
                digits = true;
                grouped |= thousands > 0;
                thousands = 0;
                decimals += usize::from(point && c == '0');
            }
            '.' => point = true,
            ',' if digits => thousands += 1,
            '%' => {
                out.times = Some(100.0);
                out.suffix.push('%');
            }
            '(' | ')' => {}
            c => put(&mut out, digits, c),
        }
    }
    if thousands > 0 {
        out.times = Some(out.times.unwrap_or(1.0) / 1000f64.powi(thousands));
    }
    out.decimals = digits.then_some(decimals);
    out.plain = digits && !grouped;
    (out.prefix, out.suffix) = (out.prefix.trim_start().into(), out.suffix.trim_end().into());
    out
}

/// A change to a CSV file that leaves the rest of it as it is written.
#[derive(Clone, Debug, PartialEq, serde::Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Change {
    /// Write a cell. The row counts from 0, without the line that names the columns, which is `head`.
    Set {
        row: Option<usize>,
        column: usize,
        text: String,
    },
    /// Add an empty row after this one, or as the first.
    AddRow {
        after: Option<usize>,
    },
    RemoveRow {
        row: usize,
    },
    AddColumn {
        name: String,
    },
}

/// A cell of a JSON file as words.
pub fn plain_text(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(text) => text.clone(),
        other => other.to_string(),
    }
}

/// The cells of a CSV file as they are written, the names of the columns first.
pub fn written(text: &str) -> Vec<Vec<String>> {
    let records = records(text).into_iter();
    let mut out: Vec<Vec<String>> =
        records.map(|record| record.into_iter().map(|field| field.text).collect()).collect();
    let wide = out.first().map_or(0, Vec::len);
    out.iter_mut().for_each(|row| row.resize(wide, String::new()));
    out
}

fn quoted(text: &str) -> String {
    let plain = !text.contains([',', '"', '\n', '\r']) && text.trim() == text;
    if plain { text.into() } else { format!("\"{}\"", text.replace('"', "\"\"")) }
}

pub fn change(text: &str, change: &Change) -> Result<String, String> {
    let all = records(text);
    let line = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let wide = all.first().map_or(0, Vec::len);
    let gone = |row: usize| format!("There is no row {} in these rows.", row + 1);
    let end = |record: &[Field]| record.last().map_or(0, |field| field.span.end);
    let mut out = text.to_string();
    match change {
        Change::Set { row, column, text } => {
            let record = match row {
                None => all.first(),
                Some(row) => all.get(row + 1),
            };
            let record = record.ok_or_else(|| gone(row.unwrap_or_default()))?;
            if *column >= wide {
                return Err("There is no such column in these rows.".into());
            }
            match record.get(*column) {
                Some(field) if field.text == *text => {}
                Some(field) => out.replace_range(field.span.clone(), &quoted(text)),
                // A short line has no such field yet.
                None => {
                    let commas = ",".repeat(column + 1 - record.len());
                    out.insert_str(end(record), &format!("{commas}{}", quoted(text)));
                }
            }
            // A line of one empty field would read as no line.
            if wide == 1 && text.is_empty() && row.is_some() {
                return Err(
                    "The only cell of a row cannot be empty. Remove the row instead.".into()
                );
            }
        }
        Change::AddRow { after } => {
            let before = match after {
                None => all.first(),
                Some(row) => all.get(row + 1),
            };
            let before = before.ok_or_else(|| gone(after.unwrap_or_default()))?;
            let empty = if wide == 1 { "\"\"".into() } else { ",".repeat(wide - 1) };
            out.insert_str(end(before), &format!("{line}{empty}"));
        }
        Change::RemoveRow { row } => {
            let record = all.get(row + 1).ok_or_else(|| gone(*row))?;
            // With the break before it, so that the last line of the file ends as it did.
            out.replace_range(end(&all[*row])..end(record), "");
        }
        Change::AddColumn { name } => {
            for (n, record) in all.iter().enumerate().rev() {
                let commas = ",".repeat((wide + 1).saturating_sub(record.len()).max(1));
                let name = if n == 0 { quoted(name) } else { String::new() };
                out.insert_str(end(record), &format!("{commas}{name}"));
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_numbers_as_people_write_them() {
        let read = |text: &str| cell(text).0;
        assert_eq!(read("1,200"), json!(1200));
        assert_eq!(read("($1,200.50)"), json!(-1200.5));
        assert_eq!(read("-$3"), json!(-3));
        assert_eq!(read("\u{2212}4"), json!(-4));
        assert_eq!(read("12.5%"), json!(12.5));
        assert_eq!(read(".5"), json!(0.5));
        assert_eq!(read("1e3"), json!(1000));
        assert_eq!(read(" "), Value::Null);
        for text in ["007", "1,20", "--3", "12 kg", "1.2.3", "3.", "$", "(-3)", "2027-01-02", "é"]
        {
            assert_eq!(read(text), json!(text), "{text}");
        }
        assert_eq!(
            cell("$1.50").1.unwrap(),
            Format { prefix: "$".into(), decimals: Some(2), ..Default::default() }
        );
    }

    #[test]
    fn reads_a_csv_file() {
        let rows = read("a.csv", "\u{feff}Year,Sales,Sales,\r\n2026,\"$1,200\",\"a \"\"b\"\"\"\r\n\r\n2027,$900.5,\"x\ny\",9").unwrap();
        let names: Vec<_> = rows.columns.iter().map(|c| (&*c.name, c.kind)).collect();
        assert_eq!(
            names,
            [("Year", "text"), ("Sales", "number"), ("Sales 2", "text"), ("column 4", "number")]
        );
        assert_eq!(rows.cells[0], [json!(2026), json!(1200), json!("a \"b\""), Value::Null]);
        assert_eq!(rows.cells[1], [json!(2027), json!(900.5), json!("x\ny"), json!(9)]);
        assert_eq!(
            rows.columns[1].format,
            Format { prefix: "$".into(), decimals: Some(1), ..Default::default() }
        );
        assert!(read("a.csv", "\n").is_err());
    }

    #[test]
    fn reads_json_of_both_shapes() {
        let objects = read("a.json", r#"[{"m":"Jan","v":1},{"m":"Feb","w":2.5}]"#).unwrap();
        assert_eq!(
            objects.cells,
            [[json!("Jan"), json!(1), Value::Null], [json!("Feb"), Value::Null, json!(2.5)]]
        );
        let lists = read("a.json", r#"[["m","v"],["Jan",1],["Feb"]]"#).unwrap();
        assert_eq!(lists.cells, [[json!("Jan"), json!(1)], [json!("Feb"), Value::Null]]);
        for bad in ["{}", "[]", "[1]", "nope"] {
            assert!(read("a.json", bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn reads_a_published_range() {
        let text = r#"{"format":"sheet-range.v1","name":"plan","source":{"workbook":"plan.sheet","range":"Plan!A1:B3","hash":"h1"},
            "columns":[{"name":"What","type":"text"},{"name":"2027","type":"number","format":"0.0%"}],
            "rows":[["Share",0.25],["Sales",1200],["Lost",{"error":"DIV0"}]],
            "formats":[[null,null],[null,"$#,##0;($#,##0)"],[null,null]]}"#;
        let rows = read("a.json", text).unwrap();
        assert_eq!(
            rows.columns[1].format,
            Format {
                suffix: "%".into(),
                decimals: Some(1),
                times: Some(100.0),
                plain: true,
                ..Default::default()
            }
        );
        assert_eq!(rows.formats.as_ref().unwrap()[1][1].as_ref().unwrap().prefix, "$");
        assert_eq!(rows.cells[2][1], Value::Null);
        assert_eq!(rows.source.as_ref().unwrap().hash, "h1");
    }

    #[test]
    fn reads_the_number_formats_of_workbooks() {
        let millions = excel("[$€-407]#,##0.0,,\"M\"");
        assert_eq!((&*millions.prefix, &*millions.suffix, millions.decimals), ("€", "M", Some(1)));
        assert!((millions.times.unwrap() - 1e-6).abs() < 1e-15);
        assert_eq!(excel("General"), Format::default());
        assert_eq!(excel("0 \"days\"").suffix, " days");
        assert!(excel("0").plain && excel("0.00").plain && !excel("#,##0").plain);
    }

    #[test]
    fn changes_a_csv_file_and_keeps_the_rest() {
        let text = "month, days\nJan,\"14\"\nFeb\n";
        let set =
            |row, column, to: &str| change(text, &Change::Set { row, column, text: to.into() });
        assert_eq!(set(Some(0), 1, "15").unwrap(), "month, days\nJan,15\nFeb\n");
        assert_eq!(set(Some(1), 1, "a, b").unwrap(), "month, days\nJan,\"14\"\nFeb,\"a, b\"\n");
        assert_eq!(set(None, 0, "when").unwrap(), "when, days\nJan,\"14\"\nFeb\n");
        assert_eq!(set(Some(0), 1, "14").unwrap(), text);
        assert!(set(Some(2), 0, "x").is_err() && set(Some(0), 2, "x").is_err());
        let add = |after| change(text, &Change::AddRow { after }).unwrap();
        assert_eq!(add(None), "month, days\n,\nJan,\"14\"\nFeb\n");
        assert_eq!(add(Some(1)), "month, days\nJan,\"14\"\nFeb\n,\n");
        assert_eq!(change(text, &Change::RemoveRow { row: 0 }).unwrap(), "month, days\nFeb\n");
        assert_eq!(
            change(text, &Change::AddColumn { name: "target".into() }).unwrap(),
            "month, days,target\nJan,\"14\",\nFeb,,\n"
        );
        assert_eq!(written(text), [["month", "days"], ["Jan", "14"], ["Feb", ""]]);
    }
}
