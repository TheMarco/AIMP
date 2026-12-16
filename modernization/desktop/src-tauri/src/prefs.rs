use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentDocument {
    pub path: String,
    pub name: String,
    pub last_opened_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewDocumentDefaults {
    pub width: u32,
    pub height: u32,
    pub unit: String,
    pub resolution: f64,
    pub precision: String,
    pub background: String,
}

impl Default for NewDocumentDefaults {
    fn default() -> Self {
        Self {
            width: 1920,
            height: 1080,
            unit: "px".to_string(),
            resolution: 300.0,
            precision: "u8-non-linear".to_string(),
            background: "white".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspacePrefs {
    pub theme: String,
    pub inspector_width: u32,
    pub properties_split_pct: u32,
    pub recent_enabled: bool,
    pub recent_files: Vec<RecentDocument>,
    pub last_new_doc: NewDocumentDefaults,
}

impl Default for WorkspacePrefs {
    fn default() -> Self {
        Self {
            theme: "dark".to_string(),
            inspector_width: 320,
            properties_split_pct: 48,
            recent_enabled: true,
            recent_files: Vec::new(),
            last_new_doc: NewDocumentDefaults::default(),
        }
    }
}

impl WorkspacePrefs {
    pub fn sanitized(mut self) -> Self {
        if !matches!(self.theme.as_str(), "dark" | "light" | "system") {
            self.theme = "dark".to_string();
        }
        self.inspector_width = self.inspector_width.clamp(260, 480);
        self.properties_split_pct = self.properties_split_pct.clamp(22, 72);
        self.recent_files.truncate(12);
        self.last_new_doc.width = self.last_new_doc.width.clamp(1, 32768);
        self.last_new_doc.height = self.last_new_doc.height.clamp(1, 32768);
        if !self.last_new_doc.resolution.is_finite() {
            self.last_new_doc.resolution = 300.0;
        }
        self.last_new_doc.resolution = self.last_new_doc.resolution.clamp(1.0, 2400.0);
        self
    }
}

pub fn prefs_file_path(config_dir: &Path) -> PathBuf {
    config_dir.join("workspace-prefs.json")
}

pub fn load_prefs(config_dir: &Path) -> WorkspacePrefs {
    let path = prefs_file_path(config_dir);
    let Ok(text) = fs::read_to_string(&path) else {
        return WorkspacePrefs::default();
    };
    serde_json::from_str::<WorkspacePrefs>(&text)
        .map(WorkspacePrefs::sanitized)
        .unwrap_or_default()
}

pub fn save_prefs(config_dir: &Path, prefs: WorkspacePrefs) -> Result<WorkspacePrefs, String> {
    let clean = prefs.sanitized();
    fs::create_dir_all(config_dir)
        .map_err(|e| format!("Cannot create config directory: {e}"))?;
    let target = prefs_file_path(config_dir);
    let tmp = config_dir.join("workspace-prefs.json.tmp");
    let json = serde_json::to_vec_pretty(&clean)
        .map_err(|e| format!("Cannot serialize workspace prefs: {e}"))?;
    fs::write(&tmp, json).map_err(|e| format!("Cannot write workspace prefs: {e}"))?;
    fs::rename(&tmp, &target).map_err(|e| format!("Cannot commit workspace prefs: {e}"))?;
    Ok(clean)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamps_and_roundtrips_workspace_prefs() {
        let dir = std::env::temp_dir().join("gimp-next-prefs-test");
        let _ = fs::remove_dir_all(&dir);
        let mut p = WorkspacePrefs::default();
        p.theme = "bogus".into();
        p.inspector_width = 999;
        p.properties_split_pct = 5;
        let saved = save_prefs(&dir, p).expect("save prefs");
        assert_eq!(saved.theme, "dark");
        assert_eq!(saved.inspector_width, 480);
        assert_eq!(saved.properties_split_pct, 22);

        let loaded = load_prefs(&dir);
        assert_eq!(loaded.inspector_width, 480);
        assert_eq!(loaded.properties_split_pct, 22);
        let _ = fs::remove_dir_all(&dir);
    }
}
