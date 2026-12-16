use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchConfig {
    pub inputs: Vec<String>,
    pub output_dir: String,
    pub max_long_edge: u32,
    pub format: String, // "jpeg" | "png" | "webp" | "tiff"
    pub quality: u32,
    pub matte_hex: String,
    pub allow_overwrite: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchItemReport {
    pub input_path: String,
    pub dest_path: String,
    pub filename: String,
    pub status: String, // "ready" | "collision" | "overwrite_blocked" | "completed" | "failed" | "canceled"
    pub orig_width: Option<u32>,
    pub orig_height: Option<u32>,
    pub out_width: Option<u32>,
    pub out_height: Option<u32>,
    pub resized: bool,
    pub had_alpha: bool,
    pub matte_applied: bool,
    pub bytes: Option<u64>,
    pub warnings: Vec<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchSummary {
    pub dry_run: bool,
    pub canceled: bool,
    pub total: usize,
    pub ready_or_completed: usize,
    pub failed: usize,
    pub skipped: usize,
    pub collisions: usize,
    pub overwrite_blocked: usize,
    pub items: Vec<BatchItemReport>,
}

pub fn format_extension(format: &str) -> Result<&'static str, String> {
    match format {
        "jpeg" => Ok("jpg"),
        "png" => Ok("png"),
        "webp" => Ok("webp"),
        "tiff" => Ok("tiff"),
        other => Err(format!("Unsupported batch format '{other}'")),
    }
}

/// Resolves output paths and detects case-insensitive collisions & overwrite blocks before writing any files.
pub fn resolve_batch_targets(cfg: &BatchConfig) -> Result<Vec<(String, PathBuf, String, bool, bool)>, String> {
    let ext = format_extension(&cfg.format)?;
    let out_dir = Path::new(&cfg.output_dir);
    if !out_dir.is_absolute() {
        return Err("Output directory must be an absolute path".to_string());
    }
    if cfg.inputs.is_empty() {
        return Err("Select at least one input file".to_string());
    }

    let mut counts: HashMap<String, usize> = HashMap::new();
    let mut provisional = Vec::with_capacity(cfg.inputs.len());
    for raw in &cfg.inputs {
        let p = Path::new(raw);
        let stem = p
            .file_stem()
            .and_then(|s| s.to_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("output");
        let filename = format!("{stem}.{ext}");
        let key = filename.to_lowercase();
        *counts.entry(key.clone()).or_insert(0) += 1;
        provisional.push((raw.clone(), out_dir.join(&filename), filename, key));
    }

    let mut resolved = Vec::with_capacity(provisional.len());
    for (input, dest, filename, key) in provisional {
        let collides = counts.get(&key).copied().unwrap_or(0) > 1;
        let exists = dest.exists();
        resolved.push((input, dest, filename, collides, exists));
    }
    Ok(resolved)
}

pub struct BatchCoordinator {
    cancel_flag: Arc<AtomicBool>,
    running: Mutex<bool>,
}

impl BatchCoordinator {
    pub fn new() -> Self {
        Self {
            cancel_flag: Arc::new(AtomicBool::new(false)),
            running: Mutex::new(false),
        }
    }

    pub fn begin(&self) -> Result<Arc<AtomicBool>, String> {
        let mut r = self.running.lock().map_err(|_| "Batch lock poisoned".to_string())?;
        if *r {
            return Err("A batch export is already running".to_string());
        }
        *r = true;
        self.cancel_flag.store(false, Ordering::SeqCst);
        Ok(Arc::clone(&self.cancel_flag))
    }

    pub fn finish(&self) {
        if let Ok(mut r) = self.running.lock() {
            *r = false;
        }
    }

    pub fn cancel(&self) {
        self.cancel_flag.store(true, Ordering::SeqCst);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn detects_case_insensitive_collisions_and_overwrite_blocks() {
        let dir = std::env::temp_dir().join("gimp-next-m7-batch-unit");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let existing = dir.join("photo.jpg");
        fs::write(&existing, b"existing file").unwrap();

        let cfg = BatchConfig {
            inputs: vec![
                "/in/a/Logo.png".into(),
                "/in/b/logo.PNG".into(),
                "/in/c/photo.tif".into(),
            ],
            output_dir: dir.display().to_string(),
            max_long_edge: 1600,
            format: "jpeg".into(),
            quality: 90,
            matte_hex: "#ffffff".into(),
            allow_overwrite: false,
        };
        let targets = resolve_batch_targets(&cfg).expect("resolve");
        assert_eq!(targets.len(), 3);
        // Logo.png and logo.PNG both resolve to Logo.jpg / logo.jpg -> case-insensitive collision!
        assert!(targets[0].3 && targets[1].3, "must flag case-insensitive collision");
        assert!(!targets[2].3, "photo.jpg is unique");
        assert!(targets[2].4, "photo.jpg already exists on disk");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn coordinator_cancel_flag_stops_subsequent_items() {
        let coord = BatchCoordinator::new();
        let flag = coord.begin().expect("begin");
        assert!(!flag.load(Ordering::SeqCst));
        assert!(coord.begin().is_err(), "concurrent batch must be rejected");
        coord.cancel();
        assert!(flag.load(Ordering::SeqCst));
        coord.finish();
        assert!(coord.begin().is_ok());
        coord.finish();
    }
}
