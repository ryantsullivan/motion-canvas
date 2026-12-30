//! What a scene takes from its kit: the colours, chart colours and fonts that it imports from `@kit`, and
//! the font files. The page and the renderer get the same ones, so a clip exports as it plays.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use canvas_engine::kits::{Kit, css_value};
use canvas_motion::FontFace;
use clip_model::{Clip, Theme};
use serde_json::{Map, Value, json};

use crate::{letters, own_colors};

/// The name scenes import it by.
pub const MODULE: &str = "@kit";

/// A colour that every kit has, since the neutral tokens stand in for what a kit leaves out.
const PAPER: &str = "canvas";

/// A kit as scenes see it.
#[derive(Clone, Debug)]
pub struct Style {
    /// By name, as `@kit` exports them: `textMuted` for the token `color.text-muted`.
    pub colors: Map<String, Value>,
    pub chart: Vec<String>,
    /// `sans`, `serif` and `mono`, as font stacks.
    pub fonts: Map<String, Value>,
    pub theme: &'static str,
    faces: Vec<FontFace>,
    /// The characters of each file at the end of `faces` that is not the kit's.
    ranges: Vec<String>,
}

impl Style {
    /// The look of a clip: that of its kit, with the clip's own colors.
    pub fn of(clip: &Clip, kit: Option<&Kit>) -> (Self, Vec<String>) {
        let (mut style, problems) = Self::read(kit, &own_colors::theme(clip, kit));
        own_colors::put(clip, kit, &mut style.colors);
        style.chart = chart(&style.colors);
        (style, problems)
    }

    /// Read the kit's tokens and fonts. The second part says what could not be read.
    pub fn read(kit: Option<&Kit>, theme: &Theme) -> (Self, Vec<String>) {
        let (tokens, mut problems) = match kit {
            Some(kit) => kit.read_tokens(),
            None => (canvas_engine::kits::Tokens::neutral(), Vec::new()),
        };
        let (theme, themed) = match theme {
            Theme::Dark => ("dark", &tokens.dark),
            _ => ("light", &tokens.light),
        };
        let mut colors = Map::new();
        for group in [&tokens.base, themed] {
            for (name, token) in group["color"].as_object().into_iter().flatten() {
                if let Some(value) = token.get("$value") {
                    colors.insert(camel(name), json!(css_value(value)));
                }
            }
        }
        let chart = chart(&colors);
        let mut fonts = Map::new();
        for (name, token) in tokens.base["font"].as_object().into_iter().flatten() {
            if let Some(value) = token.get("$value") {
                fonts.insert(camel(name), json!(css_value(value)));
            }
        }
        let mut faces = Vec::new();
        for font in kit.into_iter().flat_map(|kit| &kit.fonts) {
            let file = kit.and_then(|kit| kit.file(&font.file));
            match file.and_then(|file| std::fs::read(file).ok()) {
                Some(data) => faces.push(FontFace {
                    family: font.family.clone(),
                    weight: weights(&font.weight),
                    italic: font.italic,
                    data,
                }),
                None => problems.push(format!("The kit's font file `{}` is missing.", font.file)),
            }
        }
        for (_, stack) in &mut fonts {
            *stack = json!(with_letters(stack.as_str().unwrap_or_default(), &faces));
        }
        (Self { colors, chart, fonts, theme, faces, ranges: Vec::new() }, problems)
    }

    /// The same look, with fonts for what the kit's cannot write in these texts.
    pub fn writing(mut self, texts: &str) -> Self {
        self.faces.truncate(self.faces.len() - self.ranges.len());
        let letters = letters::needed(&self.faces, texts);
        self.ranges = letters.iter().map(|it| it.range.clone()).collect();
        self.faces.extend(letters.into_iter().map(|it| it.face));
        self
    }

    /// What scenes can import, for Claude to write them with. Colours that are only for code and for
    /// wireframes are there too, and not worth naming.
    pub fn names(&self) -> Value {
        let plain = |name: &&String| {
            !["syntax", "wire", "callout", "chart"].iter().any(|kind| name.starts_with(kind))
        };
        let colors: Map<String, Value> = self
            .colors
            .iter()
            .filter(|(name, _)| plain(name))
            .map(|(name, value)| (name.clone(), value.clone()))
            .collect();
        json!({ "import": MODULE, "color": colors, "chart": self.chart, "font": self.fonts, "theme": self.theme })
    }

    /// The code of `@kit`.
    pub fn module(&self) -> String {
        let Self { colors, chart, fonts, theme, .. } = self;
        format!(
            "export const color = {};\nexport const chart = {};\nexport const font = {};\nexport const theme = {};\n",
            json!(colors),
            json!(chart),
            json!(fonts),
            json!(theme),
        )
    }

    /// The colour behind a scene that does not fill its frame, always as `#rrggbb`: the renderer
    /// reads no other kind.
    pub fn paper(&self) -> &str {
        let plain = |color: &&str| {
            color.strip_prefix('#').is_some_and(|digits| {
                digits.len() == 6 && digits.bytes().all(|b| b.is_ascii_hexdigit())
            })
        };
        let own = self.colors.get(PAPER).and_then(Value::as_str).filter(plain);
        own.unwrap_or(if self.theme == "dark" { "#111111" } else { "#ffffff" })
    }

    /// The font for plain words.
    pub fn sans(&self) -> &str {
        self.fonts.get("sans").and_then(Value::as_str).unwrap_or("Letters, sans-serif")
    }

    pub fn faces(&self) -> &[FontFace] {
        &self.faces
    }

    /// The kit's fonts as a stylesheet that holds them whole, for a frame that can load nothing.
    pub fn font_css(&self) -> String {
        let (kit, _) = self.faces.split_at(self.faces.len() - self.ranges.len());
        kit.iter().map(|face| rule(face, None)).collect()
    }

    /// The same for the files that fill in what the kit's cannot write.
    pub fn letters_css(&self) -> String {
        let (_, letters) = self.faces.split_at(self.faces.len() - self.ranges.len());
        letters.iter().zip(&self.ranges).map(|(face, range)| rule(face, Some(range))).collect()
    }
}

fn chart(colors: &Map<String, Value>) -> Vec<String> {
    let colors = (1..).map_while(|n| Some(colors.get(&format!("chart{n}"))?.as_str()?.into()));
    colors.collect()
}

fn rule(face: &FontFace, range: Option<&str>) -> String {
    // A name with a quote or a backslash in it would end the rule early.
    let family = face.family.replace(['"', '\\', '\n', '<'], "");
    let (from, to) = face.weight;
    let style = if face.italic { "italic" } else { "normal" };
    let range = range.map(|range| format!("unicode-range:{range};")).unwrap_or_default();
    format!(
        "@font-face{{font-family:\"{family}\";font-weight:{from} {to};font-style:{style};{range}src:url(data:font/woff2;base64,{})}}\n",
        STANDARD.encode(&face.data)
    )
}

/// A font stack in which the letters of other scripts come right after the fonts that the kit has files
/// for. What the machine has comes later, since a video is drawn without it.
fn with_letters(stack: &str, faces: &[FontFace]) -> String {
    let mut families: Vec<String> = stack.split(',').map(|it| it.trim().to_string()).collect();
    families.retain(|family| !family.is_empty());
    let shipped = |family: &String| {
        let name = family.trim_matches(['"', '\'']);
        faces.iter().any(|face| face.family.eq_ignore_ascii_case(name))
    };
    let at = families.iter().rposition(shipped).map_or(0, |last| last + 1);
    families.insert(at, letters::FAMILY.into());
    families.join(", ")
}

/// `text-muted` as `textMuted`.
fn camel(name: &str) -> String {
    let mut parts = name.split(['-', '_', ' ']).filter(|part| !part.is_empty());
    let mut out = parts.next().unwrap_or_default().to_string();
    for part in parts {
        let mut letters = part.chars();
        out.extend(letters.next().map(|c| c.to_ascii_uppercase()));
        out.push_str(letters.as_str());
    }
    out
}

/// `100 900` or `400`.
fn weights(text: &str) -> (u16, u16) {
    let mut found = text.split_whitespace().filter_map(|n| n.parse().ok());
    let from = found.next().unwrap_or(400);
    (from, found.next().unwrap_or(from))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_tokens_as_code_does() {
        assert_eq!(camel("text-muted"), "textMuted");
        assert_eq!(camel("chart-1"), "chart1");
        assert_eq!((weights("100 900"), weights("600")), ((100, 900), (600, 600)));
    }

    #[test]
    fn letters_come_before_the_fonts_of_the_machine() {
        let brand = |family: &str| FontFace {
            family: family.into(),
            weight: (400, 400),
            italic: false,
            data: Vec::new(),
        };
        let faces = [brand("Brand Sans"), brand("Brand Mono")];
        let stack = |stack| with_letters(stack, &faces);
        assert_eq!(
            stack("'Brand Sans', Arial, sans-serif"),
            "'Brand Sans', Letters, Arial, sans-serif"
        );
        assert_eq!(stack("Georgia, serif"), "Letters, Georgia, serif");
    }

    #[test]
    fn has_colours_without_a_kit() {
        let (style, problems) = Style::read(None, &Theme::Dark);
        assert_eq!((problems.len(), style.theme), (0, "dark"));
        assert!(style.chart.len() >= 5 && style.colors.contains_key("textMuted"));
        assert!(style.paper().starts_with('#'), "{}", style.paper());
        assert!(style.module().contains("\"sans\""));
    }
}
