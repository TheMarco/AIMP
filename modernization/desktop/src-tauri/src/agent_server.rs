// SPDX-License-Identifier: GPL-3.0-or-later
// NeuralChroma Local MCP Server (Streamable HTTP JSON-RPC 2.0 on 127.0.0.1) + Set-of-Mark Annotated Renderer,
// Visual Diff Self-Verification, Reusable Macro Skills Registry, and C2PA-style AI Provenance Ledger.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordedSkillStep {
    pub command: String,
    pub arguments: Value,
    pub label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedAgentSkill {
    pub id: String,
    pub name: String,
    pub description: String,
    pub created_at_ms: u64,
    pub steps: Vec<RecordedSkillStep>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProvenanceEntry {
    pub timestamp_ms: u64,
    pub document_id: String,
    pub actor: String, // "human" | "apple-vision" | "mcp-generator" | "vision-llm" | "external-agent"
    pub action: String,
    pub detail: String,
    pub layer_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentServerStatus {
    pub running: bool,
    pub endpoint: String,
    pub port: u16,
    pub auth_token: String,
    pub request_count: u64,
    pub skill_count: usize,
    pub active_document: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ActiveDocPointer {
    pub document: String,
    pub incarnation: u64,
}

pub struct AgentServerManager {
    pub config_dir: Mutex<PathBuf>,
    pub port: Mutex<u16>,
    pub token: Mutex<String>,
    pub running: Arc<AtomicBool>,
    pub request_count: Arc<Mutex<u64>>,
    pub active_doc: Arc<Mutex<Option<ActiveDocPointer>>>,
    pub provenance: Arc<Mutex<Vec<ProvenanceEntry>>>,
}

impl AgentServerManager {
    pub fn new() -> Self {
        let mut raw = [0u8; 32];
        if getrandom::getrandom(&mut raw).is_err() {
            // Fallback should never happen on supported OSes, still avoid predictable 48-bit timestamp
            let ts = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            for (i, b) in raw.iter_mut().enumerate() {
                *b = ((ts >> ((i % 16) * 8)) as u8) ^ (std::process::id() as u8).wrapping_mul((i as u8).wrapping_add(17));
            }
        }
        let mut hex = String::with_capacity(64);
        for b in raw {
            hex.push_str(&format!("{b:02x}"));
        }
        let tok = format!("nc_{hex}");
        Self {
            config_dir: Mutex::new(std::env::temp_dir().join("neuralchroma-agent")),
            port: Mutex::new(47321),
            token: Mutex::new(tok),
            running: Arc::new(AtomicBool::new(false)),
            request_count: Arc::new(Mutex::new(0)),
            active_doc: Arc::new(Mutex::new(None)),
            provenance: Arc::new(Mutex::new(Vec::new())),
        }
    }

    pub fn auth_token(&self) -> String {
        self.token.lock().map(|g| g.clone()).unwrap_or_default()
    }

    pub fn set_config_dir(&self, dir: PathBuf) {
        if let Ok(mut g) = self.config_dir.lock() {
            *g = dir;
        }
    }

    pub fn set_active_doc(&self, document: Option<String>, incarnation: Option<u64>) {
        if let Ok(mut g) = self.active_doc.lock() {
            *g = match (document, incarnation) {
                (Some(d), Some(inc)) => Some(ActiveDocPointer {
                    document: d,
                    incarnation: inc,
                }),
                _ => None,
            };
        }
    }

    pub fn record_provenance(&self, entry: ProvenanceEntry) {
        if let Ok(mut log) = self.provenance.lock() {
            log.push(entry);
            if log.len() > 500 {
                let drop_n = log.len() - 500;
                log.drain(0..drop_n);
            }
        }
    }

    pub fn list_provenance(&self, document_id: Option<&str>) -> Vec<ProvenanceEntry> {
        let log = self.provenance.lock().map(|g| g.clone()).unwrap_or_default();
        match document_id {
            Some(doc) => log.into_iter().filter(|e| e.document_id == doc).collect(),
            None => log,
        }
    }

    fn skills_dir(&self) -> PathBuf {
        let base = self
            .config_dir
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| std::env::temp_dir().join("neuralchroma-agent"));
        base.join("skills")
    }

    pub fn list_skills(&self) -> Vec<SavedAgentSkill> {
        let dir = self.skills_dir();
        let mut out = Vec::new();
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for ent in entries.flatten() {
                if ent.path().extension().and_then(|s| s.to_str()) == Some("json") {
                    if let Ok(text) = std::fs::read_to_string(ent.path()) {
                        if let Ok(skill) = serde_json::from_str::<SavedAgentSkill>(&text) {
                            out.push(skill);
                        }
                    }
                }
            }
        }
        out.sort_by(|a, b| b.created_at_ms.cmp(&a.created_at_ms));
        out
    }

    pub fn save_skill(&self, skill: SavedAgentSkill) -> Result<SavedAgentSkill, String> {
        let dir = self.skills_dir();
        std::fs::create_dir_all(&dir).map_err(|e| format!("Failed creating skills dir: {e}"))?;
        let safe_id: String = skill
            .id
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
            .collect();
        let path = dir.join(format!("{safe_id}.json"));
        let json_str = serde_json::to_string_pretty(&skill).map_err(|e| e.to_string())?;
        std::fs::write(&path, json_str).map_err(|e| format!("Failed saving skill: {e}"))?;
        Ok(skill)
    }

    pub fn delete_skill(&self, id: &str) -> Result<(), String> {
        let safe_id: String = id
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
            .collect();
        let path = self.skills_dir().join(format!("{safe_id}.json"));
        if path.exists() {
            std::fs::remove_file(path).map_err(|e| format!("Failed deleting skill: {e}"))?;
        }
        Ok(())
    }

    pub fn status(&self) -> AgentServerStatus {
        let port = self.port.lock().map(|g| *g).unwrap_or(47321);
        let token = self.token.lock().map(|g| g.clone()).unwrap_or_default();
        let count = self.request_count.lock().map(|g| *g).unwrap_or(0);
        let doc = self
            .active_doc
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|d| d.document.clone()));
        AgentServerStatus {
            running: self.running.load(Ordering::SeqCst),
            endpoint: format!("http://127.0.0.1:{port}/mcp"),
            port,
            auth_token: token,
            request_count: count,
            skill_count: self.list_skills().len(),
            active_document: doc,
        }
    }
}

// --- Compact Scene Graph & Set-of-Mark Annotated Preview Renderer (Pure Rust!) ---

pub fn compact_scene_graph(snapshot: &Value) -> Value {
    fn summarize_layers(arr: &[Value], counter: &mut usize) -> Vec<Value> {
        let mut out = Vec::new();
        for node in arr {
            *counter += 1;
            let mark = *counter;
            let mut item = json!({
                "mark": mark,
                "id": node.get("id").cloned().unwrap_or(Value::Null),
                "name": node.get("name").cloned().unwrap_or(Value::Null),
                "kind": node.get("kind").cloned().unwrap_or(Value::Null),
                "bounds": [
                    node.get("offsetX").and_then(Value::as_i64).unwrap_or(0),
                    node.get("offsetY").and_then(Value::as_i64).unwrap_or(0),
                    node.get("width").and_then(Value::as_i64).unwrap_or(0),
                    node.get("height").and_then(Value::as_i64).unwrap_or(0)
                ],
                "opacity": node.get("opacity").and_then(Value::as_f64).unwrap_or(1.0),
                "mode": node.get("mode").cloned().unwrap_or(json!("normal")),
                "visible": node.get("visible").and_then(Value::as_bool).unwrap_or(true),
                "clipped": node.get("clipped").and_then(Value::as_bool).unwrap_or(false),
                "hasMask": node.get("hasMask").and_then(Value::as_bool).unwrap_or(false),
            });
            if let Some(txt) = node.get("text") {
                item["text"] = txt.clone();
            }
            if let Some(sh) = node.get("shape") {
                item["shape"] = sh.clone();
            }
            if let Some(adj) = node.get("adjustment") {
                item["adjustment"] = adj.clone();
            }
            if let Some(fxs) = node.get("filters").and_then(Value::as_array) {
                if !fxs.is_empty() {
                    item["filters"] = Value::Array(
                        fxs.iter()
                            .map(|f| {
                                json!({
                                    "id": f.get("id"),
                                    "op": f.get("operation"),
                                    "name": f.get("name"),
                                    "visible": f.get("visible")
                                })
                            })
                            .collect(),
                    );
                }
            }
            if let Some(children) = node.get("children").and_then(Value::as_array) {
                if !children.is_empty() {
                    item["children"] = Value::Array(summarize_layers(children, counter));
                }
            }
            out.push(item);
        }
        out
    }

    let mut mark_counter = 0usize;
    let layers = snapshot
        .get("layers")
        .and_then(Value::as_array)
        .map(|a| summarize_layers(a, &mut mark_counter))
        .unwrap_or_default();

    json!({
        "document": snapshot.get("document"),
        "incarnation": snapshot.get("incarnation"),
        "revision": snapshot.get("revision"),
        "name": snapshot.get("name"),
        "width": snapshot.get("width"),
        "height": snapshot.get("height"),
        "baseType": snapshot.get("baseType"),
        "precision": snapshot.get("precision"),
        "colorProfile": snapshot.get("colorProfile").and_then(|c| c.get("name")),
        "selection": snapshot.get("selection"),
        "history": snapshot.get("history"),
        "layers": layers
    })
}

/// Downscales RGBA8 image to fit `max_edge`, draws Set-of-Mark numbered bounding boxes onto pixels,
/// and returns (out_w, out_h, png_bytes, legend_json).
pub fn render_annotated_som_png(
    src_w: u32,
    src_h: u32,
    src_rgba: &[u8],
    layers: &[Value],
    max_edge: u32,
    annotate: bool,
) -> (u32, u32, Vec<u8>, Vec<Value>) {
    let max_e = max_edge.clamp(128, 2048);
    let scale = (max_e as f32 / src_w.max(src_h).max(1) as f32).min(1.0);
    let ow = ((src_w as f32 * scale).round() as u32).max(1);
    let oh = ((src_h as f32 * scale).round() as u32).max(1);
    let mut out = vec![0u8; (ow * oh * 4) as usize];

    for y in 0..oh {
        let sy = ((y as f32 / oh as f32) * src_h as f32).min((src_h - 1) as f32) as u32;
        for x in 0..ow {
            let sx = ((x as f32 / ow as f32) * src_w as f32).min((src_w - 1) as f32) as u32;
            let si = ((sy * src_w + sx) * 4) as usize;
            let di = ((y * ow + x) * 4) as usize;
            if si + 4 <= src_rgba.len() {
                out[di..di + 4].copy_from_slice(&src_rgba[si..si + 4]);
            }
        }
    }

    let mut legend = Vec::new();
    let palette: [[u8; 3]; 6] = [
        [56, 189, 248],  // cyan
        [244, 63, 94],   // crimson
        [168, 85, 247],  // purple
        [34, 197, 94],   // green
        [249, 115, 22],  // orange
        [250, 204, 21],  // amber
    ];

    fn collect_flat(nodes: &[Value], acc: &mut Vec<(usize, Value)>) {
        for n in nodes {
            let idx = acc.len() + 1;
            acc.push((idx, n.clone()));
            if let Some(ch) = n.get("children").and_then(Value::as_array) {
                collect_flat(ch, acc);
            }
        }
    }
    let mut flat = Vec::new();
    collect_flat(layers, &mut flat);

    for (mark, node) in &flat {
        let vis = node.get("visible").and_then(Value::as_bool).unwrap_or(true);
        let lx = node.get("offsetX").and_then(Value::as_i64).unwrap_or(0);
        let ly = node.get("offsetY").and_then(Value::as_i64).unwrap_or(0);
        let lw = node.get("width").and_then(Value::as_i64).unwrap_or(0);
        let lh = node.get("height").and_then(Value::as_i64).unwrap_or(0);
        legend.push(json!({
            "mark": mark,
            "id": node.get("id"),
            "name": node.get("name"),
            "visible": vis,
            "bounds": [lx, ly, lw, lh]
        }));

        if !annotate || !vis || lw <= 0 || lh <= 0 {
            continue;
        }
        let col = palette[(mark - 1) % palette.len()];
        let x0 = ((lx as f32 * scale).round() as i32).clamp(0, ow as i32 - 1);
        let y0 = ((ly as f32 * scale).round() as i32).clamp(0, oh as i32 - 1);
        let x1 = (((lx + lw) as f32 * scale).round() as i32).clamp(x0, ow as i32 - 1);
        let y1 = (((ly + lh) as f32 * scale).round() as i32).clamp(y0, oh as i32 - 1);

        // Draw crisp 2px bounding box border + corner tag square
        let mut put = |px: i32, py: i32, rgb: [u8; 3]| {
            if px >= 0 && px < ow as i32 && py >= 0 && py < oh as i32 {
                let i = ((py as u32 * ow + px as u32) * 4) as usize;
                out[i] = rgb[0];
                out[i + 1] = rgb[1];
                out[i + 2] = rgb[2];
                out[i + 3] = 255;
            }
        };
        for x in x0..=x1 {
            put(x, y0, col);
            put(x, y0 + 1, col);
            put(x, y1, col);
            put(x, y1 - 1, col);
        }
        for y in y0..=y1 {
            put(x0, y, col);
            put(x0 + 1, y, col);
            put(x1, y, col);
            put(x1 - 1, y, col);
        }
        // Colored mark badge top-left of layer box
        for dy in 0..14 {
            for dx in 0..18 {
                put(x0 + dx, y0 + dy, col);
            }
        }
        // Simple crisp 3x5 bitmap digits for mark number (1..99)
        draw_tiny_number(&mut out, ow, oh, x0 + 3, y0 + 4, *mark);
    }

    let png = crate::formats::encode_rgba_png(ow, oh, &out);
    (ow, oh, png, legend)
}

fn draw_tiny_number(buf: &mut [u8], w: u32, h: u32, x0: i32, y0: i32, num: usize) {
    const DIGITS: [[u8; 5]; 10] = [
        [0b111, 0b101, 0b101, 0b101, 0b111],
        [0b010, 0b110, 0b010, 0b010, 0b111],
        [0b111, 0b001, 0b111, 0b100, 0b111],
        [0b111, 0b001, 0b111, 0b001, 0b111],
        [0b101, 0b101, 0b111, 0b001, 0b001],
        [0b111, 0b100, 0b111, 0b001, 0b111],
        [0b111, 0b100, 0b111, 0b101, 0b111],
        [0b111, 0b001, 0b010, 0b010, 0b010],
        [0b111, 0b101, 0b111, 0b101, 0b111],
        [0b111, 0b101, 0b111, 0b001, 0b111],
    ];
    let s = num.to_string();
    for (ci, ch) in s.chars().take(3).enumerate() {
        let d = (ch as u8).saturating_sub(b'0') as usize;
        if d >= 10 {
            continue;
        }
        for (ry, &row_bits) in DIGITS[d].iter().enumerate() {
            for rx in 0..3 {
                if (row_bits >> (2 - rx)) & 1 == 1 {
                    let px = x0 + (ci as i32) * 4 + rx;
                    let py = y0 + ry as i32;
                    if px >= 0 && px < w as i32 && py >= 0 && py < h as i32 {
                        let i = ((py as u32 * w + px as u32) * 4) as usize;
                        buf[i] = 10;
                        buf[i + 1] = 14;
                        buf[i + 2] = 22;
                        buf[i + 3] = 255;
                    }
                }
            }
        }
    }
}

/// Computes visual diff metrics + side-by-side Before | After PNG composite for agent self-verification!
pub fn compute_visual_diff(
    w: u32,
    h: u32,
    before_rgba: &[u8],
    after_rgba: &[u8],
) -> (f64, f64, [u32; 4], Vec<u8>) {
    let npix = (w as usize) * (h as usize);
    let mut changed = 0usize;
    let mut sum_delta = 0.0f64;
    let mut min_x = w;
    let mut min_y = h;
    let mut max_x = 0u32;
    let mut max_y = 0u32;

    for y in 0..h {
        for x in 0..w {
            let i = ((y * w + x) * 4) as usize;
            if i + 4 > before_rgba.len() || i + 4 > after_rgba.len() {
                continue;
            }
            let dr = (before_rgba[i] as f64 - after_rgba[i] as f64).abs();
            let dg = (before_rgba[i + 1] as f64 - after_rgba[i + 1] as f64).abs();
            let db = (before_rgba[i + 2] as f64 - after_rgba[i + 2] as f64).abs();
            let da = (before_rgba[i + 3] as f64 - after_rgba[i + 3] as f64).abs();
            let diff = (dr + dg + db + da) * 0.25;
            sum_delta += diff;
            if diff > 4.0 {
                changed += 1;
                min_x = min_x.min(x);
                min_y = min_y.min(y);
                max_x = max_x.max(x);
                max_y = max_y.max(y);
            }
        }
    }

    let changed_pct = if npix > 0 { (changed as f64 / npix as f64) * 100.0 } else { 0.0 };
    let mean_delta = if npix > 0 { sum_delta / npix as f64 } else { 0.0 };
    let bbox = if changed > 0 {
        [min_x, min_y, max_x.saturating_sub(min_x) + 1, max_y.saturating_sub(min_y) + 1]
    } else {
        [0, 0, 0, 0]
    };

    // Build side-by-side preview (max 512px per half)
    let scale = (512.0 / w.max(h).max(1) as f32).min(1.0);
    let hw = ((w as f32 * scale).round() as u32).max(1);
    let hh = ((h as f32 * scale).round() as u32).max(1);
    let out_w = hw * 2 + 2;
    let mut sbs = vec![255u8; (out_w * hh * 4) as usize];
    for y in 0..hh {
        let sy = ((y as f32 / hh as f32) * h as f32).min((h - 1) as f32) as u32;
        for x in 0..hw {
            let sx = ((x as f32 / hw as f32) * w as f32).min((w - 1) as f32) as u32;
            let si = ((sy * w + sx) * 4) as usize;
            let li = ((y * out_w + x) * 4) as usize;
            let ri = ((y * out_w + (hw + 2 + x)) * 4) as usize;
            if si + 4 <= before_rgba.len() {
                sbs[li..li + 4].copy_from_slice(&before_rgba[si..si + 4]);
            }
            if si + 4 <= after_rgba.len() {
                sbs[ri..ri + 4].copy_from_slice(&after_rgba[si..si + 4]);
            }
        }
        // Cyan center divider
        for dx in 0..2 {
            let ci = ((y * out_w + hw + dx) * 4) as usize;
            sbs[ci..ci + 4].copy_from_slice(&[56, 189, 248, 255]);
        }
    }
    let png = crate::formats::encode_rgba_png(out_w, hh, &sbs);
    (changed_pct, mean_delta, bbox, png)
}

pub fn encode_base64_str(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let v = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((v >> 18) & 63) as usize] as char);
        out.push(TABLE[((v >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((v >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(v & 63) as usize] as char } else { '=' });
    }
    out
}

pub fn build_mcp_tools_list(skills: &[SavedAgentSkill]) -> Vec<Value> {
    let mut tools = vec![
        json!({
            "name": "neuralchroma_scene_graph",
            "description": "Returns a compact JSON scene graph of the active NeuralChroma document (layers, bounds, text, filters, masks, selection, precision, color profile).",
            "inputSchema": { "type": "object", "properties": { "document": { "type": "string" } } }
        }),
        json!({
            "name": "neuralchroma_render_annotated",
            "description": "Renders a Set-of-Mark annotated preview PNG of the active canvas with numbered layer bounding boxes so Vision-LLMs see exact layer IDs and layout.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "maxEdge": { "type": "integer", "default": 1024 },
                    "annotateLayers": { "type": "boolean", "default": true }
                }
            }
        }),
        json!({
            "name": "neuralchroma_batch_execute",
            "description": "Executes an ordered array of native NeuralChroma/GIMP protocol v1 commands live against the open document, syncing the GUI immediately and preserving full undo.",
            "inputSchema": {
                "type": "object",
                "required": ["steps"],
                "properties": {
                    "steps": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "required": ["command"],
                            "properties": {
                                "command": { "type": "string" },
                                "arguments": { "type": "object" }
                            }
                        }
                    }
                }
            }
        }),
        json!({
            "name": "neuralchroma_visual_diff",
            "description": "Executes a batch of edits and returns a side-by-side Before|After PNG composite plus exact changed-pixel % and changed bounding box for visual self-verification.",
            "inputSchema": {
                "type": "object",
                "required": ["steps"],
                "properties": { "steps": { "type": "array" } }
            }
        }),
        json!({
            "name": "neuralchroma_list_commands",
            "description": "Returns the complete schema inventory of all 118 native GIMP 3.2.8 C worker commands supported by neuralchroma_batch_execute.",
            "inputSchema": { "type": "object", "properties": {} }
        }),
        json!({
            "name": "neuralchroma_vision_action",
            "description": "Runs local Apple Neural Engine / Metal CoreImage operations on the active layer (lift-subject, select-sky, auto-enhance, super-res).",
            "inputSchema": {
                "type": "object",
                "required": ["layerId", "action"],
                "properties": {
                    "layerId": { "type": "string" },
                    "action": { "type": "string", "enum": ["lift-subject", "select-sky", "auto-enhance", "super-res"] },
                    "scale": { "type": "number" },
                    "invertMask": { "type": "boolean" }
                }
            }
        }),
        json!({
            "name": "neuralchroma_semantic_mask",
            "description": "Creates a crisp foreground matte restricted to a Vision-LLM normalized bounding box [x, y, width, height] in 0..1 coordinates to isolate a specific named object.",
            "inputSchema": {
                "type": "object",
                "required": ["layerId", "box"],
                "properties": {
                    "layerId": { "type": "string" },
                    "box": { "type": "array", "items": { "type": "number" }, "minItems": 4, "maxItems": 4 },
                    "feather": { "type": "number", "default": 2.0 }
                }
            }
        }),
        json!({
            "name": "neuralchroma_provenance_report",
            "description": "Returns the C2PA-style non-destructive edit and AI provenance ledger for the active document.",
            "inputSchema": { "type": "object", "properties": {} }
        }),
    ];

    // Dynamically expose every user-recorded reusable Macro Skill as a first-class MCP tool!
    for sk in skills {
        tools.push(json!({
            "name": format!("skill_{}", sk.id),
            "description": format!("Reusable NeuralChroma Skill '{}': {} ({} steps)", sk.name, sk.description, sk.steps.len()),
            "inputSchema": { "type": "object", "properties": {} }
        }));
    }
    tools
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn is_allowed_loopback_host(host: &str) -> bool {
    let trimmed = host.trim().to_ascii_lowercase();
    if trimmed.is_empty() {
        return true;
    }
    let bare = if let Some(rest) = trimmed.strip_prefix('[') {
        rest.split(']').next().unwrap_or("")
    } else {
        trimmed.split(':').next().unwrap_or("")
    };
    matches!(bare, "127.0.0.1" | "localhost" | "::1")
}

fn is_allowed_origin(origin: &str) -> bool {
    let trimmed = origin.trim().to_ascii_lowercase();
    if trimmed.is_empty() {
        return true;
    }
    if trimmed == "tauri://localhost" || trimmed == "https://tauri.localhost" {
        return true;
    }
    for prefix in ["http://127.0.0.1", "http://localhost", "http://[::1]"] {
        if let Some(rest) = trimmed.strip_prefix(prefix) {
            if rest.is_empty() || rest.starts_with(':') {
                return true;
            }
        }
    }
    false
}

/// Validates file paths supplied by external MCP agents so they cannot touch sensitive dot-config files
/// or perform path traversal attacks.
#[allow(dead_code)]
pub fn validate_external_agent_path(path: &str) -> Result<PathBuf, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err("Invalid empty or NUL file path".to_string());
    }
    let pb = PathBuf::from(trimmed);
    for comp in pb.components() {
        if matches!(comp, std::path::Component::ParentDir) {
            return Err("Path traversal ('..') is forbidden for external MCP agents".to_string());
        }
    }
    let lower = trimmed.to_ascii_lowercase().replace('\\', "/");
    for blocked in [
        "/.ssh/",
        "/.aws/",
        "/.gnupg/",
        "/.kube/",
        "/.bashrc",
        "/.zshrc",
        "/.profile",
        "/.bash_profile",
        "/.zprofile",
        "/etc/passwd",
        "/etc/shadow",
        "/library/keychains/",
    ] {
        if lower.contains(blocked) {
            return Err(format!("Refused external agent access to sensitive path: {trimmed}"));
        }
    }
    Ok(pb)
}

/// Minimal, zero-dependency HTTP/1.1 Streamable MCP transport bound strictly to 127.0.0.1
/// with mandatory Bearer token authentication, Host validation, and strict Origin rejection.
pub fn spawn_mcp_http_server<F>(
    port: u16,
    running: Arc<AtomicBool>,
    expected_token: String,
    handler: Arc<F>,
) -> Result<(), String>
where
    F: Fn(&str, &str, &str) -> (u16, String, String) + Send + Sync + 'static,
{
    let listener = TcpListener::bind(("127.0.0.1", port))
        .map_err(|e| format!("Failed binding NeuralChroma MCP Server on 127.0.0.1:{port}: {e}"))?;
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("set_nonblocking failed: {e}"))?;
    running.store(true, Ordering::SeqCst);
    let token_arc = Arc::new(expected_token);

    std::thread::spawn(move || {
        while running.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((stream, _)) => {
                    let h = Arc::clone(&handler);
                    let tok = Arc::clone(&token_arc);
                    std::thread::spawn(move || {
                        let _ = handle_http_conn(stream, &tok, &*h);
                    });
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(std::time::Duration::from_millis(25));
                }
                Err(_) => break,
            }
        }
    });
    Ok(())
}

fn handle_http_conn<F>(mut stream: TcpStream, expected_token: &str, handler: &F) -> std::io::Result<()>
where
    F: Fn(&str, &str, &str) -> (u16, String, String),
{
    stream.set_nonblocking(false)?;
    stream.set_read_timeout(Some(std::time::Duration::from_secs(10)))?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut req_line = String::new();
    if reader.read_line(&mut req_line)? == 0 {
        return Ok(());
    }
    let parts: Vec<&str> = req_line.trim().split_whitespace().collect();
    if parts.len() < 2 {
        return Ok(());
    }
    let method = parts[0];
    let path = parts[1];
    let mut content_len = 0usize;
    let mut auth_header: Option<String> = None;
    let mut host_header: Option<String> = None;
    let mut origin_header: Option<String> = None;
    let mut header_count = 0usize;
    loop {
        header_count += 1;
        if header_count > 128 {
            break;
        }
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 {
            break;
        }
        if line == "\r\n" || line == "\n" || line.is_empty() {
            break;
        }
        if let Some((name, val)) = line.split_once(':') {
            let k = name.trim().to_ascii_lowercase();
            let v = val.trim().to_string();
            match k.as_str() {
                "content-length" => content_len = v.parse().unwrap_or(0),
                "authorization" => auth_header = Some(v),
                "host" => host_header = Some(v),
                "origin" => origin_header = Some(v),
                _ => {}
            }
        }
    }

    let write_resp = |stream: &mut TcpStream, code: u16, ctype: &str, resp_body: &str, extra_hdr: &str| -> std::io::Result<()> {
        let status_text = match code {
            200 => "OK",
            204 => "No Content",
            400 => "Bad Request",
            401 => "Unauthorized",
            403 => "Forbidden",
            404 => "Not Found",
            _ => "Internal Server Error",
        };
        let header = format!(
            "HTTP/1.1 {code} {status_text}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\n{extra_hdr}Connection: close\r\n\r\n",
            resp_body.len()
        );
        stream.write_all(header.as_bytes())?;
        stream.write_all(resp_body.as_bytes())?;
        stream.flush()
    };

    // 1. Reject DNS rebinding (non-loopback Host header)
    if let Some(ref host) = host_header {
        if !is_allowed_loopback_host(host) {
            return write_resp(
                &mut stream,
                403,
                "application/json",
                r#"{"error":"Forbidden Host header — loopback only"}"#,
                "",
            );
        }
    }

    // 2. Reject cross-origin browser requests (no wildcard CORS!)
    if let Some(ref origin) = origin_header {
        if !is_allowed_origin(origin) {
            return write_resp(
                &mut stream,
                403,
                "application/json",
                r#"{"error":"Forbidden cross-origin request"}"#,
                "",
            );
        }
    }

    if method == "OPTIONS" {
        return write_resp(&mut stream, 405, "text/plain", "Method Not Allowed", "");
    }

    // 3. Enforce constant-time Bearer token verification on every request
    let provided_token = auth_header
        .as_deref()
        .and_then(|h| {
            let trimmed = h.trim();
            if trimmed.len() > 7 && trimmed[..7].eq_ignore_ascii_case("bearer ") {
                Some(trimmed[7..].trim())
            } else {
                None
            }
        })
        .unwrap_or("");
    if expected_token.is_empty()
        || !constant_time_eq(provided_token.as_bytes(), expected_token.as_bytes())
    {
        return write_resp(
            &mut stream,
            401,
            "application/json",
            r#"{"error":"Unauthorized — provide Authorization: Bearer <token> from NeuralChroma Agent Hub"}"#,
            "WWW-Authenticate: Bearer realm=\"NeuralChroma\"\r\n",
        );
    }

    let mut body_buf = vec![0u8; content_len.min(8 * 1024 * 1024)];
    if content_len > 0 {
        reader.read_exact(&mut body_buf)?;
    }
    let body = String::from_utf8_lossy(&body_buf);
    let (code, ctype, resp_body) = handler(method, path, &body);
    write_resp(&mut stream, code, &ctype, &resp_body, "")
}

/// Applies a normalized Vision-LLM bounding box [nx, ny, nw, nh] onto a foreground matte
/// so only the named object inside the box stays masked cleanly with soft feathered edges.
pub fn apply_semantic_box_to_matte(
    matte_rgba: &[u8],
    w: usize,
    h: usize,
    box_norm: [f32; 4],
    feather_px: f32,
) -> Vec<u8> {
    let x0 = (box_norm[0].clamp(0.0, 1.0) * w as f32) as f32;
    let y0 = (box_norm[1].clamp(0.0, 1.0) * h as f32) as f32;
    let x1 = ((box_norm[0] + box_norm[2]).clamp(0.0, 1.0) * w as f32) as f32;
    let y1 = ((box_norm[1] + box_norm[3]).clamp(0.0, 1.0) * h as f32) as f32;
    let f = feather_px.max(1.0);
    let mut out = vec![0u8; w * h * 4];
    for y in 0..h {
        let fy = y as f32;
        let wy = ((fy - y0) / f).clamp(0.0, 1.0).min(((y1 - fy) / f).clamp(0.0, 1.0));
        for x in 0..w {
            let fx = x as f32;
            let wx = ((fx - x0) / f).clamp(0.0, 1.0).min(((x1 - fx) / f).clamp(0.0, 1.0));
            let i = (y * w + x) * 4;
            let m = matte_rgba.get(i + 3).copied().unwrap_or(255) as f32;
            let v = (m * wx * wy).round().clamp(0.0, 255.0) as u8;
            out[i] = v;
            out[i + 1] = v;
            out[i + 2] = v;
            out[i + 3] = v;
        }
    }
    out
}

pub fn save_json_file(path: &Path, val: &Value) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let txt = serde_json::to_string_pretty(val).map_err(|e| e.to_string())?;
    std::fs::write(path, txt).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_annotated_som_png_and_computes_visual_diff() {
        let w = 64u32;
        let h = 48u32;
        let before = vec![40u8; (w * h * 4) as usize];
        let mut after = before.clone();
        for y in 10..30 {
            for x in 12..40 {
                let i = ((y * w + x) * 4) as usize;
                after[i..i + 4].copy_from_slice(&[220, 120, 40, 255]);
            }
        }
        let layers = vec![json!({
            "id": "layer-1", "name": "Hero", "visible": true,
            "offsetX": 12, "offsetY": 10, "width": 28, "height": 20
        })];
        let (ow, oh, som_png, legend) = render_annotated_som_png(w, h, &after, &layers, 256, true);
        assert_eq!((ow, oh), (64, 48));
        assert!(som_png.starts_with(&[137, 80, 78, 71]));
        assert_eq!(legend.len(), 1);

        let (pct, delta, bbox, diff_png) = compute_visual_diff(w, h, &before, &after);
        assert!(pct > 15.0 && delta > 5.0);
        assert_eq!(bbox, [12, 10, 28, 20]);
        assert!(diff_png.starts_with(&[137, 80, 78, 71]));
    }

    #[test]
    fn mcp_http_server_enforces_bearer_auth_host_origin_and_no_wildcard_cors() {
        let running = Arc::new(AtomicBool::new(false));
        let port = 47491u16;
        let expected_token = "nc_test_secret_token_0123456789abcdef".to_string();
        let handler = Arc::new(|method: &str, path: &str, body: &str| -> (u16, String, String) {
            if method == "GET" && path == "/health" {
                return (200, "application/json".into(), "{\"ok\":true}".into());
            }
            let req: Value = serde_json::from_str(body).unwrap_or(json!({}));
            let id = req.get("id").cloned().unwrap_or(json!(1));
            let m = req.get("method").and_then(Value::as_str).unwrap_or("");
            let res = match m {
                "initialize" => json!({"jsonrpc":"2.0","id":id,"result":{"protocolVersion":"2025-03-26","serverInfo":{"name":"neuralchroma-mcp","version":"1.2.2"},"capabilities":{"tools":{}}}}),
                "tools/list" => json!({"jsonrpc":"2.0","id":id,"result":{"tools": build_mcp_tools_list(&[])}}),
                _ => json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"not found"}}),
            };
            (200, "application/json".into(), res.to_string())
        });
        spawn_mcp_http_server(port, Arc::clone(&running), expected_token.clone(), handler)
            .expect("spawn mcp server");
        std::thread::sleep(std::time::Duration::from_millis(60));

        let send_raw = |raw_req: &str| -> String {
            let mut s = TcpStream::connect(("127.0.0.1", port)).expect("connect");
            s.write_all(raw_req.as_bytes()).unwrap();
            let mut resp = String::new();
            s.read_to_string(&mut resp).unwrap();
            resp
        };

        let payload = r#"{"jsonrpc":"2.0","id":7,"method":"tools/list","params":{}}"#;

        // 1. Missing Authorization header MUST return 401 Unauthorized
        let unauth = send_raw(&format!(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
            payload.len(),
            payload
        ));
        assert!(unauth.starts_with("HTTP/1.1 401"), "unauth={unauth}");
        assert!(!unauth.contains("Access-Control-Allow-Origin: *"));

        // 2. Wrong Bearer token MUST return 401 Unauthorized
        let bad_tok = send_raw(&format!(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer wrong\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
            payload.len(),
            payload
        ));
        assert!(bad_tok.starts_with("HTTP/1.1 401"), "bad_tok={bad_tok}");

        // 3. Foreign Origin header MUST return 403 Forbidden (even with valid token)
        let bad_origin = send_raw(&format!(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: https://evil.example\r\nAuthorization: Bearer {expected_token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
            payload.len(),
            payload
        ));
        assert!(bad_origin.starts_with("HTTP/1.1 403"), "bad_origin={bad_origin}");

        // 4. Non-loopback Host header (DNS rebinding) MUST return 403 Forbidden
        let bad_host = send_raw(&format!(
            "POST /mcp HTTP/1.1\r\nHost: attacker.example:{port}\r\nAuthorization: Bearer {expected_token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
            payload.len(),
            payload
        ));
        assert!(bad_host.starts_with("HTTP/1.1 403"), "bad_host={bad_host}");

        // 5. Valid Bearer token + loopback Host returns 200 OK with no wildcard CORS
        let ok_resp = send_raw(&format!(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {expected_token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
            payload.len(),
            payload
        ));
        running.store(false, Ordering::SeqCst);

        assert!(ok_resp.starts_with("HTTP/1.1 200 OK"), "ok_resp={ok_resp}");
        assert!(!ok_resp.contains("Access-Control-Allow-Origin: *"));
        assert!(ok_resp.contains("neuralchroma_scene_graph"));
        assert!(ok_resp.contains("neuralchroma_render_annotated"));
        assert!(ok_resp.contains("neuralchroma_batch_execute"));
        assert!(ok_resp.contains("neuralchroma_visual_diff"));

        // 6. Verify AgentServerManager generates high-entropy 256-bit tokens
        let mgr1 = AgentServerManager::new();
        let mgr2 = AgentServerManager::new();
        assert!(mgr1.auth_token().starts_with("nc_"));
        assert_eq!(mgr1.auth_token().len(), 67);
        assert_ne!(mgr1.auth_token(), mgr2.auth_token());

        // 7. Verify external path validation blocks traversal and sensitive dotfiles
        assert!(validate_external_agent_path("/Users/test/.ssh/authorized_keys").is_err());
        assert!(validate_external_agent_path("/tmp/../../etc/passwd").is_err());
        assert!(validate_external_agent_path("/tmp/render.png").is_ok());
    }
}
