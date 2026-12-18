// SPDX-License-Identifier: GPL-3.0-or-later
// Pure-Rust native SVG-to-NeuralChroma Layers Compiler.
// Maps SVG `<g>` -> native GIMP Layer Groups, `<defs>` gradients -> multi-stop `fillGradient`,
// `<rect>/<circle>/<ellipse>/<line>/<polygon>/<polyline>/<path>` -> native parametric vector shapes,
// and `<text>`/`<tspan>` -> live editable GIMP text layers in exact SVG paint order.

use serde_json::{json, Value};
use std::collections::HashMap;

const MAX_SVG_BYTES: usize = 4 * 1024 * 1024;
const MAX_SVG_NODES: usize = 1024;
const MAX_SVG_DEPTH: usize = 32;

#[derive(Debug, Clone, Copy)]
pub struct Affine2D {
    pub a: f64,
    pub b: f64,
    pub c: f64,
    pub d: f64,
    pub e: f64,
    pub f: f64,
}

impl Affine2D {
    pub fn identity() -> Self {
        Self { a: 1.0, b: 0.0, c: 0.0, d: 1.0, e: 0.0, f: 0.0 }
    }

    pub fn translate(tx: f64, ty: f64) -> Self {
        Self { a: 1.0, b: 0.0, c: 0.0, d: 1.0, e: tx, f: ty }
    }

    pub fn scale(sx: f64, sy: f64) -> Self {
        Self { a: sx, b: 0.0, c: 0.0, d: sy, e: 0.0, f: 0.0 }
    }

    pub fn rotate_deg(deg: f64) -> Self {
        let r = deg.to_radians();
        let cos = r.cos();
        let sin = r.sin();
        Self { a: cos, b: sin, c: -sin, d: cos, e: 0.0, f: 0.0 }
    }

    pub fn mul(self, rhs: Self) -> Self {
        Self {
            a: self.a * rhs.a + self.c * rhs.b,
            b: self.b * rhs.a + self.d * rhs.b,
            c: self.a * rhs.c + self.c * rhs.d,
            d: self.b * rhs.c + self.d * rhs.d,
            e: self.a * rhs.e + self.c * rhs.f + self.e,
            f: self.b * rhs.e + self.d * rhs.f + self.f,
        }
    }

    pub fn apply(self, x: f64, y: f64) -> (f64, f64) {
        (self.a * x + self.c * y + self.e, self.b * x + self.d * y + self.f)
    }

    pub fn approx_scale(self) -> f64 {
        let sx = (self.a * self.a + self.b * self.b).sqrt();
        let sy = (self.c * self.c + self.d * self.d).sqrt();
        ((sx + sy) * 0.5).max(0.01)
    }

    pub fn rotation_deg(self) -> f64 {
        self.b.atan2(self.a).to_degrees()
    }

    pub fn is_axis_aligned_uniform(self) -> bool {
        self.b.abs() < 1e-6 && self.c.abs() < 1e-6 && (self.a - self.d).abs() < 1e-5 && self.a > 0.0
    }
}

#[derive(Debug, Clone)]
struct XmlNode {
    tag: String,
    attrs: HashMap<String, String>,
    children: Vec<XmlNode>,
    text: String,
}

#[derive(Debug, Clone)]
struct SvgStop {
    offset: f64,
    color: String,
    opacity: f64,
}

#[derive(Debug, Clone)]
struct SvgGradient {
    kind: String, // "linear" | "radial"
    units: String,
    x1: f64,
    y1: f64,
    x2: f64,
    y2: f64,
    cx: f64,
    cy: f64,
    r: f64,
    fx: Option<f64>,
    fy: Option<f64>,
    stops: Vec<SvgStop>,
    href: Option<String>,
}

#[derive(Debug, Clone)]
struct StyleState {
    fill: String,
    fill_opacity: f64,
    fill_rule: String,
    stroke: String,
    stroke_opacity: f64,
    stroke_width: f64,
    dash_array: Option<Vec<f64>>,
    dash_offset: f64,
    line_cap: String,
    line_join: String,
    miter_limit: f64,
    opacity: f64,
    font_family: Option<String>,
    font_size: f64,
    font_weight: Option<String>,
    text_anchor: String,
    letter_spacing: f64,
    display_none: bool,
}

impl Default for StyleState {
    fn default() -> Self {
        Self {
            fill: "#000000".to_string(),
            fill_opacity: 1.0,
            fill_rule: "nonzero".to_string(),
            stroke: "none".to_string(),
            stroke_opacity: 1.0,
            stroke_width: 1.0,
            dash_array: None,
            dash_offset: 0.0,
            line_cap: "butt".to_string(),
            line_join: "miter".to_string(),
            miter_limit: 4.0,
            opacity: 1.0,
            font_family: None,
            font_size: 16.0,
            font_weight: None,
            text_anchor: "start".to_string(),
            letter_spacing: 0.0,
            display_none: false,
        }
    }
}

#[derive(Debug, Clone)]
pub struct SvgImportOptions {
    pub canvas_width: f64,
    pub canvas_height: f64,
    pub parent_group: Option<String>,
    pub root_group_name: Option<String>,
    pub offset_x: f64,
    pub offset_y: f64,
    pub scale: Option<f64>,
    pub fit_to_canvas: bool,
}

#[derive(Debug, Clone)]
pub struct SvgCompileOutput {
    pub steps: Vec<Value>,
    pub group_count: usize,
    pub shape_count: usize,
    pub text_count: usize,
    pub gradient_count: usize,
    pub view_box: [f64; 4],
}

fn decode_xml_entities(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'&' {
            if let Some(rel_end) = s[i..].find(';') {
                let ent = &s[i + 1..i + rel_end];
                let decoded = match ent {
                    "amp" => Some("&".to_string()),
                    "lt" => Some("<".to_string()),
                    "gt" => Some(">".to_string()),
                    "quot" => Some("\"".to_string()),
                    "apos" => Some("'".to_string()),
                    "nbsp" => Some(" ".to_string()),
                    _ if ent.starts_with("#x") || ent.starts_with("#X") => {
                        u32::from_str_radix(&ent[2..], 16)
                            .ok()
                            .and_then(char::from_u32)
                            .map(|c| c.to_string())
                    }
                    _ if ent.starts_with('#') => ent[1..]
                        .parse::<u32>()
                        .ok()
                        .and_then(char::from_u32)
                        .map(|c| c.to_string()),
                    _ => None,
                };
                if let Some(d) = decoded {
                    out.push_str(&d);
                    i += rel_end + 1;
                    continue;
                }
            }
        }
        let ch = s[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

struct XmlParser<'a> {
    src: &'a str,
    pos: usize,
    node_count: usize,
}

impl<'a> XmlParser<'a> {
    fn new(src: &'a str) -> Self {
        Self { src, pos: 0, node_count: 0 }
    }

    fn rest(&self) -> &'a str {
        &self.src[self.pos..]
    }

    fn skip_ws(&mut self) {
        while let Some(c) = self.rest().chars().next() {
            if c.is_whitespace() {
                self.pos += c.len_utf8();
            } else {
                break;
            }
        }
    }

    fn skip_misc(&mut self) {
        loop {
            self.skip_ws();
            if self.rest().starts_with("<!--") {
                if let Some(end) = self.rest().find("-->") {
                    self.pos += end + 3;
                } else {
                    self.pos = self.src.len();
                    break;
                }
            } else if self.rest().starts_with("<?") {
                if let Some(end) = self.rest().find("?>") {
                    self.pos += end + 2;
                } else {
                    self.pos = self.src.len();
                    break;
                }
            } else if self.rest().starts_with("<!DOCTYPE") || self.rest().starts_with("<!doctype") {
                if let Some(end) = self.rest().find('>') {
                    self.pos += end + 1;
                } else {
                    self.pos = self.src.len();
                    break;
                }
            } else {
                break;
            }
        }
    }

    fn read_name(&mut self) -> String {
        let start = self.pos;
        while let Some(c) = self.rest().chars().next() {
            if c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | ':' | '.') {
                self.pos += c.len_utf8();
            } else {
                break;
            }
        }
        self.src[start..self.pos].to_string()
    }

    fn parse_element(&mut self, depth: usize) -> Result<Option<XmlNode>, String> {
        if depth > MAX_SVG_DEPTH {
            return Err(format!("SVG nesting exceeds safety limit ({MAX_SVG_DEPTH})"));
        }
        self.skip_misc();
        if !self.rest().starts_with('<') || self.rest().starts_with("</") {
            return Ok(None);
        }
        self.pos += 1; // consume '<'
        let raw_tag = self.read_name();
        if raw_tag.is_empty() {
            return Err("Malformed XML tag in SVG".into());
        }
        let tag = raw_tag
            .rsplit(':')
            .next()
            .unwrap_or(&raw_tag)
            .to_ascii_lowercase();

        self.node_count += 1;
        if self.node_count > MAX_SVG_NODES {
            return Err(format!("SVG element count exceeds safety limit ({MAX_SVG_NODES})"));
        }

        let mut attrs = HashMap::new();
        let mut self_closing = false;

        loop {
            self.skip_ws();
            if self.rest().is_empty() {
                return Err(format!("Unclosed opening tag <{tag}>"));
            }
            if self.rest().starts_with("/>") {
                self.pos += 2;
                self_closing = true;
                break;
            }
            if self.rest().starts_with('>') {
                self.pos += 1;
                break;
            }
            let attr_raw = self.read_name();
            if attr_raw.is_empty() {
                // Skip stray unexpected char safely
                let ch = self.rest().chars().next().unwrap();
                self.pos += ch.len_utf8();
                continue;
            }
            self.skip_ws();
            let val = if self.rest().starts_with('=') {
                self.pos += 1;
                self.skip_ws();
                if let Some(q) = self.rest().chars().next().filter(|c| *c == '"' || *c == '\'') {
                    self.pos += 1;
                    let vstart = self.pos;
                    if let Some(rel_end) = self.rest().find(q) {
                        let raw_val = &self.src[vstart..vstart + rel_end];
                        self.pos += rel_end + 1;
                        decode_xml_entities(raw_val)
                    } else {
                        return Err(format!("Unterminated attribute value on <{tag}>"));
                    }
                } else {
                    let vstart = self.pos;
                    while let Some(c) = self.rest().chars().next() {
                        if c.is_whitespace() || c == '>' || c == '/' {
                            break;
                        }
                        self.pos += c.len_utf8();
                    }
                    decode_xml_entities(&self.src[vstart..self.pos])
                }
            } else {
                String::new()
            };
            let attr_key = attr_raw.to_ascii_lowercase();
            attrs.insert(attr_key.clone(), val.clone());
            if let Some(local) = attr_key.rsplit(':').next() {
                if local != attr_key && !attrs.contains_key(local) {
                    attrs.insert(local.to_string(), val);
                }
            }
        }

        let mut children = Vec::new();
        let mut text = String::new();

        if !self_closing {
            loop {
                if self.rest().is_empty() {
                    break;
                }
                if self.rest().starts_with("<!--") {
                    if let Some(end) = self.rest().find("-->") {
                        self.pos += end + 3;
                        continue;
                    } else {
                        self.pos = self.src.len();
                        break;
                    }
                }
                if self.rest().starts_with("<![CDATA[") {
                    if let Some(end) = self.rest().find("]]>") {
                        text.push_str(&self.rest()[9..end]);
                        self.pos += end + 3;
                        continue;
                    }
                }
                if self.rest().starts_with("</") {
                    if let Some(end) = self.rest().find('>') {
                        self.pos += end + 1;
                    } else {
                        self.pos = self.src.len();
                    }
                    break;
                }
                if self.rest().starts_with('<') {
                    if let Some(child) = self.parse_element(depth + 1)? {
                        children.push(child);
                    } else {
                        break;
                    }
                } else {
                    let next_lt = self.rest().find('<').unwrap_or(self.rest().len());
                    let chunk = &self.src[self.pos..self.pos + next_lt];
                    text.push_str(&decode_xml_entities(chunk));
                    self.pos += next_lt;
                }
            }
        }

        Ok(Some(XmlNode { tag, attrs, children, text }))
    }
}

fn parse_number_unit(raw: &str) -> Option<f64> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    let cleaned = s
        .trim_end_matches("px")
        .trim_end_matches("pt")
        .trim_end_matches("em")
        .trim_end_matches('%')
        .trim();
    cleaned.parse::<f64>().ok().filter(|v| v.is_finite())
}

fn parse_coord_or_pct(raw: &str, default_val: f64) -> f64 {
    let s = raw.trim();
    if let Some(pct) = s.strip_suffix('%') {
        pct.trim()
            .parse::<f64>()
            .ok()
            .filter(|v| v.is_finite())
            .map(|v| v / 100.0)
            .unwrap_or(default_val)
    } else {
        parse_number_unit(s).unwrap_or(default_val)
    }
}

fn parse_number_list(raw: &str) -> Vec<f64> {
    let mut out = Vec::new();
    let bytes = raw.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        while i < bytes.len() && (bytes[i].is_ascii_whitespace() || bytes[i] == b',') {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        let start = i;
        if bytes[i] == b'+' || bytes[i] == b'-' {
            i += 1;
        }
        let mut has_dot = false;
        while i < bytes.len() && (bytes[i].is_ascii_digit() || (bytes[i] == b'.' && !has_dot)) {
            if bytes[i] == b'.' {
                has_dot = true;
            }
            i += 1;
        }
        if i < bytes.len() && (bytes[i] == b'e' || bytes[i] == b'E') {
            let exp_start = i;
            i += 1;
            if i < bytes.len() && (bytes[i] == b'+' || bytes[i] == b'-') {
                i += 1;
            }
            let d_start = i;
            while i < bytes.len() && bytes[i].is_ascii_digit() {
                i += 1;
            }
            if i == d_start {
                i = exp_start;
            }
        }
        if i == start {
            i += 1;
            continue;
        }
        if let Ok(v) = raw[start..i].parse::<f64>() {
            if v.is_finite() {
                out.push(v);
            }
        }
    }
    out
}

/// Normalizes CSS/SVG color strings (`#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb(...)`, `rgba(...)`, named colors)
/// into `Some((hex_rrggbb, alpha_0_to_1))`, or `None` for `"none"` / `"transparent"`.
fn parse_svg_color(raw: &str) -> Option<(String, f64)> {
    let s = raw.trim().to_ascii_lowercase();
    if s.is_empty() || s == "none" || s == "transparent" {
        return None;
    }
    if let Some(hex) = s.strip_prefix('#') {
        if hex.len() == 3 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
            let ch: Vec<char> = hex.chars().collect();
            return Some((
                format!("#{}{}{}{}{}{}", ch[0], ch[0], ch[1], ch[1], ch[2], ch[2]),
                1.0,
            ));
        }
        if hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
            return Some((format!("#{hex}"), 1.0));
        }
        if hex.len() == 8 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
            let a = u8::from_str_radix(&hex[6..8], 16).unwrap_or(255) as f64 / 255.0;
            return Some((format!("#{}", &hex[0..6]), a));
        }
    }
    if s.starts_with("rgb(") || s.starts_with("rgba(") {
        if let (Some(lp), Some(rp)) = (s.find('('), s.rfind(')')) {
            let nums = parse_number_list(&s[lp + 1..rp]);
            if nums.len() >= 3 {
                let r = nums[0].clamp(0.0, 255.0).round() as u8;
                let g = nums[1].clamp(0.0, 255.0).round() as u8;
                let b = nums[2].clamp(0.0, 255.0).round() as u8;
                let a = nums.get(3).copied().unwrap_or(1.0).clamp(0.0, 1.0);
                return Some((format!("#{r:02x}{g:02x}{b:02x}"), a));
            }
        }
    }
    let named = match s.as_str() {
        "black" => "#000000",
        "white" => "#ffffff",
        "red" => "#ff0000",
        "lime" => "#00ff00",
        "green" => "#008000",
        "blue" => "#0000ff",
        "yellow" => "#ffff00",
        "cyan" | "aqua" => "#00ffff",
        "magenta" | "fuchsia" => "#ff00ff",
        "silver" => "#c0c0c0",
        "gray" | "grey" => "#808080",
        "darkgray" | "darkgrey" => "#a9a9a9",
        "lightgray" | "lightgrey" => "#d3d3d3",
        "dimgray" | "dimgrey" => "#696969",
        "slategray" | "slategrey" => "#708090",
        "maroon" => "#800000",
        "olive" => "#808000",
        "purple" => "#800080",
        "teal" => "#008080",
        "navy" => "#000080",
        "orange" => "#ffa500",
        "orangered" => "#ff4500",
        "gold" => "#ffd700",
        "coral" => "#ff7f50",
        "crimson" => "#dc143c",
        "indigo" => "#4b0082",
        "violet" => "#ee82ee",
        "pink" => "#ffc0cb",
        "brown" => "#a52a2a",
        "tan" => "#d2b48c",
        "beige" => "#f5f5dc",
        "ivory" => "#fffff0",
        "skyblue" => "#87ceeb",
        "steelblue" => "#4682b4",
        "royalblue" => "#4169e1",
        "dodgerblue" => "#1e90ff",
        "cornflowerblue" => "#6495ed",
        "turquoise" => "#40e0d0",
        "mediumseagreen" => "#3cb371",
        "forestgreen" => "#228b22",
        "tomato" => "#ff6347",
        _ => return None,
    };
    Some((named.to_string(), 1.0))
}

fn parse_url_ref(raw: &str) -> Option<String> {
    let s = raw.trim();
    if let Some(rest) = s.strip_prefix("url(") {
        let inner = rest.trim_end_matches(')').trim().trim_matches('"').trim_matches('\'');
        if let Some(id) = inner.strip_prefix('#') {
            return Some(id.to_string());
        }
    }
    None
}

fn parse_transform_attr(raw: &str) -> Affine2D {
    let mut mat = Affine2D::identity();
    let mut rest = raw.trim();
    while !rest.is_empty() {
        let Some(lp) = rest.find('(') else { break };
        let fn_name = rest[..lp]
            .trim()
            .trim_start_matches(',')
            .trim()
            .to_ascii_lowercase();
        let after_lp = &rest[lp + 1..];
        let Some(rp) = after_lp.find(')') else { break };
        let args = parse_number_list(&after_lp[..rp]);
        let step = match fn_name.as_str() {
            "translate" if !args.is_empty() => {
                Affine2D::translate(args[0], args.get(1).copied().unwrap_or(0.0))
            }
            "scale" if !args.is_empty() => {
                Affine2D::scale(args[0], args.get(1).copied().unwrap_or(args[0]))
            }
            "rotate" if !args.is_empty() => {
                let deg = args[0];
                if args.len() >= 3 {
                    let (cx, cy) = (args[1], args[2]);
                    Affine2D::translate(cx, cy)
                        .mul(Affine2D::rotate_deg(deg))
                        .mul(Affine2D::translate(-cx, -cy))
                } else {
                    Affine2D::rotate_deg(deg)
                }
            }
            "skewx" if !args.is_empty() => Affine2D {
                a: 1.0, b: 0.0, c: args[0].to_radians().tan(), d: 1.0, e: 0.0, f: 0.0,
            },
            "skewy" if !args.is_empty() => Affine2D {
                a: 1.0, b: args[0].to_radians().tan(), c: 0.0, d: 1.0, e: 0.0, f: 0.0,
            },
            "matrix" if args.len() >= 6 => Affine2D {
                a: args[0], b: args[1], c: args[2], d: args[3], e: args[4], f: args[5],
            },
            _ => Affine2D::identity(),
        };
        mat = mat.mul(step);
        rest = after_lp[rp + 1..].trim();
    }
    mat
}

fn parse_inline_style(raw: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for decl in raw.split(';') {
        if let Some((k, v)) = decl.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim().to_string();
            if !key.is_empty() && !val.is_empty() {
                map.insert(key, val);
            }
        }
    }
    map
}

fn apply_style_attrs(parent: &StyleState, attrs: &HashMap<String, String>) -> StyleState {
    let mut st = parent.clone();
    // Group opacity is NOT inherited twice (applied on group layer itself for <g>); caller resets or multiplies for leaves.
    st.opacity = 1.0;

    let style_map = attrs
        .get("style")
        .map(|s| parse_inline_style(s))
        .unwrap_or_default();

    let get_prop = |k: &str| -> Option<&str> {
        style_map
            .get(k)
            .map(String::as_str)
            .or_else(|| attrs.get(k).map(String::as_str))
    };

    if let Some(d) = get_prop("display") {
        if d.eq_ignore_ascii_case("none") {
            st.display_none = true;
        }
    }
    if let Some(v) = get_prop("visibility") {
        if v.eq_ignore_ascii_case("hidden") || v.eq_ignore_ascii_case("collapse") {
            st.display_none = true;
        }
    }
    if let Some(v) = get_prop("fill") {
        st.fill = v.trim().to_string();
    }
    if let Some(v) = get_prop("fill-opacity").and_then(parse_number_unit) {
        st.fill_opacity = v.clamp(0.0, 1.0);
    }
    if let Some(v) = get_prop("fill-rule") {
        if v.eq_ignore_ascii_case("evenodd") {
            st.fill_rule = "evenodd".to_string();
        } else if v.eq_ignore_ascii_case("nonzero") {
            st.fill_rule = "nonzero".to_string();
        }
    }
    if let Some(v) = get_prop("stroke") {
        st.stroke = v.trim().to_string();
    }
    if let Some(v) = get_prop("stroke-opacity").and_then(parse_number_unit) {
        st.stroke_opacity = v.clamp(0.0, 1.0);
    }
    if let Some(v) = get_prop("stroke-width").and_then(parse_number_unit) {
        st.stroke_width = v.max(0.0);
    }
    if let Some(v) = get_prop("stroke-dasharray") {
        if v.eq_ignore_ascii_case("none") {
            st.dash_array = None;
        } else {
            let nums: Vec<f64> = parse_number_list(v).into_iter().filter(|n| *n > 0.0).collect();
            st.dash_array = if nums.is_empty() { None } else { Some(nums) };
        }
    }
    if let Some(v) = get_prop("stroke-dashoffset").and_then(parse_number_unit) {
        st.dash_offset = v;
    }
    if let Some(v) = get_prop("stroke-linecap") {
        let low = v.trim().to_ascii_lowercase();
        if matches!(low.as_str(), "butt" | "round" | "square") {
            st.line_cap = low;
        }
    }
    if let Some(v) = get_prop("stroke-linejoin") {
        let low = v.trim().to_ascii_lowercase();
        if matches!(low.as_str(), "miter" | "round" | "bevel") {
            st.line_join = low;
        }
    }
    if let Some(v) = get_prop("stroke-miterlimit").and_then(parse_number_unit) {
        st.miter_limit = v.clamp(1.0, 100.0);
    }
    if let Some(v) = get_prop("opacity").and_then(parse_number_unit) {
        st.opacity = v.clamp(0.0, 1.0);
    }
    if let Some(v) = get_prop("font-family") {
        let primary = v
            .split(',')
            .next()
            .unwrap_or(v)
            .trim()
            .trim_matches('"')
            .trim_matches('\'')
            .to_string();
        if !primary.is_empty() {
            st.font_family = Some(primary);
        }
    }
    if let Some(v) = get_prop("font-size").and_then(parse_number_unit) {
        st.font_size = v.clamp(4.0, 1000.0);
    }
    if let Some(v) = get_prop("font-weight") {
        st.font_weight = Some(v.trim().to_ascii_lowercase());
    }
    if let Some(v) = get_prop("text-anchor") {
        let low = v.trim().to_ascii_lowercase();
        if matches!(low.as_str(), "start" | "middle" | "end") {
            st.text_anchor = low;
        }
    }
    if let Some(v) = get_prop("letter-spacing").and_then(parse_number_unit) {
        st.letter_spacing = v;
    }
    st
}

fn collect_gradients(node: &XmlNode, out: &mut HashMap<String, SvgGradient>) {
    if node.tag == "lineargradient" || node.tag == "radialgradient" {
        if let Some(id) = node.attrs.get("id").filter(|s| !s.is_empty()) {
            let is_radial = node.tag == "radialgradient";
            let units = node
                .attrs
                .get("gradientunits")
                .cloned()
                .unwrap_or_else(|| "objectBoundingBox".to_string());
            let mut stops = Vec::new();
            for ch in &node.children {
                if ch.tag == "stop" {
                    let style_map = ch
                        .attrs
                        .get("style")
                        .map(|s| parse_inline_style(s))
                        .unwrap_or_default();
                    let offset = ch
                        .attrs
                        .get("offset")
                        .map(|s| parse_coord_or_pct(s, 0.0))
                        .unwrap_or(0.0)
                        .clamp(0.0, 1.0);
                    let raw_col = style_map
                        .get("stop-color")
                        .or_else(|| ch.attrs.get("stop-color"))
                        .map(String::as_str)
                        .unwrap_or("#000000");
                    let (hex, col_a) = parse_svg_color(raw_col)
                        .unwrap_or_else(|| ("#000000".to_string(), 1.0));
                    let stop_op = style_map
                        .get("stop-opacity")
                        .or_else(|| ch.attrs.get("stop-opacity"))
                        .and_then(|s| parse_number_unit(s))
                        .unwrap_or(1.0)
                        .clamp(0.0, 1.0);
                    stops.push(SvgStop {
                        offset,
                        color: hex,
                        opacity: (col_a * stop_op).clamp(0.0, 1.0),
                    });
                }
            }
            let href = node
                .attrs
                .get("href")
                .or_else(|| node.attrs.get("xlink:href"))
                .and_then(|s| s.trim().strip_prefix('#'))
                .map(String::from);

            out.insert(
                id.clone(),
                SvgGradient {
                    kind: if is_radial { "radial" } else { "linear" }.to_string(),
                    units,
                    x1: node.attrs.get("x1").map(|s| parse_coord_or_pct(s, 0.0)).unwrap_or(0.0),
                    y1: node.attrs.get("y1").map(|s| parse_coord_or_pct(s, 0.0)).unwrap_or(0.0),
                    x2: node.attrs.get("x2").map(|s| parse_coord_or_pct(s, 1.0)).unwrap_or(1.0),
                    y2: node.attrs.get("y2").map(|s| parse_coord_or_pct(s, 0.0)).unwrap_or(0.0),
                    cx: node.attrs.get("cx").map(|s| parse_coord_or_pct(s, 0.5)).unwrap_or(0.5),
                    cy: node.attrs.get("cy").map(|s| parse_coord_or_pct(s, 0.5)).unwrap_or(0.5),
                    r: node.attrs.get("r").map(|s| parse_coord_or_pct(s, 0.5)).unwrap_or(0.5),
                    fx: node.attrs.get("fx").map(|s| parse_coord_or_pct(s, 0.5)),
                    fy: node.attrs.get("fy").map(|s| parse_coord_or_pct(s, 0.5)),
                    stops,
                    href,
                },
            );
        }
    }
    for ch in &node.children {
        collect_gradients(ch, out);
    }
}

fn resolve_gradient_json(
    id: &str,
    grads: &HashMap<String, SvgGradient>,
    mat: Affine2D,
) -> Option<Value> {
    let g = grads.get(id)?;
    let mut stops = g.stops.clone();
    if stops.is_empty() {
        if let Some(ref href) = g.href {
            if let Some(parent) = grads.get(href) {
                stops = parent.stops.clone();
            }
        }
    }
    if stops.len() < 2 {
        return None;
    }
    let stops_json: Vec<Value> = stops
        .iter()
        .map(|st| json!({ "offset": st.offset, "color": st.color, "opacity": st.opacity }))
        .collect();
    let user_space = g.units.eq_ignore_ascii_case("userSpaceOnUse");
    if g.kind == "radial" {
        if user_space {
            let (tcx, tcy) = mat.apply(g.cx, g.cy);
            let tr = g.r * mat.approx_scale();
            let (tfx, tfy) = match (g.fx, g.fy) {
                (Some(fx), Some(fy)) => mat.apply(fx, fy),
                _ => (tcx, tcy),
            };
            Some(json!({
                "type": "radial",
                "units": "userSpaceOnUse",
                "cx": tcx, "cy": tcy, "r": tr.max(1.0),
                "fx": tfx, "fy": tfy,
                "stops": stops_json
            }))
        } else {
            Some(json!({
                "type": "radial",
                "units": "objectBoundingBox",
                "cx": g.cx, "cy": g.cy, "r": g.r,
                "fx": g.fx.unwrap_or(g.cx), "fy": g.fy.unwrap_or(g.cy),
                "stops": stops_json
            }))
        }
    } else if user_space {
        let (tx1, ty1) = mat.apply(g.x1, g.y1);
        let (tx2, ty2) = mat.apply(g.x2, g.y2);
        Some(json!({
            "type": "linear",
            "units": "userSpaceOnUse",
            "x1": tx1, "y1": ty1, "x2": tx2, "y2": ty2,
            "stops": stops_json
        }))
    } else {
        Some(json!({
            "type": "linear",
            "units": "objectBoundingBox",
            "x1": g.x1, "y1": g.y1, "x2": g.x2, "y2": g.y2,
            "stops": stops_json
        }))
    }
}

/// Transforms an arbitrary SVG 1.1 path `d` string through `Affine2D`, producing an exact
/// absolute-coordinate SVG `d` string ready for Cairo's `shape.create { kind: "path" }`!
pub fn transform_svg_path_d(d: &str, mat: Affine2D) -> String {
    let bytes = d.as_bytes();
    let mut i = 0usize;
    let mut out = String::with_capacity(d.len() + 64);

    let skip_sep = |pos: &mut usize| {
        while *pos < bytes.len() && (bytes[*pos].is_ascii_whitespace() || bytes[*pos] == b',') {
            *pos += 1;
        }
    };
    let next_is_num = |pos: usize| -> bool {
        let mut p = pos;
        while p < bytes.len() && (bytes[p].is_ascii_whitespace() || bytes[p] == b',') {
            p += 1;
        }
        p < bytes.len() && (bytes[p].is_ascii_digit() || matches!(bytes[p], b'+' | b'-' | b'.'))
    };
    let read_num = |pos: &mut usize| -> Option<f64> {
        skip_sep(pos);
        if *pos >= bytes.len() {
            return None;
        }
        let start = *pos;
        if bytes[*pos] == b'+' || bytes[*pos] == b'-' {
            *pos += 1;
        }
        let mut dot = false;
        while *pos < bytes.len() && (bytes[*pos].is_ascii_digit() || (bytes[*pos] == b'.' && !dot)) {
            if bytes[*pos] == b'.' {
                dot = true;
            }
            *pos += 1;
        }
        if *pos < bytes.len() && (bytes[*pos] == b'e' || bytes[*pos] == b'E') {
            let es = *pos;
            *pos += 1;
            if *pos < bytes.len() && (bytes[*pos] == b'+' || bytes[*pos] == b'-') {
                *pos += 1;
            }
            let ds = *pos;
            while *pos < bytes.len() && bytes[*pos].is_ascii_digit() {
                *pos += 1;
            }
            if *pos == ds {
                *pos = es;
            }
        }
        if *pos == start {
            return None;
        }
        d[start..*pos].parse::<f64>().ok().filter(|v| v.is_finite())
    };
    let read_flag = |pos: &mut usize| -> Option<i32> {
        skip_sep(pos);
        if *pos >= bytes.len() {
            return None;
        }
        match bytes[*pos] {
            b'0' => { *pos += 1; Some(0) }
            b'1' => { *pos += 1; Some(1) }
            _ => None,
        }
    };
    let fmt = |v: f64| -> String {
        let r = (v * 100.0).round() / 100.0;
        if (r - r.round()).abs() < 1e-6 {
            format!("{}", r.round() as i64)
        } else {
            format!("{r:.2}")
        }
    };

    let mut cur_x = 0.0;
    let mut cur_y = 0.0;
    let mut start_x = 0.0;
    let mut start_y = 0.0;
    let mut last_c2x = 0.0;
    let mut last_c2y = 0.0;
    let mut last_qx = 0.0;
    let mut last_qy = 0.0;
    let mut last_cmd = ' ';
    let mut cmd = ' ';

    while i < bytes.len() {
        skip_sep(&mut i);
        if i >= bytes.len() {
            break;
        }
        if bytes[i].is_ascii_alphabetic() {
            cmd = bytes[i] as char;
            i += 1;
        } else if cmd == ' ' {
            break;
        }
        let rel = cmd.is_ascii_lowercase();
        let ucmd = cmd.to_ascii_uppercase();

        match ucmd {
            'M' => {
                let (Some(mut x), Some(mut y)) = (read_num(&mut i), read_num(&mut i)) else { break };
                if rel { x += cur_x; y += cur_y; }
                cur_x = x; cur_y = y; start_x = x; start_y = y;
                let (tx, ty) = mat.apply(x, y);
                out.push_str(&format!("M {} {} ", fmt(tx), fmt(ty)));
                last_cmd = 'M';
                cmd = if rel { 'l' } else { 'L' };
            }
            'L' => {
                let (Some(mut x), Some(mut y)) = (read_num(&mut i), read_num(&mut i)) else { break };
                if rel { x += cur_x; y += cur_y; }
                cur_x = x; cur_y = y;
                let (tx, ty) = mat.apply(x, y);
                out.push_str(&format!("L {} {} ", fmt(tx), fmt(ty)));
                last_cmd = 'L';
            }
            'H' => {
                let Some(mut x) = read_num(&mut i) else { break };
                if rel { x += cur_x; }
                cur_x = x;
                let (tx, ty) = mat.apply(cur_x, cur_y);
                out.push_str(&format!("L {} {} ", fmt(tx), fmt(ty)));
                last_cmd = 'H';
            }
            'V' => {
                let Some(mut y) = read_num(&mut i) else { break };
                if rel { y += cur_y; }
                cur_y = y;
                let (tx, ty) = mat.apply(cur_x, cur_y);
                out.push_str(&format!("L {} {} ", fmt(tx), fmt(ty)));
                last_cmd = 'V';
            }
            'C' => {
                let (Some(mut x1), Some(mut y1), Some(mut x2), Some(mut y2), Some(mut x), Some(mut y)) = (
                    read_num(&mut i), read_num(&mut i), read_num(&mut i),
                    read_num(&mut i), read_num(&mut i), read_num(&mut i),
                ) else { break };
                if rel { x1 += cur_x; y1 += cur_y; x2 += cur_x; y2 += cur_y; x += cur_x; y += cur_y; }
                let (tx1, ty1) = mat.apply(x1, y1);
                let (tx2, ty2) = mat.apply(x2, y2);
                let (tx, ty) = mat.apply(x, y);
                out.push_str(&format!("C {} {} {} {} {} {} ", fmt(tx1), fmt(ty1), fmt(tx2), fmt(ty2), fmt(tx), fmt(ty)));
                last_c2x = x2; last_c2y = y2; cur_x = x; cur_y = y; last_cmd = 'C';
            }
            'S' => {
                let (Some(mut x2), Some(mut y2), Some(mut x), Some(mut y)) = (
                    read_num(&mut i), read_num(&mut i), read_num(&mut i), read_num(&mut i),
                ) else { break };
                if rel { x2 += cur_x; y2 += cur_y; x += cur_x; y += cur_y; }
                let (x1, y1) = if last_cmd == 'C' || last_cmd == 'S' {
                    (2.0 * cur_x - last_c2x, 2.0 * cur_y - last_c2y)
                } else {
                    (cur_x, cur_y)
                };
                let (tx1, ty1) = mat.apply(x1, y1);
                let (tx2, ty2) = mat.apply(x2, y2);
                let (tx, ty) = mat.apply(x, y);
                out.push_str(&format!("C {} {} {} {} {} {} ", fmt(tx1), fmt(ty1), fmt(tx2), fmt(ty2), fmt(tx), fmt(ty)));
                last_c2x = x2; last_c2y = y2; cur_x = x; cur_y = y; last_cmd = 'S';
            }
            'Q' => {
                let (Some(mut qx), Some(mut qy), Some(mut x), Some(mut y)) = (
                    read_num(&mut i), read_num(&mut i), read_num(&mut i), read_num(&mut i),
                ) else { break };
                if rel { qx += cur_x; qy += cur_y; x += cur_x; y += cur_y; }
                let (tqx, tqy) = mat.apply(qx, qy);
                let (tx, ty) = mat.apply(x, y);
                out.push_str(&format!("Q {} {} {} {} ", fmt(tqx), fmt(tqy), fmt(tx), fmt(ty)));
                last_qx = qx; last_qy = qy; cur_x = x; cur_y = y; last_cmd = 'Q';
            }
            'T' => {
                let (Some(mut x), Some(mut y)) = (read_num(&mut i), read_num(&mut i)) else { break };
                if rel { x += cur_x; y += cur_y; }
                let (qx, qy) = if last_cmd == 'Q' || last_cmd == 'T' {
                    (2.0 * cur_x - last_qx, 2.0 * cur_y - last_qy)
                } else {
                    (cur_x, cur_y)
                };
                let (tqx, tqy) = mat.apply(qx, qy);
                let (tx, ty) = mat.apply(x, y);
                out.push_str(&format!("Q {} {} {} {} ", fmt(tqx), fmt(tqy), fmt(tx), fmt(ty)));
                last_qx = qx; last_qy = qy; cur_x = x; cur_y = y; last_cmd = 'T';
            }
            'A' => {
                let (Some(rx), Some(ry), Some(xrot), Some(large), Some(sweep), Some(mut x), Some(mut y)) = (
                    read_num(&mut i), read_num(&mut i), read_num(&mut i),
                    read_flag(&mut i), read_flag(&mut i), read_num(&mut i), read_num(&mut i),
                ) else { break };
                if rel { x += cur_x; y += cur_y; }
                // Convert elliptical arc into cubic Bezier segments in local space, then transform cleanly through Affine2D!
                let cubics = svg_arc_to_cubics(cur_x, cur_y, rx, ry, xrot, large != 0, sweep != 0, x, y);
                for [c1x, c1y, c2x, c2y, ex, ey] in cubics {
                    let (tc1x, tc1y) = mat.apply(c1x, c1y);
                    let (tc2x, tc2y) = mat.apply(c2x, c2y);
                    let (tex, tey) = mat.apply(ex, ey);
                    out.push_str(&format!(
                        "C {} {} {} {} {} {} ",
                        fmt(tc1x), fmt(tc1y), fmt(tc2x), fmt(tc2y), fmt(tex), fmt(tey)
                    ));
                }
                cur_x = x; cur_y = y; last_cmd = 'A';
            }
            'Z' => {
                out.push_str("Z ");
                cur_x = start_x; cur_y = start_y; last_cmd = 'Z';
                cmd = ' ';
            }
            _ => {
                cmd = ' ';
            }
        }
        if !next_is_num(i) {
            cmd = ' ';
        }
    }
    out.trim().to_string()
}

fn svg_arc_to_cubics(
    x1: f64, y1: f64, rx_in: f64, ry_in: f64, phi_deg: f64,
    large_arc: bool, sweep: bool, x2: f64, y2: f64,
) -> Vec<[f64; 6]> {
    let mut rx = rx_in.abs();
    let mut ry = ry_in.abs();
    if rx < 1e-6 || ry < 1e-6 || ((x1 - x2).abs() < 1e-6 && (y1 - y2).abs() < 1e-6) {
        return vec![[x1, y1, x2, y2, x2, y2]];
    }
    let phi = phi_deg.to_radians();
    let cos_p = phi.cos();
    let sin_p = phi.sin();
    let dx2 = (x1 - x2) * 0.5;
    let dy2 = (y1 - y2) * 0.5;
    let x1p = cos_p * dx2 + sin_p * dy2;
    let y1p = -sin_p * dx2 + cos_p * dy2;
    let lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if lam > 1.0 {
        let s = lam.sqrt();
        rx *= s;
        ry *= s;
    }
    let rx2 = rx * rx;
    let ry2 = ry * ry;
    let num = (rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p).max(0.0);
    let den = (rx2 * y1p * y1p + ry2 * x1p * x1p).max(1e-12);
    let coef = (num / den).sqrt() * if large_arc == sweep { -1.0 } else { 1.0 };
    let cxp = coef * (rx * y1p / ry);
    let cyp = coef * -(ry * x1p / rx);
    let cx = cos_p * cxp - sin_p * cyp + (x1 + x2) * 0.5;
    let cy = sin_p * cxp + cos_p * cyp + (y1 + y2) * 0.5;

    let vec_angle = |ux: f64, uy: f64, vx: f64, vy: f64| -> f64 {
        let dot = ux * vx + uy * vy;
        let len = ((ux * ux + uy * uy) * (vx * vx + vy * vy)).sqrt().max(1e-12);
        let a = (dot / len).clamp(-1.0, 1.0).acos();
        if ux * vy - uy * vx < 0.0 { -a } else { a }
    };
    let ux = (x1p - cxp) / rx;
    let uy = (y1p - cyp) / ry;
    let vx = (-x1p - cxp) / rx;
    let vy = (-y1p - cyp) / ry;
    let theta1 = vec_angle(1.0, 0.0, ux, uy);
    let mut dtheta = vec_angle(ux, uy, vx, vy);
    if !sweep && dtheta > 0.0 {
        dtheta -= std::f64::consts::TAU;
    } else if sweep && dtheta < 0.0 {
        dtheta += std::f64::consts::TAU;
    }

    let segs = (dtheta.abs() / (std::f64::consts::FRAC_PI_2)).ceil().max(1.0) as usize;
    let delta = dtheta / segs as f64;
    let alpha = (4.0 / 3.0) * (delta * 0.25).tan();
    let mut out = Vec::with_capacity(segs);

    let pt = |ang: f64| -> (f64, f64) {
        let ca = ang.cos();
        let sa = ang.sin();
        (cx + rx * cos_p * ca - ry * sin_p * sa, cy + rx * sin_p * ca + ry * cos_p * sa)
    };
    let deriv = |ang: f64| -> (f64, f64) {
        let ca = ang.cos();
        let sa = ang.sin();
        (-rx * cos_p * sa - ry * sin_p * ca, -rx * sin_p * sa + ry * cos_p * ca)
    };

    for s in 0..segs {
        let t0 = theta1 + s as f64 * delta;
        let t1 = t0 + delta;
        let (p0x, p0y) = pt(t0);
        let (d0x, d0y) = deriv(t0);
        let (p1x, p1y) = pt(t1);
        let (d1x, d1y) = deriv(t1);
        out.push([
            p0x + alpha * d0x,
            p0y + alpha * d0y,
            p1x - alpha * d1x,
            p1y - alpha * d1y,
            p1x,
            p1y,
        ]);
    }
    out
}

fn rect_to_svg_path(x: f64, y: f64, w: f64, h: f64, rx: f64, ry: f64) -> String {
    let rx = rx.min(w * 0.5).max(0.0);
    let ry = ry.min(h * 0.5).max(0.0);
    if rx <= 0.01 && ry <= 0.01 {
        format!("M {x} {y} L {} {y} L {} {} L {x} {} Z", x + w, x + w, y + h, y + h)
    } else {
        let k = 0.5522847498;
        let kx = rx * k;
        let ky = ry * k;
        format!(
            "M {} {y} L {} {y} C {} {y} {} {} {} {} L {} {} C {} {} {} {} {} {} L {} {} C {} {} {x} {} {x} {} L {x} {} C {x} {} {} {y} {} {y} Z",
            x + rx, x + w - rx,
            x + w - rx + kx, x + w, y + ry - ky, x + w, y + ry,
            x + w, y + h - ry,
            x + w, y + h - ry + ky, x + w - rx + kx, y + h, x + w - rx, y + h,
            x + rx, y + h,
            x + rx - kx, y + h, y + h - ry + ky, y + h - ry,
            y + ry,
            y + ry - ky, x + rx - kx, x + rx
        )
    }
}

fn ellipse_to_svg_path(cx: f64, cy: f64, rx: f64, ry: f64) -> String {
    let kx = rx * 0.5522847498;
    let ky = ry * 0.5522847498;
    format!(
        "M {} {} C {} {} {} {} {} {} C {} {} {} {} {} {} C {} {} {} {} {} {} C {} {} {} {} {} {} Z",
        cx + rx, cy,
        cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry,
        cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy,
        cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry,
        cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy
    )
}

fn node_label(node: &XmlNode, fallback: &str) -> String {
    for key in ["data-name", "inkscape:label", "label", "id"] {
        if let Some(v) = node.attrs.get(key) {
            let trimmed = v.trim();
            if !trimmed.is_empty() {
                return trimmed.chars().take(64).collect();
            }
        }
    }
    fallback.to_string()
}

fn has_visual_content(node: &XmlNode) -> bool {
    match node.tag.as_str() {
        "rect" | "circle" | "ellipse" | "line" | "polygon" | "polyline" | "path" | "text" => true,
        "g" | "svg" | "a" | "switch" => node.children.iter().any(has_visual_content),
        _ => false,
    }
}

fn collect_text_content(node: &XmlNode) -> String {
    let mut parts: Vec<String> = Vec::new();
    let trimmed_root = node.text.trim();
    if !trimmed_root.is_empty() {
        parts.push(trimmed_root.to_string());
    }
    for ch in &node.children {
        if ch.tag == "tspan" {
            let sub = collect_text_content(ch);
            if !sub.is_empty() {
                let has_dy = ch
                    .attrs
                    .get("dy")
                    .and_then(|s| parse_number_unit(s))
                    .map(|v| v > 0.0)
                    .unwrap_or(false);
                if !parts.is_empty() && has_dy {
                    parts.push(format!("\n{sub}"));
                } else if !parts.is_empty() {
                    parts.push(format!(" {sub}"));
                } else {
                    parts.push(sub);
                }
            }
        }
    }
    parts.concat()
}

struct Compiler<'a> {
    grads: &'a HashMap<String, SvgGradient>,
    steps: Vec<Value>,
    group_counter: usize,
    shape_count: usize,
    text_count: usize,
}

impl<'a> Compiler<'a> {
    fn apply_paint_to_shape(
        &self,
        args: &mut serde_json::Map<String, Value>,
        st: &StyleState,
        mat: Affine2D,
        default_stroke_only: bool,
    ) {
        let mut fill_enabled = false;
        if let Some(gid) = parse_url_ref(&st.fill) {
            if let Some(grad_json) = resolve_gradient_json(&gid, self.grads, mat) {
                args.insert("fillEnabled".into(), json!(true));
                args.insert("fillGradient".into(), grad_json);
                args.insert("fillOpacity".into(), json!((st.fill_opacity * st.opacity).clamp(0.0, 1.0)));
                fill_enabled = true;
            }
        } else if let Some((hex, col_a)) = parse_svg_color(&st.fill) {
            if !default_stroke_only || !st.fill.eq_ignore_ascii_case("none") {
                args.insert("fillEnabled".into(), json!(true));
                args.insert("fillHex".into(), json!(hex));
                args.insert("fillOpacity".into(), json!((col_a * st.fill_opacity * st.opacity).clamp(0.0, 1.0)));
                fill_enabled = true;
            }
        }
        if !fill_enabled {
            args.insert("fillEnabled".into(), json!(false));
        }

        if st.fill_rule == "evenodd" {
            args.insert("fillRule".into(), json!("evenodd"));
        }

        let mut stroke_enabled = false;
        if let Some((hex, col_a)) = parse_svg_color(&st.stroke) {
            if st.stroke_width > 0.0 {
                let sw = (st.stroke_width * mat.approx_scale()).clamp(0.5, 200.0);
                args.insert("strokeEnabled".into(), json!(true));
                args.insert("strokeHex".into(), json!(hex));
                args.insert("strokeWidth".into(), json!(sw));
                args.insert("strokeOpacity".into(), json!((col_a * st.stroke_opacity * st.opacity).clamp(0.0, 1.0)));
                args.insert("lineCap".into(), json!(st.line_cap));
                args.insert("lineJoin".into(), json!(st.line_join));
                args.insert("miterLimit".into(), json!(st.miter_limit));
                if let Some(ref dashes) = st.dash_array {
                    let s = mat.approx_scale();
                    let scaled: Vec<f64> = dashes.iter().map(|d| (d * s).max(0.5)).collect();
                    args.insert("dashArray".into(), json!(scaled));
                    if st.dash_offset.abs() > 1e-6 {
                        args.insert("dashOffset".into(), json!(st.dash_offset * s));
                    }
                }
                stroke_enabled = true;
            }
        }
        if !stroke_enabled {
            args.insert("strokeEnabled".into(), json!(false));
        }
    }

    fn emit_node(
        &mut self,
        node: &XmlNode,
        parent_style: &StyleState,
        parent_mat: Affine2D,
        parent_group_ref: Option<&str>,
    ) {
        if matches!(
            node.tag.as_str(),
            "defs" | "style" | "title" | "desc" | "metadata" | "clippath" | "mask" | "filter" | "marker" | "symbol"
        ) {
            return;
        }
        let st = apply_style_attrs(parent_style, &node.attrs);
        if st.display_none {
            return;
        }
        let local_mat = node
            .attrs
            .get("transform")
            .map(|t| parse_transform_attr(t))
            .unwrap_or_else(Affine2D::identity);
        let mat = parent_mat.mul(local_mat);

        match node.tag.as_str() {
            "g" | "a" | "switch" => {
                if !has_visual_content(node) {
                    return;
                }
                self.group_counter += 1;
                let gvar = format!("$svg_g{}", self.group_counter);
                let gname = node_label(node, &format!("Group {}", self.group_counter));
                let mut gargs = json!({
                    "kind": "group",
                    "name": gname,
                    "position": 0
                });
                if let Some(pg) = parent_group_ref {
                    gargs["parentId"] = json!(pg);
                }
                self.steps.push(json!({
                    "command": "layer.create",
                    "saveAs": gvar,
                    "label": format!("SVG Group: {gname}"),
                    "arguments": gargs
                }));
                if st.opacity < 0.999 {
                    self.steps.push(json!({
                        "command": "opacity.commit",
                        "label": format!("Group Opacity: {gname}"),
                        "arguments": { "layerId": gvar, "opacity": st.opacity }
                    }));
                }
                for ch in &node.children {
                    self.emit_node(ch, &st, mat, Some(&gvar));
                }
            }
            "rect" => {
                let x = node.attrs.get("x").and_then(|s| parse_number_unit(s)).unwrap_or(0.0);
                let y = node.attrs.get("y").and_then(|s| parse_number_unit(s)).unwrap_or(0.0);
                let w = node.attrs.get("width").and_then(|s| parse_number_unit(s)).unwrap_or(0.0);
                let h = node.attrs.get("height").and_then(|s| parse_number_unit(s)).unwrap_or(0.0);
                if w <= 0.0 || h <= 0.0 {
                    return;
                }
                let rx = node.attrs.get("rx").and_then(|s| parse_number_unit(s)).unwrap_or(0.0);
                let ry = node.attrs.get("ry").and_then(|s| parse_number_unit(s)).unwrap_or(rx);
                let name = node_label(node, "Rectangle");
                let mut args = serde_json::Map::new();
                if mat.is_axis_aligned_uniform() && (rx - ry).abs() < 0.5 {
                    let (tx, ty) = mat.apply(x, y);
                    let s = mat.a;
                    args.insert("kind".into(), json!(if rx > 0.5 { "rounded-rect" } else { "rect" }));
                    args.insert("x".into(), json!(tx));
                    args.insert("y".into(), json!(ty));
                    args.insert("width".into(), json!(w * s));
                    args.insert("height".into(), json!(h * s));
                    if rx > 0.5 {
                        args.insert("cornerRadius".into(), json!(rx * s));
                    }
                } else {
                    let raw_d = rect_to_svg_path(x, y, w, h, rx, ry);
                    args.insert("kind".into(), json!("path"));
                    args.insert("svgPath".into(), json!(transform_svg_path_d(&raw_d, mat)));
                }
                args.insert("name".into(), json!(name));
                if let Some(pg) = parent_group_ref {
                    args.insert("parentId".into(), json!(pg));
                    args.insert("position".into(), json!(0));
                }
                self.apply_paint_to_shape(&mut args, &st, mat, false);
                self.shape_count += 1;
                self.steps.push(json!({ "command": "shape.create", "label": format!("SVG Rect: {name}"), "arguments": Value::Object(args) }));
            }
            "circle" | "ellipse" => {
                let cx = node.attrs.get("cx").and_then(|s| parse_number_unit(s)).unwrap_or(0.0);
                let cy = node.attrs.get("cy").and_then(|s| parse_number_unit(s)).unwrap_or(0.0);
                let (rx, ry) = if node.tag == "circle" {
                    let r = node.attrs.get("r").and_then(|s| parse_number_unit(s)).unwrap_or(0.0);
                    (r, r)
                } else {
                    (
                        node.attrs.get("rx").and_then(|s| parse_number_unit(s)).unwrap_or(0.0),
                        node.attrs.get("ry").and_then(|s| parse_number_unit(s)).unwrap_or(0.0),
                    )
                };
                if rx <= 0.0 || ry <= 0.0 {
                    return;
                }
                let name = node_label(node, if node.tag == "circle" { "Circle" } else { "Ellipse" });
                let mut args = serde_json::Map::new();
                if mat.is_axis_aligned_uniform() {
                    let (tx, ty) = mat.apply(cx - rx, cy - ry);
                    let s = mat.a;
                    args.insert("kind".into(), json!("ellipse"));
                    args.insert("x".into(), json!(tx));
                    args.insert("y".into(), json!(ty));
                    args.insert("width".into(), json!(rx * 2.0 * s));
                    args.insert("height".into(), json!(ry * 2.0 * s));
                } else {
                    let raw_d = ellipse_to_svg_path(cx, cy, rx, ry);
                    args.insert("kind".into(), json!("path"));
                    args.insert("svgPath".into(), json!(transform_svg_path_d(&raw_d, mat)));
                }
                args.insert("name".into(), json!(name));
                if let Some(pg) = parent_group_ref {
                    args.insert("parentId".into(), json!(pg));
                    args.insert("position".into(), json!(0));
                }
                self.apply_paint_to_shape(&mut args, &st, mat, false);
                self.shape_count += 1;
                self.steps.push(json!({ "command": "shape.create", "label": format!("SVG Ellipse: {name}"), "arguments": Value::Object(args) }));
            }
            "line" => {
                let x1 = node.attrs.get("x1").and_then(|s| parse_number_unit(s)).unwrap_or(0.0);
                let y1 = node.attrs.get("y1").and_then(|s| parse_number_unit(s)).unwrap_or(0.0);
                let x2 = node.attrs.get("x2").and_then(|s| parse_number_unit(s)).unwrap_or(0.0);
                let y2 = node.attrs.get("y2").and_then(|s| parse_number_unit(s)).unwrap_or(0.0);
                let (tx1, ty1) = mat.apply(x1, y1);
                let (tx2, ty2) = mat.apply(x2, y2);
                let name = node_label(node, "Line");
                let mut args = serde_json::Map::new();
                args.insert("kind".into(), json!("line"));
                args.insert("x1".into(), json!(tx1));
                args.insert("y1".into(), json!(ty1));
                args.insert("x2".into(), json!(tx2));
                args.insert("y2".into(), json!(ty2));
                args.insert("name".into(), json!(name));
                if let Some(pg) = parent_group_ref {
                    args.insert("parentId".into(), json!(pg));
                    args.insert("position".into(), json!(0));
                }
                self.apply_paint_to_shape(&mut args, &st, mat, true);
                args.insert("fillEnabled".into(), json!(false));
                if !args.get("strokeEnabled").and_then(Value::as_bool).unwrap_or(false) {
                    return;
                }
                self.shape_count += 1;
                self.steps.push(json!({ "command": "shape.create", "label": format!("SVG Line: {name}"), "arguments": Value::Object(args) }));
            }
            "polygon" | "polyline" => {
                let nums = node
                    .attrs
                    .get("points")
                    .map(|s| parse_number_list(s))
                    .unwrap_or_default();
                if nums.len() < 4 {
                    return;
                }
                let pts: Vec<Value> = nums
                    .chunks_exact(2)
                    .map(|pair| {
                        let (tx, ty) = mat.apply(pair[0], pair[1]);
                        json!([tx, ty])
                    })
                    .collect();
                let closed = node.tag == "polygon";
                let name = node_label(node, if closed { "Polygon" } else { "Polyline" });
                let mut args = serde_json::Map::new();
                args.insert("kind".into(), json!(if closed { "polygon" } else { "polyline" }));
                args.insert("points".into(), Value::Array(pts));
                args.insert("closed".into(), json!(closed));
                args.insert("name".into(), json!(name));
                if let Some(pg) = parent_group_ref {
                    args.insert("parentId".into(), json!(pg));
                    args.insert("position".into(), json!(0));
                }
                self.apply_paint_to_shape(&mut args, &st, mat, !closed);
                self.shape_count += 1;
                self.steps.push(json!({ "command": "shape.create", "label": format!("SVG {}: {name}", node.tag), "arguments": Value::Object(args) }));
            }
            "path" => {
                let Some(d) = node.attrs.get("d").filter(|s| !s.trim().is_empty()) else { return };
                let transformed_d = transform_svg_path_d(d, mat);
                if transformed_d.is_empty() {
                    return;
                }
                let name = node_label(node, "Path");
                let mut args = serde_json::Map::new();
                args.insert("kind".into(), json!("path"));
                args.insert("svgPath".into(), json!(transformed_d));
                args.insert("name".into(), json!(name));
                if let Some(pg) = parent_group_ref {
                    args.insert("parentId".into(), json!(pg));
                    args.insert("position".into(), json!(0));
                }
                self.apply_paint_to_shape(&mut args, &st, mat, false);
                self.shape_count += 1;
                self.steps.push(json!({ "command": "shape.create", "label": format!("SVG Path: {name}"), "arguments": Value::Object(args) }));
            }
            "text" => {
                let content = collect_text_content(node);
                if content.trim().is_empty() {
                    return;
                }
                let x = node.attrs.get("x").and_then(|s| parse_number_unit(s)).unwrap_or(0.0);
                let y = node.attrs.get("y").and_then(|s| parse_number_unit(s)).unwrap_or(0.0);
                let (tx, ty) = mat.apply(x, y);
                let scale = mat.approx_scale();
                let rot = mat.rotation_deg();
                let font_size = (st.font_size * scale).clamp(4.0, 1000.0);
                let (color_hex, col_a) = parse_svg_color(&st.fill).unwrap_or_else(|| ("#000000".to_string(), 1.0));
                let anchor_x = match st.text_anchor.as_str() {
                    "middle" => "center",
                    "end" => "right",
                    _ => "left",
                };
                let justify = match st.text_anchor.as_str() {
                    "middle" => "center",
                    "end" => "right",
                    _ => "left",
                };
                let name = node_label(node, &content.chars().take(32).collect::<String>());
                let mut targs = json!({
                    "content": content,
                    "name": name,
                    "x": tx.round() as i64,
                    "y": ty.round() as i64,
                    "fontSize": font_size,
                    "colorHex": color_hex,
                    "justify": justify,
                    "anchorX": anchor_x,
                    "anchorY": "baseline",
                });
                if let Some(ref fam) = st.font_family {
                    let bold = matches!(
                        st.font_weight.as_deref(),
                        Some("bold" | "700" | "800" | "900" | "600")
                    );
                    let font_str = if bold && !fam.to_ascii_lowercase().contains("bold") {
                        format!("{fam} Bold")
                    } else {
                        fam.clone()
                    };
                    targs["font"] = json!(font_str);
                }
                if st.letter_spacing.abs() > 1e-4 {
                    targs["letterSpacing"] = json!(st.letter_spacing * scale);
                }
                if rot.abs() > 0.05 {
                    targs["rotation"] = json!(rot);
                }
                if let Some(pg) = parent_group_ref {
                    targs["parentId"] = json!(pg);
                    targs["position"] = json!(0);
                }
                self.text_count += 1;
                self.steps.push(json!({
                    "command": "text.create",
                    "label": format!("SVG Text: {name}"),
                    "arguments": targs
                }));
                let total_op = (col_a * st.fill_opacity * st.opacity).clamp(0.0, 1.0);
                if total_op < 0.999 {
                    self.steps.push(json!({
                        "command": "opacity.commit",
                        "label": format!("Text Opacity: {name}"),
                        "arguments": { "layerId": "$lastLayer", "opacity": total_op }
                    }));
                }
            }
            _ => {
                for ch in &node.children {
                    self.emit_node(ch, &st, mat, parent_group_ref);
                }
            }
        }
    }
}

pub fn compile_svg_to_layer_steps(svg: &str, opts: &SvgImportOptions) -> Result<SvgCompileOutput, String> {
    if svg.len() > MAX_SVG_BYTES {
        return Err(format!("SVG payload exceeds {} MB safety limit", MAX_SVG_BYTES / (1024 * 1024)));
    }
    let mut parser = XmlParser::new(svg);
    let root = parser
        .parse_element(0)?
        .ok_or_else(|| "No root XML element found in SVG input".to_string())?;
    if root.tag != "svg" {
        return Err(format!("Expected root <svg> element, found <{}>", root.tag));
    }

    let (vb_x, vb_y, vb_w, vb_h) = if let Some(vb_str) = root.attrs.get("viewbox") {
        let nums = parse_number_list(vb_str);
        if nums.len() >= 4 && nums[2] > 0.0 && nums[3] > 0.0 {
            (nums[0], nums[1], nums[2], nums[3])
        } else {
            (0.0, 0.0, opts.canvas_width, opts.canvas_height)
        }
    } else {
        let w = root.attrs.get("width").and_then(|s| parse_number_unit(s)).unwrap_or(opts.canvas_width);
        let h = root.attrs.get("height").and_then(|s| parse_number_unit(s)).unwrap_or(opts.canvas_height);
        (0.0, 0.0, w.max(1.0), h.max(1.0))
    };

    let root_mat = if opts.fit_to_canvas {
        let pad = 0.94;
        let sx = (opts.canvas_width * pad) / vb_w.max(1.0);
        let sy = (opts.canvas_height * pad) / vb_h.max(1.0);
        let s = sx.min(sy);
        let ox = (opts.canvas_width - vb_w * s) * 0.5 + opts.offset_x;
        let oy = (opts.canvas_height - vb_h * s) * 0.5 + opts.offset_y;
        Affine2D::translate(ox, oy)
            .mul(Affine2D::scale(s, s))
            .mul(Affine2D::translate(-vb_x, -vb_y))
    } else {
        let s = opts.scale.unwrap_or(1.0).clamp(0.01, 100.0);
        Affine2D::translate(opts.offset_x, opts.offset_y)
            .mul(Affine2D::scale(s, s))
            .mul(Affine2D::translate(-vb_x, -vb_y))
    };

    let mut grads = HashMap::new();
    collect_gradients(&root, &mut grads);

    let mut compiler = Compiler {
        grads: &grads,
        steps: Vec::new(),
        group_counter: 0,
        shape_count: 0,
        text_count: 0,
    };

    let root_parent = if let Some(ref wrapper) = opts.root_group_name {
        if !wrapper.trim().is_empty() {
            compiler.group_counter += 1;
            let gvar = format!("$svg_g{}", compiler.group_counter);
            let mut gargs = json!({ "kind": "group", "name": wrapper.trim(), "position": 0 });
            if let Some(ref pg) = opts.parent_group {
                gargs["parentId"] = json!(pg);
            }
            compiler.steps.push(json!({
                "command": "layer.create",
                "saveAs": gvar,
                "label": format!("SVG Root Group: {}", wrapper.trim()),
                "arguments": gargs
            }));
            Some(gvar)
        } else {
            opts.parent_group.clone()
        }
    } else {
        opts.parent_group.clone()
    };

    let base_style = apply_style_attrs(&StyleState::default(), &root.attrs);
    for ch in &root.children {
        compiler.emit_node(ch, &base_style, root_mat, root_parent.as_deref());
    }

    if compiler.shape_count == 0 && compiler.text_count == 0 {
        return Err("SVG contained no drawable visual elements (<rect>, <circle>, <ellipse>, <line>, <polygon>, <polyline>, <path>, or <text>).".into());
    }

    Ok(SvgCompileOutput {
        steps: compiler.steps,
        group_count: compiler.group_counter,
        shape_count: compiler.shape_count,
        text_count: compiler.text_count,
        gradient_count: grads.len(),
        view_box: [vb_x, vb_y, vb_w, vb_h],
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compiles_nested_groups_gradients_bezier_paths_and_live_text() {
        let svg = r##"
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600">
          <defs>
            <linearGradient id="steel" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stop-color="#cbd5e1"/>
              <stop offset="50%" stop-color="#f8fafc"/>
              <stop offset="100%" stop-color="#475569"/>
            </linearGradient>
          </defs>
          <g id="Piston Assembly" opacity="0.95" transform="translate(100, 50)">
            <rect id="Piston Body" x="0" y="0" width="200" height="120" rx="12" fill="url(#steel)" stroke="#0f172a" stroke-width="3"/>
            <path id="Cam Lobe" d="M 10 10 C 50 10 90 40 90 80 A 30 30 0 0 1 30 80 Z" fill="#ef4444" stroke="#ffffff" stroke-dasharray="8 4"/>
            <line id="Centerline" x1="100" y1="-20" x2="100" y2="140" stroke="#38bdf8" stroke-width="1.5" stroke-dasharray="12 4 3 4"/>
            <text id="Title" x="100" y="160" text-anchor="middle" font-family="Helvetica Neue" font-weight="bold" font-size="24" fill="#ffffff">TDC 0&#176;</text>
          </g>
        </svg>
        "##;

        let out = compile_svg_to_layer_steps(
            svg,
            &SvgImportOptions {
                canvas_width: 1600.0,
                canvas_height: 1200.0,
                parent_group: None,
                root_group_name: None,
                offset_x: 0.0,
                offset_y: 0.0,
                scale: None,
                fit_to_canvas: false,
            },
        )
        .expect("compile svg");

        assert_eq!(out.group_count, 1);
        assert_eq!(out.shape_count, 3);
        assert_eq!(out.text_count, 1);
        assert_eq!(out.gradient_count, 1);
        assert_eq!(out.steps[0]["command"], "layer.create");
        assert_eq!(out.steps[0]["saveAs"], "$svg_g1");
        assert_eq!(out.steps[0]["arguments"]["name"], "Piston Assembly");

        let rect_step = out.steps.iter().find(|s| s["arguments"]["name"] == "Piston Body").unwrap();
        assert_eq!(rect_step["arguments"]["kind"], "rounded-rect");
        assert_eq!(rect_step["arguments"]["x"], 100.0);
        assert_eq!(rect_step["arguments"]["y"], 50.0);
        assert_eq!(rect_step["arguments"]["fillGradient"]["stops"].as_array().unwrap().len(), 3);

        let path_step = out.steps.iter().find(|s| s["arguments"]["name"] == "Cam Lobe").unwrap();
        assert_eq!(path_step["arguments"]["kind"], "path");
        assert_eq!(path_step["arguments"]["dashArray"], json!([8.0, 4.0]));
        assert!(path_step["arguments"]["svgPath"].as_str().unwrap().starts_with("M 110 60 C"));

        let text_step = out.steps.iter().find(|s| s["command"] == "text.create").unwrap();
        assert_eq!(text_step["arguments"]["content"], "TDC 0°");
        assert_eq!(text_step["arguments"]["anchorX"], "center");
        assert_eq!(text_step["arguments"]["anchorY"], "baseline");
        assert_eq!(text_step["arguments"]["font"], "Helvetica Neue Bold");
    }

    #[test]
    fn rejects_excessive_nesting_and_empty_svg() {
        let mut deep = String::from("<svg>");
        for _ in 0..40 {
            deep.push_str("<g>");
        }
        deep.push_str("<rect width='10' height='10'/>");
        for _ in 0..40 {
            deep.push_str("</g>");
        }
        deep.push_str("</svg>");
        let err = compile_svg_to_layer_steps(
            &deep,
            &SvgImportOptions {
                canvas_width: 500.0,
                canvas_height: 500.0,
                parent_group: None,
                root_group_name: None,
                offset_x: 0.0,
                offset_y: 0.0,
                scale: None,
                fit_to_canvas: false,
            },
        )
        .unwrap_err();
        assert!(err.contains("nesting"), "err={err}");

        let empty_err = compile_svg_to_layer_steps(
            "<svg><defs></defs></svg>",
            &SvgImportOptions {
                canvas_width: 500.0,
                canvas_height: 500.0,
                parent_group: None,
                root_group_name: None,
                offset_x: 0.0,
                offset_y: 0.0,
                scale: None,
                fit_to_canvas: false,
            },
        )
        .unwrap_err();
        assert!(empty_err.contains("no drawable"), "empty_err={empty_err}");
    }
}
