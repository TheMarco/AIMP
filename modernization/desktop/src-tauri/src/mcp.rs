use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const PNG_MAGIC: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
const JPEG_MAGIC: &[u8; 3] = b"\xff\xd8\xff";
const MAX_DOWNLOAD_BYTES: usize = 64 * 1024 * 1024;

fn default_mcp_schema() -> u32 {
    1
}

fn default_timeout() -> u64 {
    120
}

fn default_enabled() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct McpToolSpec {
    pub name: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_input_schema")]
    pub input_schema: Value,
}

fn default_input_schema() -> Value {
    json!({ "type": "object", "properties": {} })
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct McpOAuthState {
    #[serde(default)]
    pub access_token: Option<String>,
    #[serde(default)]
    pub refresh_token: Option<String>,
    #[serde(default)]
    pub expires_at_ms: Option<u64>,
    #[serde(default)]
    pub token_endpoint: Option<String>,
    #[serde(default)]
    pub client_id: Option<String>,
    #[serde(default)]
    pub client_secret: Option<String>,
    #[serde(default)]
    pub scope: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerConfig {
    pub id: String,
    pub name: String,
    #[serde(default = "default_provider_hint")]
    pub provider_hint: String,
    #[serde(default = "default_transport")]
    pub transport: String, // "http" | "stdio"
    #[serde(default = "default_enabled")]
    pub enabled: bool,
    #[serde(default)]
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    #[serde(default)]
    pub oauth: Option<McpOAuthState>,
    #[serde(default = "default_timeout")]
    pub timeout_seconds: u64,
    #[serde(default)]
    pub cached_tools: Vec<McpToolSpec>,
    #[serde(default)]
    pub last_connected_ms: Option<u64>,
    #[serde(default)]
    pub last_server_info: Option<String>,
    #[serde(default)]
    pub last_error: Option<String>,
}

fn default_provider_hint() -> String {
    "custom".to_string()
}

fn default_transport() -> String {
    "http".to_string()
}

impl McpServerConfig {
    pub fn sanitized(mut self) -> Self {
        self.id = self
            .id
            .trim()
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                    c.to_ascii_lowercase()
                } else {
                    '-'
                }
            })
            .collect();
        if self.id.is_empty() {
            self.id = format!("mcp-{}", now_ms());
        }
        self.name = self.name.trim().to_string();
        if self.name.is_empty() {
            self.name = self.id.clone();
        }
        self.transport = if self.transport.eq_ignore_ascii_case("stdio") {
            "stdio".to_string()
        } else {
            "http".to_string()
        };
        self.command = self.command.trim().to_string();
        self.url = self.url.trim().to_string();
        self.timeout_seconds = self.timeout_seconds.clamp(10, 600);
        self
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct McpStoreFile {
    #[serde(default = "default_mcp_schema")]
    schema_version: u32,
    #[serde(default)]
    servers: Vec<McpServerConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpConnectResult {
    pub ok: bool,
    pub server: McpServerConfig,
    pub server_info: String,
    pub tools: Vec<McpToolSpec>,
    pub error: Option<String>,
    #[serde(default)]
    pub auth_required: bool,
    #[serde(default)]
    pub oauth_supported: bool,
    #[serde(default)]
    pub auth_hint: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpOutputAsset {
    pub index: usize,
    pub path: String,
    pub mime_type: String,
    pub bytes: usize,
    pub source_label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpCapturedRegion {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub mask_path: Option<String>,
    pub source_revision: Option<u64>,
    pub source_layer_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpRunJob {
    pub job_id: String,
    pub state: String, // "running" | "completed" | "failed" | "canceled"
    #[serde(default)]
    pub stage: String,
    #[serde(default)]
    pub stage_step: u8,
    #[serde(default)]
    pub stage_total: u8,
    pub server_id: String,
    pub server_name: String,
    pub tool_name: String,
    pub created_at_ms: u64,
    pub finished_at_ms: Option<u64>,
    pub duration_ms: Option<u64>,
    pub document_id: Option<String>,
    pub incarnation: Option<u64>,
    pub captured_region: Option<McpCapturedRegion>,
    pub assets: Vec<McpOutputAsset>,
    pub text_output: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct McpDeferredUpload {
    pub param_name: String,
    pub file_path: PathBuf,
    pub format: String, // "scenario-asset" | "scenario-asset-array" | "scenario-alpha-mask"
    pub stage_dir: PathBuf,
}

pub struct McpManager {
    jobs: Arc<Mutex<Vec<McpRunJob>>>,
}

impl McpManager {
    pub fn new() -> Self {
        Self {
            jobs: Arc::new(Mutex::new(Vec::new())),
        }
    }

    pub fn jobs_root(config_dir: &Path) -> PathBuf {
        config_dir.join("mcp-jobs")
    }

    pub fn list_jobs(&self) -> Vec<McpRunJob> {
        self.jobs
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    pub fn cancel_job(&self, job_id: &str) -> Result<Option<McpRunJob>, String> {
        if let Ok(mut guard) = self.jobs.lock() {
            if let Some(job) = guard.iter_mut().find(|j| j.job_id == job_id) {
                if job.state == "running" {
                    job.state = "canceled".to_string();
                    job.stage = "Canceled".to_string();
                    job.finished_at_ms = Some(now_ms());
                }
                return Ok(Some(job.clone()));
            }
        }
        Ok(None)
    }

    pub fn discard_job(&self, config_dir: &Path, job_id: &str) -> Result<(), String> {
        if let Ok(mut guard) = self.jobs.lock() {
            guard.retain(|j| j.job_id != job_id);
        }
        let clean: String = job_id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect();
        if !clean.is_empty() {
            let dir = Self::jobs_root(config_dir).join(&clean);
            if dir.exists() {
                let _ = fs::remove_dir_all(dir);
            }
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn start_tool_call(
        &self,
        config_dir: &Path,
        server: McpServerConfig,
        tool_name: String,
        arguments: Value,
        deferred_uploads: Vec<McpDeferredUpload>,
        document_id: Option<String>,
        incarnation: Option<u64>,
        captured_region: Option<McpCapturedRegion>,
    ) -> Result<McpRunJob, String> {
        let now = now_ms();
        let job_id = format!("mcp-{now}-{}", std::process::id());
        let job_dir = Self::jobs_root(config_dir).join(&job_id);
        fs::create_dir_all(&job_dir)
            .map_err(|e| format!("Cannot create MCP job directory: {e}"))?;

        let has_uploads = !deferred_uploads.is_empty();
        let stage_total: u8 = if has_uploads { 3 } else { 2 };
        let initial_stage = if has_uploads {
            format!("Uploading canvas to {}…", server.name)
        } else {
            format!("Generating with {}…", server.name)
        };

        let initial = McpRunJob {
            job_id: job_id.clone(),
            state: "running".to_string(),
            stage: initial_stage,
            stage_step: 1,
            stage_total,
            server_id: server.id.clone(),
            server_name: server.name.clone(),
            tool_name: tool_name.clone(),
            created_at_ms: now,
            finished_at_ms: None,
            duration_ms: None,
            document_id,
            incarnation,
            captured_region,
            assets: Vec::new(),
            text_output: String::new(),
            error: None,
        };

        if let Ok(mut guard) = self.jobs.lock() {
            guard.insert(0, initial.clone());
            if guard.len() > 24 {
                guard.truncate(24);
            }
        }

        let jobs_arc = Arc::clone(&self.jobs);
        let jid = job_id.clone();
        let cfg_dir_owned = config_dir.to_path_buf();
        thread::spawn(move || {
            let started = Instant::now();
            let set_stage = |step: u8, text: String| {
                if let Ok(mut guard) = jobs_arc.lock() {
                    if let Some(job) = guard.iter_mut().find(|j| j.job_id == jid) {
                        if job.state == "running" {
                            job.stage_step = step;
                            job.stage = text;
                        }
                    }
                }
            };
            let is_canceled = || -> bool {
                jobs_arc
                    .lock()
                    .ok()
                    .and_then(|g| g.iter().find(|j| j.job_id == jid).map(|j| j.state == "canceled"))
                    .unwrap_or(false)
            };

            let mut active_server = server;
            if active_server.transport != "stdio" {
                let _ = crate::mcp_auth::maybe_refresh_oauth_token(&cfg_dir_owned, &mut active_server, false);
            }

            let mut final_args = arguments;

            // Phase 1 (Background): Upload bound canvas/mask images without blocking UI!
            let mut upload_err: Option<String> = None;
            if !deferred_uploads.is_empty() {
                let team_id = final_args
                    .get("team_id")
                    .and_then(Value::as_str)
                    .map(|s| s.to_string());
                let project_id = final_args
                    .get("project_id")
                    .and_then(Value::as_str)
                    .map(|s| s.to_string());
                let total_u = deferred_uploads.len();

                for (idx, up) in deferred_uploads.iter().enumerate() {
                    if is_canceled() {
                        return;
                    }
                    let label = if up.format == "scenario-alpha-mask" {
                        format!("Uploading selection mask ({}/{total_u})…", idx + 1)
                    } else {
                        format!("Uploading canvas image ({}/{total_u})…", idx + 1)
                    };
                    set_stage(1, label);

                    let src_path = if up.format == "scenario-alpha-mask" {
                        let alpha_dst = up.stage_dir.join("selection_alpha_mask.png");
                        if let Err(e) = convert_white_mask_to_alpha_png(&up.file_path, &alpha_dst) {
                            upload_err = Some(e);
                            break;
                        }
                        alpha_dst
                    } else {
                        up.file_path.clone()
                    };

                    match upload_scenario_asset(
                        &cfg_dir_owned,
                        &active_server,
                        &src_path,
                        team_id.as_deref(),
                        project_id.as_deref(),
                    ) {
                        Ok(asset_id) => {
                            let val = if up.format == "scenario-asset-array" {
                                json!([asset_id])
                            } else {
                                Value::String(asset_id)
                            };
                            if let Some(args_obj) = final_args.as_object_mut() {
                                if let Some((parent_key, child_key)) = up.param_name.split_once('.') {
                                    let entry = args_obj
                                        .entry(parent_key.to_string())
                                        .or_insert_with(|| json!({}));
                                    if let Some(nested) = entry.as_object_mut() {
                                        nested.insert(child_key.to_string(), val);
                                    }
                                } else {
                                    args_obj.insert(up.param_name.clone(), val);
                                }
                            }
                        }
                        Err(e) => {
                            upload_err = Some(e);
                            break;
                        }
                    }
                }
            }

            if is_canceled() {
                return;
            }

            let outcome = if let Some(err) = upload_err {
                Err(err)
            } else {
                let gen_step = if has_uploads { 2 } else { 1 };
                let dl_step = stage_total;
                set_stage(gen_step, format!("Generating with {}…", active_server.name));
                invoke_mcp_tool_with_progress(
                    &active_server,
                    &tool_name,
                    final_args,
                    &job_dir,
                    |msg| set_stage(dl_step, msg),
                )
            };

            if is_canceled() {
                return;
            }

            let elapsed = started.elapsed().as_millis() as u64;
            let done_ms = now_ms();

            if let Ok(mut guard) = jobs_arc.lock() {
                if let Some(job) = guard.iter_mut().find(|j| j.job_id == jid) {
                    if job.state == "canceled" {
                        return;
                    }
                    job.finished_at_ms = Some(done_ms);
                    job.duration_ms = Some(elapsed);
                    match outcome {
                        Ok((assets, text_output)) => {
                            job.state = "completed".to_string();
                            job.stage_step = stage_total;
                            job.stage = "Done".to_string();
                            job.assets = assets;
                            job.text_output = text_output;
                            job.error = None;
                        }
                        Err(err) => {
                            job.state = "failed".to_string();
                            job.stage = "Failed".to_string();
                            job.error = Some(err);
                        }
                    }
                }
            }
        });

        Ok(initial)
    }
}

pub(crate) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[allow(dead_code)]
const KEYCHAIN_SERVICE: &str = "org.neuralchroma.mcp";
const KEYCHAIN_SENTINEL: &str = "__KEYCHAIN__";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct McpSecretBundle {
    #[serde(default)]
    headers: HashMap<String, String>,
    #[serde(default)]
    access_token: Option<String>,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default)]
    client_secret: Option<String>,
}

fn is_sensitive_header_key(key: &str) -> bool {
    let k = key.to_ascii_lowercase();
    k.contains("auth")
        || k.contains("key")
        || k.contains("token")
        || k.contains("secret")
        || k.contains("bearer")
        || k.contains("cookie")
}

#[cfg(test)]
fn test_keychain_store() -> &'static Mutex<HashMap<String, String>> {
    static STORE: std::sync::OnceLock<Mutex<HashMap<String, String>>> = std::sync::OnceLock::new();
    STORE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn keychain_account_name(config_dir: &Path, server_id: &str) -> String {
    // Scope account key cleanly to server_id (and dir hash in tests so parallel tests never collide)
    #[cfg(test)]
    {
        return format!("nc-mcp:{}:{}", config_dir.display(), server_id);
    }
    #[cfg(not(test))]
    {
        let _ = config_dir;
        format!("nc-mcp:{server_id}")
    }
}

fn keychain_write_secret(config_dir: &Path, server_id: &str, secret_json: &str) -> bool {
    let account = keychain_account_name(config_dir, server_id);
    #[cfg(test)]
    {
        if let Ok(mut g) = test_keychain_store().lock() {
            g.insert(account, secret_json.to_string());
            return true;
        }
        return false;
    }
    #[cfg(not(test))]
    {
        if std::env::var("NEURALCHROMA_NO_KEYCHAIN").ok().as_deref() == Some("1") {
            return false;
        }
        #[cfg(target_os = "macos")]
        {
            let status = Command::new("/usr/bin/security")
                .args([
                    "add-generic-password",
                    "-U",
                    "-a",
                    &account,
                    "-s",
                    KEYCHAIN_SERVICE,
                    "-w",
                    secret_json,
                ])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
            return status.map(|s| s.success()).unwrap_or(false);
        }
        #[cfg(target_os = "linux")]
        {
            if let Ok(mut child) = Command::new("secret-tool")
                .args([
                    "store",
                    "--label=NeuralChroma MCP Credential",
                    "service",
                    KEYCHAIN_SERVICE,
                    "account",
                    &account,
                ])
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
            {
                if let Some(mut stdin) = child.stdin.take() {
                    let _ = stdin.write_all(secret_json.as_bytes());
                }
                if let Ok(st) = child.wait() {
                    return st.success();
                }
            }
            return false;
        }
        #[cfg(target_os = "windows")]
        {
            let safe_id: String = server_id
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
                .collect();
            let dir = config_dir.join("keychain");
            let _ = fs::create_dir_all(&dir);
            let blob_path = dir.join(format!("{safe_id}.dpapi"));
            let b64 = base64_encode(secret_json.as_bytes());
            let script = format!(
                "Add-Type -AssemblyName System.Security; \
                 $raw=[Convert]::FromBase64String('{b64}'); \
                 $enc=[System.Security.Cryptography.ProtectedData]::Protect($raw,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser); \
                 [IO.File]::WriteAllBytes('{}',$enc)",
                blob_path.display().to_string().replace('\'', "''")
            );
            return Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-Command", &script])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
        }
        #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
        {
            let _ = (account, secret_json);
            false
        }
    }
}

fn keychain_read_secret(config_dir: &Path, server_id: &str) -> Option<String> {
    let account = keychain_account_name(config_dir, server_id);
    #[cfg(test)]
    {
        return test_keychain_store().lock().ok()?.get(&account).cloned();
    }
    #[cfg(not(test))]
    {
        if std::env::var("NEURALCHROMA_NO_KEYCHAIN").ok().as_deref() == Some("1") {
            return None;
        }
        #[cfg(target_os = "macos")]
        {
            let out = Command::new("/usr/bin/security")
                .args([
                    "find-generic-password",
                    "-a",
                    &account,
                    "-s",
                    KEYCHAIN_SERVICE,
                    "-w",
                ])
                .stderr(Stdio::null())
                .output()
                .ok()?;
            if !out.status.success() {
                return None;
            }
            let s = String::from_utf8(out.stdout).ok()?.trim().to_string();
            return (!s.is_empty()).then_some(s);
        }
        #[cfg(target_os = "linux")]
        {
            let out = Command::new("secret-tool")
                .args(["lookup", "service", KEYCHAIN_SERVICE, "account", &account])
                .stderr(Stdio::null())
                .output()
                .ok()?;
            if !out.status.success() {
                return None;
            }
            let s = String::from_utf8(out.stdout).ok()?.trim().to_string();
            return (!s.is_empty()).then_some(s);
        }
        #[cfg(target_os = "windows")]
        {
            let safe_id: String = server_id
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
                .collect();
            let blob_path = config_dir.join("keychain").join(format!("{safe_id}.dpapi"));
            if !blob_path.is_file() {
                return None;
            }
            let script = format!(
                "Add-Type -AssemblyName System.Security; \
                 $enc=[IO.File]::ReadAllBytes('{}'); \
                 $raw=[System.Security.Cryptography.ProtectedData]::Unprotect($enc,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser); \
                 [Text.Encoding]::UTF8.GetString($raw)",
                blob_path.display().to_string().replace('\'', "''")
            );
            let out = Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-Command", &script])
                .stderr(Stdio::null())
                .output()
                .ok()?;
            if !out.status.success() {
                return None;
            }
            let s = String::from_utf8(out.stdout).ok()?.trim().to_string();
            return (!s.is_empty()).then_some(s);
        }
        #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
        {
            let _ = account;
            None
        }
    }
}

fn keychain_delete_secret(config_dir: &Path, server_id: &str) {
    let account = keychain_account_name(config_dir, server_id);
    #[cfg(test)]
    {
        if let Ok(mut g) = test_keychain_store().lock() {
            g.remove(&account);
        }
    }
    #[cfg(not(test))]
    {
        #[cfg(target_os = "macos")]
        {
            let _ = Command::new("/usr/bin/security")
                .args([
                    "delete-generic-password",
                    "-a",
                    &account,
                    "-s",
                    KEYCHAIN_SERVICE,
                ])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
        #[cfg(target_os = "linux")]
        {
            let _ = Command::new("secret-tool")
                .args(["clear", "service", KEYCHAIN_SERVICE, "account", &account])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
        #[cfg(target_os = "windows")]
        {
            let safe_id: String = server_id
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
                .collect();
            let _ = fs::remove_file(config_dir.join("keychain").join(format!("{safe_id}.dpapi")));
        }
    }
}

fn strip_secrets_into_keychain(config_dir: &Path, srv: &McpServerConfig) -> McpServerConfig {
    let mut redacted = srv.clone();
    let mut bundle = McpSecretBundle::default();
    let mut has_any = false;

    for (k, v) in &srv.headers {
        if is_sensitive_header_key(k) && !v.trim().is_empty() && v != KEYCHAIN_SENTINEL {
            bundle.headers.insert(k.clone(), v.clone());
            has_any = true;
        }
    }
    if let Some(ref oa) = srv.oauth {
        if let Some(ref t) = oa.access_token {
            if !t.is_empty() && t != KEYCHAIN_SENTINEL {
                bundle.access_token = Some(t.clone());
                has_any = true;
            }
        }
        if let Some(ref t) = oa.refresh_token {
            if !t.is_empty() && t != KEYCHAIN_SENTINEL {
                bundle.refresh_token = Some(t.clone());
                has_any = true;
            }
        }
        if let Some(ref t) = oa.client_secret {
            if !t.is_empty() && t != KEYCHAIN_SENTINEL {
                bundle.client_secret = Some(t.clone());
                has_any = true;
            }
        }
    }

    if !has_any {
        return redacted;
    }

    if let Ok(json_str) = serde_json::to_string(&bundle) {
        if keychain_write_secret(config_dir, &srv.id, &json_str) {
            for k in bundle.headers.keys() {
                redacted.headers.insert(k.clone(), KEYCHAIN_SENTINEL.to_string());
            }
            if let Some(ref mut oa) = redacted.oauth {
                if bundle.access_token.is_some() {
                    oa.access_token = Some(KEYCHAIN_SENTINEL.to_string());
                }
                if bundle.refresh_token.is_some() {
                    oa.refresh_token = Some(KEYCHAIN_SENTINEL.to_string());
                }
                if bundle.client_secret.is_some() {
                    oa.client_secret = Some(KEYCHAIN_SENTINEL.to_string());
                }
            }
        }
    }
    redacted
}

fn hydrate_secrets_from_keychain(config_dir: &Path, mut srv: McpServerConfig) -> (McpServerConfig, bool) {
    let mut had_plaintext = false;
    for (k, v) in &srv.headers {
        if is_sensitive_header_key(k) && !v.trim().is_empty() && v != KEYCHAIN_SENTINEL {
            had_plaintext = true;
        }
    }
    if let Some(ref oa) = srv.oauth {
        for field in [&oa.access_token, &oa.refresh_token, &oa.client_secret] {
            if let Some(v) = field {
                if !v.is_empty() && v != KEYCHAIN_SENTINEL {
                    had_plaintext = true;
                }
            }
        }
    }

    if let Some(raw) = keychain_read_secret(config_dir, &srv.id) {
        if let Ok(bundle) = serde_json::from_str::<McpSecretBundle>(&raw) {
            for (k, v) in bundle.headers {
                if srv.headers.get(&k).map(String::as_str) == Some(KEYCHAIN_SENTINEL)
                    || !srv.headers.contains_key(&k)
                {
                    srv.headers.insert(k, v);
                }
            }
            if let Some(ref mut oa) = srv.oauth {
                if oa.access_token.as_deref() == Some(KEYCHAIN_SENTINEL) {
                    oa.access_token = bundle.access_token;
                }
                if oa.refresh_token.as_deref() == Some(KEYCHAIN_SENTINEL) {
                    oa.refresh_token = bundle.refresh_token;
                }
                if oa.client_secret.as_deref() == Some(KEYCHAIN_SENTINEL) {
                    oa.client_secret = bundle.client_secret;
                }
            }
        }
    }
    // Never leave raw sentinel strings active if keychain entry was manually deleted by user
    srv.headers.retain(|_, v| v != KEYCHAIN_SENTINEL);
    if let Some(ref mut oa) = srv.oauth {
        if oa.access_token.as_deref() == Some(KEYCHAIN_SENTINEL) {
            oa.access_token = None;
        }
        if oa.refresh_token.as_deref() == Some(KEYCHAIN_SENTINEL) {
            oa.refresh_token = None;
        }
        if oa.client_secret.as_deref() == Some(KEYCHAIN_SENTINEL) {
            oa.client_secret = None;
        }
    }
    (srv, had_plaintext)
}

fn store_path(config_dir: &Path) -> PathBuf {
    config_dir.join("mcp_servers.json")
}

pub fn load_mcp_servers(config_dir: &Path) -> Vec<McpServerConfig> {
    let path = store_path(config_dir);
    let Ok(text) = fs::read_to_string(&path) else {
        return Vec::new();
    };
    let Ok(file) = serde_json::from_str::<McpStoreFile>(&text) else {
        return Vec::new();
    };
    let mut needs_migration = false;
    let servers: Vec<McpServerConfig> = file
        .servers
        .into_iter()
        .map(|s| {
            let (hydrated, had_plaintext) = hydrate_secrets_from_keychain(config_dir, s.sanitized());
            if had_plaintext {
                needs_migration = true;
            }
            hydrated
        })
        .collect();
    if needs_migration {
        // Automatically migrate legacy plaintext secrets into OS Keychain & scrub mcp_servers.json
        let _ = save_mcp_servers(config_dir, &servers);
    }
    servers
}

pub fn save_mcp_servers(
    config_dir: &Path,
    servers: &[McpServerConfig],
) -> Result<Vec<McpServerConfig>, String> {
    fs::create_dir_all(config_dir).map_err(|e| format!("Cannot create config dir: {e}"))?;
    let clean: Vec<McpServerConfig> = servers.iter().cloned().map(|s| s.sanitized()).collect();
    let redacted_for_disk: Vec<McpServerConfig> = clean
        .iter()
        .map(|s| strip_secrets_into_keychain(config_dir, s))
        .collect();
    let payload = McpStoreFile {
        schema_version: 1,
        servers: redacted_for_disk,
    };
    let text = serde_json::to_string_pretty(&payload)
        .map_err(|e| format!("Cannot serialize MCP config: {e}"))?;
    let dest = store_path(config_dir);
    let tmp = config_dir.join(format!("mcp_servers.{}.tmp", now_ms()));
    fs::write(&tmp, text).map_err(|e| format!("Cannot write MCP config: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, &dest).map_err(|e| format!("Cannot commit MCP config: {e}"))?;
    Ok(clean)
}

pub fn upsert_mcp_server(
    config_dir: &Path,
    server: McpServerConfig,
) -> Result<Vec<McpServerConfig>, String> {
    let incoming = server.sanitized();
    let mut list = load_mcp_servers(config_dir);
    if let Some(slot) = list.iter_mut().find(|s| s.id == incoming.id) {
        *slot = incoming;
    } else {
        list.push(incoming);
    }
    save_mcp_servers(config_dir, &list)
}

pub fn delete_mcp_server(config_dir: &Path, server_id: &str) -> Result<Vec<McpServerConfig>, String> {
    keychain_delete_secret(config_dir, server_id);
    let mut list = load_mcp_servers(config_dir);
    list.retain(|s| s.id != server_id);
    save_mcp_servers(config_dir, &list)
}

/// Auto-caps giant 4K/8K canvas uploads before base64 / data-URI encoding so remote cloud
/// MCP endpoints (fal.ai, Replicate, Magnific, Hedra, etc.) never reject oversized JSON bodies.
/// - Preserves full lossless PNG for masks (`is_mask = true`) and small images (`<= 2048px` & `<= 2.5 MB`).
/// - Downscales images > 2048px on the long edge (Lanczos3) and uses JPEG q90 when opaque or
///   optimized PNG when transparency is present.
pub fn encode_bound_image_for_mcp(
    path: &Path,
    is_mask: bool,
    as_data_uri: bool,
) -> Result<String, String> {
    const MAX_EDGE: u32 = 2048;
    const MAX_RAW_BYTES: usize = 2_500_000;

    let raw_bytes = fs::read(path).map_err(|e| format!("Failed to read bound image: {e}"))?;
    let mut mime = "image/png";
    let mut out_bytes = raw_bytes.clone();

    if let Ok(img) = image::load_from_memory(&raw_bytes) {
        let (w, h) = (img.width(), img.height());
        let needs_resize = w > MAX_EDGE || h > MAX_EDGE;
        let needs_compress = !is_mask && raw_bytes.len() > MAX_RAW_BYTES;
        if needs_resize || needs_compress {
            let resized = if needs_resize {
                let filter = if is_mask {
                    image::imageops::FilterType::Triangle
                } else {
                    image::imageops::FilterType::Lanczos3
                };
                img.resize(MAX_EDGE, MAX_EDGE, filter)
            } else {
                img
            };
            let rgba = resized.to_rgba8();
            let has_alpha = is_mask || rgba.pixels().any(|p| p.0[3] < 252);
            let mut buf = Vec::new();
            if has_alpha {
                let mut cursor = std::io::Cursor::new(&mut buf);
                if resized.write_to(&mut cursor, image::ImageFormat::Png).is_ok() && !buf.is_empty() {
                    mime = "image/png";
                    out_bytes = buf;
                }
            } else {
                let rgb = resized.to_rgb8();
                let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, 90);
                if enc.encode_image(&rgb).is_ok() && !buf.is_empty() {
                    mime = "image/jpeg";
                    out_bytes = buf;
                }
            }
        }
    }

    let b64 = base64_encode(&out_bytes);
    if as_data_uri {
        Ok(format!("data:{mime};base64,{b64}"))
    } else {
        Ok(b64)
    }
}

/// Parses standard Claude Desktop / Cursor / vendor `mcpServers` JSON snippets OR single server objects.
pub fn parse_mcp_servers_json(raw_json: &str) -> Result<Vec<McpServerConfig>, String> {
    let val: Value =
        serde_json::from_str(raw_json.trim()).map_err(|e| format!("Invalid JSON: {e}"))?;
    let obj = val
        .as_object()
        .ok_or_else(|| "Expected a JSON object containing mcpServers or a server definition".to_string())?;

    let mut out = Vec::new();
    if let Some(map) = obj
        .get("mcpServers")
        .or_else(|| obj.get("servers"))
        .and_then(Value::as_object)
    {
        for (key, entry) in map {
            if let Ok(parsed) = parse_single_mcp_entry(key, entry) {
                out.push(parsed);
            }
        }
    } else if obj.contains_key("command") || obj.contains_key("url") || obj.contains_key("serverUrl") {
        let name = obj
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("Custom MCP");
        out.push(parse_single_mcp_entry(name, &val)?);
    } else {
        // Bare map of { "hedra": { ... }, "magnific": { ... } }
        for (key, entry) in obj {
            if entry.is_object() {
                out.push(parse_single_mcp_entry(key, entry)?);
            }
        }
    }

    if out.is_empty() {
        return Err("No valid MCP server entries found in JSON".to_string());
    }
    Ok(out)
}

fn parse_single_mcp_entry(key: &str, entry: &Value) -> Result<McpServerConfig, String> {
    let obj = entry
        .as_object()
        .ok_or_else(|| format!("Entry '{key}' must be a JSON object"))?;

    let mut url = obj
        .get("url")
        .or_else(|| obj.get("serverUrl"))
        .or_else(|| obj.get("endpoint"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let mut command = obj
        .get("command")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();

    if url.is_empty() && command.is_empty() {
        return Err(format!(
            "Server '{key}' must specify either 'url' (HTTP MCP) or 'command' (stdio MCP)"
        ));
    }

    let mut args: Vec<String> = obj
        .get("args")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(|s| s.to_string())
                .collect()
        })
        .unwrap_or_default();
    let env = extract_string_map(obj.get("env"));
    let headers = extract_string_map(obj.get("headers"));

    // Unwrap simple `npx -y mcp-remote https://...` bridges into native HTTP MCP with OAuth 2.1!
    if url.is_empty() && (command == "npx" || command.ends_with("/npx")) {
        let has_mcp_remote = args.iter().any(|a| a == "mcp-remote" || a.starts_with("mcp-remote@"));
        let remote_url = args
            .iter()
            .find(|a| a.starts_with("https://") || a.starts_with("http://"))
            .cloned();
        let has_extra_flags = args.iter().any(|a| a.starts_with("--header") || a.starts_with("--static"));
        if has_mcp_remote && !has_extra_flags {
            if let Some(u) = remote_url {
                url = u;
                command.clear();
                args.clear();
            }
        }
    }

    let transport = if !command.is_empty() { "stdio" } else { "http" }.to_string();

    let lower = format!("{key} {url} {command}").to_ascii_lowercase();
    let provider_hint = detect_provider_hint(&lower);

    let display_name = obj
        .get("name")
        .and_then(Value::as_str)
        .map(|s| s.to_string())
        .unwrap_or_else(|| title_case(key));

    Ok(McpServerConfig {
        id: key.to_string(),
        name: display_name,
        provider_hint,
        transport,
        enabled: true,
        command,
        args,
        env,
        url,
        headers,
        oauth: None,
        timeout_seconds: obj
            .get("timeoutSeconds")
            .and_then(Value::as_u64)
            .unwrap_or(120),
        cached_tools: Vec::new(),
        last_connected_ms: None,
        last_server_info: None,
        last_error: None,
    }
    .sanitized())
}

pub(crate) fn detect_provider_hint(lower: &str) -> String {
    if lower.contains("magnific") || lower.contains("freepik") {
        "magnific"
    } else if lower.contains("hedra") {
        "hedra"
    } else if lower.contains("higgsfield") {
        "higgsfield"
    } else if lower.contains("scenario") {
        "scenario"
    } else if lower.contains("fal.") || lower.contains("fal-") || lower == "fal" || lower.contains("fal.ai") {
        "fal"
    } else if lower.contains("replicate") {
        "replicate"
    } else if lower.contains("comfy") {
        "comfyui"
    } else {
        "custom"
    }
    .to_string()
}

fn extract_string_map(val: Option<&Value>) -> HashMap<String, String> {
    let mut map = HashMap::new();
    if let Some(obj) = val.and_then(Value::as_object) {
        for (k, v) in obj {
            if let Some(s) = v.as_str() {
                map.insert(k.clone(), s.to_string());
            } else if !v.is_null() {
                map.insert(k.clone(), v.to_string());
            }
        }
    }
    map
}

pub(crate) fn title_case(s: &str) -> String {
    s.split(|c: char| c == '-' || c == '_' || c.is_whitespace())
        .filter(|w| !w.is_empty())
        .map(|w| {
            let mut chars = w.chars();
            match chars.next() {
                Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Connects to an MCP server, performs initialize + tools/list, and returns updated config.
/// Automatically refreshes expired OAuth tokens and detects whether 1-click Browser OAuth or API key auth is needed.
pub fn connect_and_list_tools(
    config_dir: &Path,
    server: McpServerConfig,
) -> McpConnectResult {
    let mut updated = server.sanitized();

    if updated.transport != "stdio" {
        let _ = crate::mcp_auth::maybe_refresh_oauth_token(config_dir, &mut updated, false);
    }

    let first_attempt = if updated.transport == "stdio" {
        run_stdio_exchange(&updated, "tools/list", json!({}))
            .map_err(|msg| HttpExchangeError::Other(msg))
    } else {
        run_http_exchange_detailed(&updated, "tools/list", json!({}))
    };

    // If 401 and we hold a refresh token, attempt one forced refresh and retry seamlessly
    let final_attempt = match first_attempt {
        Err(HttpExchangeError::Unauthorized { .. })
            if updated.transport != "stdio"
                && crate::mcp_auth::maybe_refresh_oauth_token(config_dir, &mut updated, true) =>
        {
            run_http_exchange_detailed(&updated, "tools/list", json!({}))
        }
        other => other,
    };

    match final_attempt {
        Ok((server_info, payload)) => {
            let tools = parse_tools_list(&payload);
            updated.cached_tools = tools.clone();
            updated.last_connected_ms = Some(now_ms());
            updated.last_server_info = Some(server_info.clone());
            updated.last_error = None;
            let _ = upsert_mcp_server(config_dir, updated.clone());
            McpConnectResult {
                ok: true,
                server: updated,
                server_info,
                tools,
                error: None,
                auth_required: false,
                oauth_supported: false,
                auth_hint: None,
            }
        }
        Err(HttpExchangeError::Unauthorized {
            status,
            www_authenticate,
            preview,
        }) => {
            let meta = crate::mcp_auth::discover_oauth_metadata(
                &updated.url,
                www_authenticate.as_deref(),
            );
            let oauth_supported = meta.is_ok();
            let friendly = if oauth_supported {
                format!("Sign in with {} in your browser to connect.", updated.name)
            } else if !preview.is_empty() {
                format!("Authentication required (HTTP {status}): {preview}")
            } else {
                format!("Authentication required (HTTP {status}). Enter an API key or sign in.")
            };
            updated.last_error = Some(friendly.clone());
            let _ = upsert_mcp_server(config_dir, updated.clone());
            McpConnectResult {
                ok: false,
                server: updated,
                server_info: String::new(),
                tools: Vec::new(),
                error: Some(friendly),
                auth_required: true,
                oauth_supported,
                auth_hint: www_authenticate,
            }
        }
        Err(HttpExchangeError::Other(err)) => {
            updated.last_error = Some(err.clone());
            let _ = upsert_mcp_server(config_dir, updated.clone());
            McpConnectResult {
                ok: false,
                server: updated,
                server_info: String::new(),
                tools: Vec::new(),
                error: Some(err),
                auth_required: false,
                oauth_supported: false,
                auth_hint: None,
            }
        }
    }
}

fn parse_tools_list(result: &Value) -> Vec<McpToolSpec> {
    let Some(arr) = result.get("tools").and_then(Value::as_array) else {
        return Vec::new();
    };
    arr.iter()
        .filter_map(|item| {
            let name = item.get("name")?.as_str()?.to_string();
            let title = item
                .get("title")
                .and_then(Value::as_str)
                .map(|s| s.to_string());
            let description = item
                .get("description")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let input_schema = item
                .get("inputSchema")
                .or_else(|| item.get("input_schema"))
                .cloned()
                .unwrap_or_else(default_input_schema);
            Some(McpToolSpec {
                name,
                title,
                description,
                input_schema,
            })
        })
        .collect()
}

/// Synchronously invokes a fast read/metadata MCP tool (e.g. teams_list, models_list, model_schema_get)
/// without polluting the image Results gallery.
pub fn query_mcp_tool(
    config_dir: &Path,
    mut server: McpServerConfig,
    tool_name: &str,
    arguments: Value,
) -> Result<Value, String> {
    if server.transport != "stdio" {
        let _ = crate::mcp_auth::maybe_refresh_oauth_token(config_dir, &mut server, false);
    }
    let params = json!({
        "name": tool_name,
        "arguments": arguments
    });
    let res = if server.transport == "stdio" {
        run_stdio_exchange(&server, "tools/call", params)
            .map_err(HttpExchangeError::Other)
    } else {
        let first = run_http_exchange_detailed(&server, "tools/call", params.clone());
        match first {
            Err(HttpExchangeError::Unauthorized { .. })
                if crate::mcp_auth::maybe_refresh_oauth_token(config_dir, &mut server, true) =>
            {
                run_http_exchange_detailed(&server, "tools/call", params)
            }
            other => other,
        }
    };
    let (_, result) = res.map_err(|e| e.into_message())?;
    if result.get("isError").and_then(Value::as_bool) == Some(true) {
        let msg = extract_plain_text(&result);
        return Err(if msg.is_empty() {
            format!("Tool '{tool_name}' reported an error")
        } else {
            msg
        });
    }
    if let Some(sc) = result.get("structuredContent") {
        if !sc.is_null() {
            return Ok(sc.clone());
        }
    }
    let txt = extract_plain_text(&result);
    if let Ok(parsed) = serde_json::from_str::<Value>(txt.trim()) {
        return Ok(parsed);
    }
    Ok(json!({ "text": txt, "raw": result }))
}

/// Uploads a local PNG image to Scenario via `upload_asset` (presigned multipart or inline base64)
/// and returns its `asset_xxx` ID for use in `model_run` / `workflow_run`.
pub fn upload_scenario_asset(
    config_dir: &Path,
    server: &McpServerConfig,
    file_path: &Path,
    team_id: Option<&str>,
    project_id: Option<&str>,
) -> Result<String, String> {
    let bytes = fs::read(file_path).map_err(|e| format!("Cannot read image to upload: {e}"))?;
    let file_name = file_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("canvas.png")
        .to_string();

    let mut args = serde_json::Map::new();
    args.insert("file_name".to_string(), json!(file_name));
    args.insert("content_type".to_string(), json!("image/png"));
    args.insert("kind".to_string(), json!("image"));
    args.insert("response_format".to_string(), json!("json"));
    if let Some(tid) = team_id.filter(|s| !s.trim().is_empty()) {
        args.insert("team_id".to_string(), json!(tid));
    }
    if let Some(pid) = project_id.filter(|s| !s.trim().is_empty()) {
        args.insert("project_id".to_string(), json!(pid));
    }

    // Prefer multipart presigned upload for files >= 80 KB (inline base64 for tiny images)
    if bytes.len() < 80 * 1024 {
        args.insert("data".to_string(), json!(base64_encode(&bytes)));
    } else {
        args.insert("file_size".to_string(), json!(bytes.len()));
    }

    let resp = query_mcp_tool(config_dir, server.clone(), "upload_asset", Value::Object(args))?;
    if let Some(aid) = find_asset_id_in_json(&resp) {
        return Ok(aid);
    }

    // Complete multipart presigned PUT upload
    let upload_id = resp
        .get("upload_id")
        .or_else(|| resp.get("uploadId"))
        .or_else(|| resp.pointer("/upload/id"))
        .and_then(Value::as_str)
        .ok_or_else(|| {
            format!(
                "upload_asset returned neither asset_id nor upload_id: {}",
                resp.to_string().chars().take(260).collect::<String>()
            )
        })?
        .to_string();

    let parts = resp
        .get("parts")
        .or_else(|| resp.get("urls"))
        .or_else(|| resp.get("presigned_urls"))
        .or_else(|| resp.get("presignedUrls"))
        .or_else(|| resp.pointer("/upload/parts"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();

    let part_size = resp
        .get("part_size")
        .or_else(|| resp.get("partSize"))
        .and_then(Value::as_u64)
        .map(|n| n as usize)
        .unwrap_or_else(|| {
            if parts.len() <= 1 {
                bytes.len().max(1)
            } else {
                bytes.len().div_ceil(parts.len())
            }
        });

    for (idx, part_entry) in parts.iter().enumerate() {
        let put_url = part_entry
            .as_str()
            .or_else(|| part_entry.get("upload_url").and_then(Value::as_str))
            .or_else(|| part_entry.get("uploadUrl").and_then(Value::as_str))
            .or_else(|| part_entry.get("url").and_then(Value::as_str))
            .or_else(|| part_entry.get("presignedUrl").and_then(Value::as_str))
            .or_else(|| part_entry.get("presigned_url").and_then(Value::as_str))
            .or_else(|| part_entry.get("signed_url").and_then(Value::as_str))
            .or_else(|| part_entry.get("signedUrl").and_then(Value::as_str))
            .or_else(|| {
                part_entry.as_object().and_then(|map| {
                    map.values()
                        .filter_map(Value::as_str)
                        .find(|s| s.starts_with("https://") || s.starts_with("http://"))
                })
            })
            .ok_or_else(|| format!("Missing presigned URL for upload part {}", idx + 1))?;
        let part_num = part_entry
            .get("partNumber")
            .or_else(|| part_entry.get("part_number"))
            .and_then(Value::as_u64)
            .unwrap_or((idx + 1) as u64);

        let start = idx * part_size;
        let end = ((idx + 1) * part_size).min(bytes.len());
        if start >= bytes.len() {
            break;
        }
        let chunk_file = std::env::temp_dir().join(format!(
            "neuralchroma-s3-part-{}-{}-{idx}.bin",
            now_ms(),
            std::process::id()
        ));
        fs::write(&chunk_file, &bytes[start..end])
            .map_err(|e| format!("Failed staging upload chunk: {e}"))?;

        let out = Command::new(curl_bin())
            .arg("--silent")
            .arg("--show-error")
            .arg("--fail")
            .arg("--request")
            .arg("PUT")
            .arg("--upload-file")
            .arg(&chunk_file)
            .arg("--max-time")
            .arg("120")
            .arg(put_url)
            .output()
            .map_err(|e| format!("S3 upload failed: {e}"))?;
        let _ = fs::remove_file(&chunk_file);

        if !out.status.success() {
            return Err(format!(
                "Uploading canvas part {part_num} failed: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ));
        }
    }

    let mut comp_args = serde_json::Map::new();
    comp_args.insert("upload_id".to_string(), json!(upload_id));
    comp_args.insert("response_format".to_string(), json!("json"));
    if let Some(tid) = team_id.filter(|s| !s.trim().is_empty()) {
        comp_args.insert("team_id".to_string(), json!(tid));
    }
    if let Some(pid) = project_id.filter(|s| !s.trim().is_empty()) {
        comp_args.insert("project_id".to_string(), json!(pid));
    }

    let done = query_mcp_tool(
        config_dir,
        server.clone(),
        "upload_asset_complete",
        Value::Object(comp_args),
    )?;
    find_asset_id_in_json(&done).ok_or_else(|| {
        format!(
            "upload_asset_complete returned no asset_id: {}",
            done.to_string().chars().take(260).collect::<String>()
        )
    })
}

fn curl_bin() -> &'static str {
    if cfg!(windows) {
        "curl.exe"
    } else if Path::new("/usr/bin/curl").is_file() {
        "/usr/bin/curl"
    } else {
        "curl"
    }
}

/// Converts a white-on-black selection mask PNG (white = edit, black = preserve)
/// into an RGBA transparency mask PNG (alpha = 0 where white / edited, alpha = 255 where black / preserved)
/// required by OpenAI GPT Image 2 and similar alpha-mask inpainting models.
pub fn convert_white_mask_to_alpha_png(src_mask: &Path, dst_alpha_mask: &Path) -> Result<(), String> {
    let img = image::open(src_mask)
        .map_err(|e| format!("Failed decoding selection mask PNG: {e}"))?
        .to_rgba8();
    let (w, h) = img.dimensions();
    let mut out_rgba = vec![0u8; (w as usize) * (h as usize) * 4];
    for (idx, px) in img.pixels().enumerate() {
        let lum = ((px[0] as u16 + px[1] as u16 + px[2] as u16) / 3) as u8;
        let alpha = 255u8.saturating_sub(lum);
        let o = idx * 4;
        out_rgba[o] = 0;
        out_rgba[o + 1] = 0;
        out_rgba[o + 2] = 0;
        out_rgba[o + 3] = alpha;
    }
    crate::formats::write_rgba_png(dst_alpha_mask, w, h, &out_rgba)
}

fn find_asset_id_in_json(val: &Value) -> Option<String> {
    let mut ids = Vec::new();
    collect_asset_ids_from_json(val, &mut ids);
    ids.into_iter().next()
}

fn collect_asset_ids_from_json(val: &Value, out: &mut Vec<String>) {
    match val {
        Value::String(s) => {
            if s.starts_with("asset_") && s.len() > 8 && !s.contains(char::is_whitespace) {
                if !out.iter().any(|x| x == s) {
                    out.push(s.clone());
                }
            }
        }
        Value::Array(arr) => {
            for item in arr {
                collect_asset_ids_from_json(item, out);
            }
        }
        Value::Object(map) => {
            // Prioritize explicit asset id fields first
            for key in ["asset_id", "assetId", "id"] {
                if let Some(Value::String(s)) = map.get(key) {
                    if s.starts_with("asset_") && s.len() > 8 && !out.iter().any(|x| x == s) {
                        out.push(s.clone());
                    }
                }
            }
            for (_, v) in map {
                collect_asset_ids_from_json(v, out);
            }
        }
        _ => {}
    }
}

/// Converts and resizes any image (PNG/JPEG/WebP/GIF/BMP) into a guaranteed valid PNG at exact
/// `(target_w, target_h)` dimensions so masked selection placement (`assist.insertCandidate`) always succeeds.
pub fn fit_image_to_png_dimensions(
    src: &Path,
    dst: &Path,
    target_w: u32,
    target_h: u32,
) -> Result<(), String> {
    let w = target_w.clamp(1, 16384);
    let h = target_h.clamp(1, 16384);
    if let Ok(img) = image::open(src) {
        let resized = img
            .resize_exact(w, h, image::imageops::FilterType::Lanczos3)
            .to_rgba8();
        return crate::formats::write_rgba_png(dst, w, h, resized.as_raw());
    }
    #[cfg(target_os = "macos")]
    {
        let out = Command::new("/usr/bin/sips")
            .arg("-s")
            .arg("format")
            .arg("png")
            .arg("-z")
            .arg(h.to_string())
            .arg(w.to_string())
            .arg(src)
            .arg("--out")
            .arg(dst)
            .output()
            .map_err(|e| format!("Failed resizing generated image via sips: {e}"))?;
        if !out.status.success() {
            return Err(format!(
                "Image resize failed: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ));
        }
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err(format!("Failed decoding image for resize: {}", src.display()))
    }
}

#[cfg(test)]
fn invoke_mcp_tool(
    server: &McpServerConfig,
    tool_name: &str,
    arguments: Value,
    job_dir: &Path,
) -> Result<(Vec<McpOutputAsset>, String), String> {
    invoke_mcp_tool_with_progress(server, tool_name, arguments, job_dir, |_| {})
}

fn invoke_mcp_tool_with_progress<F>(
    server: &McpServerConfig,
    tool_name: &str,
    arguments: Value,
    job_dir: &Path,
    mut on_stage: F,
) -> Result<(Vec<McpOutputAsset>, String), String>
where
    F: FnMut(String),
{
    let params = json!({
        "name": tool_name,
        "arguments": arguments
    });
    let (_, result) = if server.transport == "stdio" {
        run_stdio_exchange(server, "tools/call", params)?
    } else {
        run_http_exchange_detailed(server, "tools/call", params)
            .map_err(|e| e.into_message())?
    };

    if result.get("isError").and_then(Value::as_bool) == Some(true) {
        let msg = extract_plain_text(&result);
        return Err(if msg.is_empty() {
            format!("Tool '{tool_name}' reported an error")
        } else {
            msg
        });
    }

    let mut assets = extract_result_assets(&result, job_dir, server.timeout_seconds)?;
    let mut text_output = extract_plain_text(&result);

    // If a catalog MCP (like Scenario) returned an unfinished async job (`in_progress` / `queued`),
    // automatically call `jobs_wait` to wait for the output asset IDs before resolving downloads!
    let mut asset_ids = Vec::new();
    if let Some(sc) = result.get("structuredContent") {
        collect_asset_ids_from_json(sc, &mut asset_ids);
    }
    let parsed_resp = serde_json::from_str::<Value>(text_output.trim()).ok();
    if let Some(ref parsed) = parsed_resp {
        collect_asset_ids_from_json(parsed, &mut asset_ids);
    }

    let team_id = arguments.get("team_id").and_then(Value::as_str);
    let project_id = arguments.get("project_id").and_then(Value::as_str);

    if assets.is_empty()
        && asset_ids.is_empty()
        && server.cached_tools.iter().any(|t| t.name == "jobs_wait")
    {
        let pending_job_id = parsed_resp
            .as_ref()
            .and_then(|v| {
                v.get("job_id")
                    .or_else(|| v.get("jobId"))
                    .or_else(|| v.pointer("/job/id"))
                    .and_then(Value::as_str)
            })
            .map(|s| s.to_string());
        if let Some(jid) = pending_job_id {
            on_stage("Waiting for AI model to finish…".to_string());
            let mut wait_args = serde_json::Map::new();
            wait_args.insert("job_ids".to_string(), json!([jid]));
            wait_args.insert("response_format".to_string(), json!("json"));
            if let Some(tid) = team_id.filter(|s| !s.trim().is_empty()) {
                wait_args.insert("team_id".to_string(), json!(tid));
            }
            if let Some(pid) = project_id.filter(|s| !s.trim().is_empty()) {
                wait_args.insert("project_id".to_string(), json!(pid));
            }
            let wait_params = json!({
                "name": "jobs_wait",
                "arguments": Value::Object(wait_args)
            });
            let wait_res = if server.transport == "stdio" {
                run_stdio_exchange(server, "tools/call", wait_params).ok()
            } else {
                run_http_exchange_detailed(server, "tools/call", wait_params).ok()
            };
            if let Some((_, wait_val)) = wait_res {
                if let Some(sc) = wait_val.get("structuredContent") {
                    collect_asset_ids_from_json(sc, &mut asset_ids);
                }
                let wt = extract_plain_text(&wait_val);
                if let Ok(wp) = serde_json::from_str::<Value>(wt.trim()) {
                    collect_asset_ids_from_json(&wp, &mut asset_ids);
                }
                if !wt.is_empty() {
                    text_output = wt;
                }
            }
        }
    }

    // If a catalog MCP (like Scenario) returned output asset IDs (`asset_xxx`) instead of direct URLs,
    // automatically resolve & download them via `asset_download` so they appear right in the gallery!
    if assets.is_empty()
        && !asset_ids.is_empty()
        && server
            .cached_tools
            .iter()
            .any(|t| t.name == "asset_download")
    {
        let mut seen_urls = Vec::new();
        on_stage("Downloading generated image…".to_string());

        for aid in asset_ids.into_iter().take(4) {
            let mut dl_args = serde_json::Map::new();
            dl_args.insert("asset_id".to_string(), json!(aid));
            dl_args.insert("format".to_string(), json!("png"));
            dl_args.insert("response_format".to_string(), json!("json"));
            if let Some(tid) = team_id.filter(|s| !s.trim().is_empty()) {
                dl_args.insert("team_id".to_string(), json!(tid));
            }
            if let Some(pid) = project_id.filter(|s| !s.trim().is_empty()) {
                dl_args.insert("project_id".to_string(), json!(pid));
            }
            let dl_params = json!({
                "name": "asset_download",
                "arguments": Value::Object(dl_args)
            });
            let dl_res = if server.transport == "stdio" {
                run_stdio_exchange(server, "tools/call", dl_params).ok()
            } else {
                run_http_exchange_detailed(server, "tools/call", dl_params).ok()
            };
            if let Some((_, dl_val)) = dl_res {
                if let Ok(dl_assets) =
                    extract_result_assets(&dl_val, job_dir, server.timeout_seconds)
                {
                    for mut a in dl_assets {
                        a.index = assets.len();
                        assets.push(a);
                    }
                } else {
                    let dl_txt = extract_plain_text(&dl_val);
                    extract_assets_from_text(
                        &dl_txt,
                        job_dir,
                        server.timeout_seconds,
                        &mut seen_urls,
                        &mut assets,
                    );
                }
            }
        }
    }

    Ok((assets, text_output))
}

/// Builds an augmented PATH so Finder-launched macOS .app bundles can resolve npx/node/uvx/python3.
fn augmented_path() -> String {
    let existing = std::env::var("PATH").unwrap_or_default();
    let home = std::env::var("HOME").unwrap_or_default();
    let mut parts: Vec<String> = vec![
        "/opt/homebrew/bin".to_string(),
        "/opt/homebrew/sbin".to_string(),
        "/usr/local/bin".to_string(),
    ];
    if !home.is_empty() {
        parts.push(format!("{home}/.local/bin"));
        parts.push(format!("{home}/.cargo/bin"));
        parts.push(format!("{home}/.bun/bin"));
        parts.push(format!("{home}/.volta/bin"));
    }
    if !existing.is_empty() {
        parts.push(existing);
    }
    parts.join(":")
}

fn run_stdio_exchange(
    server: &McpServerConfig,
    method: &str,
    params: Value,
) -> Result<(String, Value), String> {
    if server.command.trim().is_empty() {
        return Err("stdio MCP server requires a non-empty command".to_string());
    }

    let mut cmd = Command::new(&server.command);
    cmd.args(&server.args)
        .env("PATH", augmented_path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (k, v) in &server.env {
        cmd.env(k, v);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to start '{}': {e}", server.command))?;

    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Failed to open MCP server stdin".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Failed to open MCP server stdout".to_string())?;
    let stderr = child.stderr.take();

    // Drain stderr in background so server never deadlocks on full stderr pipe
    let stderr_buf = Arc::new(Mutex::new(String::new()));
    let stderr_arc = Arc::clone(&stderr_buf);
    if let Some(err_stream) = stderr {
        thread::spawn(move || {
            let reader = BufReader::new(err_stream);
            for line in reader.lines().take(64).flatten() {
                if let Ok(mut g) = stderr_arc.lock() {
                    if g.len() < 4096 {
                        g.push_str(&line);
                        g.push('\n');
                    }
                }
            }
        });
    }

    let (tx, rx) = std::sync::mpsc::channel::<String>();
    thread::spawn(move || {
        let reader = BufReader::new(stdout);
        for line in reader.lines().flatten() {
            if tx.send(line).is_err() {
                break;
            }
        }
    });

    let deadline = Instant::now() + Duration::from_secs(server.timeout_seconds.clamp(10, 600));

    let init_req = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-03-26",
            "capabilities": {},
            "clientInfo": { "name": "NeuralChroma", "version": env!("CARGO_PKG_VERSION") }
        }
    });
    writeln!(stdin, "{init_req}").map_err(|e| format!("Failed writing initialize: {e}"))?;
    let _ = stdin.flush();

    let init_resp = read_jsonrpc_response(&rx, 1, deadline).inspect_err(|_| {
        let _ = child.kill();
        let _ = child.wait();
    })?;
    let server_info = format_server_info(&init_resp);

    let notif = json!({
        "jsonrpc": "2.0",
        "method": "notifications/initialized",
        "params": {}
    });
    let _ = writeln!(stdin, "{notif}");
    let _ = stdin.flush();

    let call_req = json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": method,
        "params": params
    });
    writeln!(stdin, "{call_req}").map_err(|e| format!("Failed writing {method}: {e}"))?;
    let _ = stdin.flush();

    let call_res = read_jsonrpc_response(&rx, 2, deadline);
    drop(stdin);
    let _ = child.kill();
    let _ = child.wait();

    match call_res {
        Ok(result) => Ok((server_info, result)),
        Err(e) => {
            let err_tail = stderr_buf
                .lock()
                .map(|g| g.trim().to_string())
                .unwrap_or_default();
            if err_tail.is_empty() {
                Err(e)
            } else {
                Err(format!("{e} (stderr: {err_tail})"))
            }
        }
    }
}

fn read_jsonrpc_response(
    rx: &std::sync::mpsc::Receiver<String>,
    expected_id: u64,
    deadline: Instant,
) -> Result<Value, String> {
    loop {
        let now = Instant::now();
        if now >= deadline {
            return Err("Timed out waiting for MCP server response".to_string());
        }
        let rem = deadline - now;
        match rx.recv_timeout(rem) {
            Ok(line) => {
                let trimmed = line.trim();
                if !trimmed.starts_with('{') {
                    continue;
                }
                let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
                    continue;
                };
                if val.get("id").and_then(Value::as_u64) != Some(expected_id) {
                    continue;
                }
                if let Some(err) = val.get("error") {
                    let msg = err
                        .get("message")
                        .and_then(Value::as_str)
                        .unwrap_or("MCP JSON-RPC error");
                    return Err(msg.to_string());
                }
                return Ok(val.get("result").cloned().unwrap_or(Value::Null));
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                return Err("Timed out waiting for MCP server response".to_string());
            }
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                return Err("MCP server exited before returning a response".to_string());
            }
        }
    }
}

#[derive(Debug)]
pub(crate) enum HttpExchangeError {
    Unauthorized {
        status: u16,
        www_authenticate: Option<String>,
        preview: String,
    },
    Other(String),
}

impl HttpExchangeError {
    fn into_message(self) -> String {
        match self {
            HttpExchangeError::Unauthorized { status, preview, .. } => {
                if preview.is_empty() {
                    format!("HTTP {status} Unauthorized — please sign in or update your API key.")
                } else {
                    format!("HTTP {status} Unauthorized: {preview}")
                }
            }
            HttpExchangeError::Other(m) => m,
        }
    }
}

pub(crate) fn effective_headers(server: &McpServerConfig) -> HashMap<String, String> {
    let mut map = server.headers.clone();
    let has_auth = map
        .keys()
        .any(|k| k.trim().eq_ignore_ascii_case("authorization"));
    if !has_auth {
        if let Some(tok) = server
            .oauth
            .as_ref()
            .and_then(|o| o.access_token.as_deref())
            .filter(|t| !t.trim().is_empty())
        {
            map.insert("Authorization".to_string(), format!("Bearer {}", tok.trim()));
        }
    }
    map
}

fn run_http_exchange_detailed(
    server: &McpServerConfig,
    method: &str,
    params: Value,
) -> Result<(String, Value), HttpExchangeError> {
    let url = server.url.trim();
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err(HttpExchangeError::Other(
            "HTTP MCP server URL must start with https:// or http://".to_string(),
        ));
    }

    let headers = effective_headers(server);

    // Explicit legacy HTTP+SSE endpoints (e.g. https://mcp.replicate.com/sse)
    if url.trim_end_matches('/').ends_with("/sse") {
        return run_legacy_sse_exchange(url, &headers, method, params, server.timeout_seconds);
    }

    let init_req = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-03-26",
            "capabilities": {},
            "clientInfo": { "name": "NeuralChroma", "version": env!("CARGO_PKG_VERSION") }
        }
    });

    let init_res = http_post_jsonrpc_detailed(url, &headers, None, &init_req, 1, server.timeout_seconds);
    let (init_val, session_id) = match init_res {
        Ok(v) => v,
        Err(HttpExchangeError::Other(msg))
            if msg.starts_with("HTTP 405 ") || msg.starts_with("HTTP 404 ") =>
        {
            // Fallback to legacy HTTP+SSE GET stream if server rejects Streamable HTTP POST
            return run_legacy_sse_exchange(url, &headers, method, params, server.timeout_seconds);
        }
        Err(e) => return Err(e),
    };
    let server_info = format_server_info(&init_val);

    // Best-effort initialized notification (some servers return 202/204 with empty body)
    let notif = json!({
        "jsonrpc": "2.0",
        "method": "notifications/initialized",
        "params": {}
    });
    let _ = http_post_raw(url, &headers, session_id.as_deref(), &notif.to_string(), 15);

    let call_req = json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": method,
        "params": params
    });
    let (call_val, _) = http_post_jsonrpc_detailed(
        url,
        &headers,
        session_id.as_deref(),
        &call_req,
        2,
        server.timeout_seconds,
    )?;
    Ok((server_info, call_val))
}

/// Legacy MCP HTTP+SSE transport (`GET /sse` -> `event: endpoint` -> POST JSON-RPC messages).
fn run_legacy_sse_exchange(
    sse_url: &str,
    headers: &HashMap<String, String>,
    method: &str,
    params: Value,
    timeout_secs: u64,
) -> Result<(String, Value), HttpExchangeError> {
    let mut cfg = String::new();
    cfg.push_str(&format!("url = \"{}\"\n", escape_curl(sse_url)));
    cfg.push_str("request = \"GET\"\n");
    cfg.push_str("header = \"Accept: text/event-stream\"\n");
    for (k, v) in headers {
        let clean_k = k.trim();
        let clean_v = v.trim();
        if !clean_k.is_empty() && !clean_k.contains(['\r', '\n']) && !clean_v.contains(['\r', '\n']) {
            cfg.push_str(&format!(
                "header = \"{}: {}\"\n",
                escape_curl(clean_k),
                escape_curl(clean_v)
            ));
        }
    }

    let mut child = Command::new(curl_bin())
        .arg("--silent")
        .arg("--show-error")
        .arg("--no-buffer")
        .arg("--location")
        .arg("--include")
        .arg("--max-time")
        .arg(timeout_secs.clamp(15, 600).to_string())
        .arg("--config")
        .arg("-")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| HttpExchangeError::Other(format!("Cannot open SSE stream: {e}")))?;

    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(cfg.as_bytes());
    }
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| HttpExchangeError::Other("Missing SSE stdout".to_string()))?;

    enum SseEvent {
        HttpAuthError { status: u16, www_auth: Option<String>, preview: String },
        HttpError(String),
        Endpoint(String),
        Message(Value),
    }

    let (tx, rx) = std::sync::mpsc::channel::<SseEvent>();
    thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut raw_headers = String::new();
        let mut line = String::new();
        // Consume HTTP response header block(s) — curl --location may print redirect headers first
        loop {
            raw_headers.clear();
            loop {
                line.clear();
                let Ok(n) = reader.read_line(&mut line) else {
                    return;
                };
                if n == 0 {
                    break;
                }
                if line == "\r\n" || line == "\n" {
                    break;
                }
                raw_headers.push_str(&line);
            }
            let status = parse_http_status(&raw_headers).unwrap_or(200);
            if (300..400).contains(&status) {
                continue;
            }
            if status == 401 || status == 403 {
                let mut rest = String::new();
                let _ = reader.read_line(&mut rest);
                let _ = tx.send(SseEvent::HttpAuthError {
                    status,
                    www_auth: extract_header(&raw_headers, "www-authenticate"),
                    preview: rest.trim().chars().take(240).collect(),
                });
                return;
            }
            if !(200..300).contains(&status) {
                let mut rest = String::new();
                let _ = reader.read_line(&mut rest);
                let _ = tx.send(SseEvent::HttpError(format!(
                    "HTTP {status} opening SSE stream: {}",
                    rest.trim()
                )));
                return;
            }
            break;
        }

        let mut cur_event = String::new();
        let mut cur_data: Vec<String> = Vec::new();
        loop {
            line.clear();
            let Ok(n) = reader.read_line(&mut line) else {
                break;
            };
            if n == 0 {
                break;
            }
            let trimmed = line.trim_end_matches(['\r', '\n']);
            if trimmed.is_empty() {
                if !cur_data.is_empty() {
                    let payload = cur_data.join("\n");
                    if cur_event == "endpoint" {
                        let _ = tx.send(SseEvent::Endpoint(payload.trim().to_string()));
                    } else if let Ok(val) = serde_json::from_str::<Value>(payload.trim()) {
                        let _ = tx.send(SseEvent::Message(val));
                    }
                    cur_data.clear();
                }
                cur_event.clear();
                continue;
            }
            if let Some(ev) = trimmed.strip_prefix("event:") {
                cur_event = ev.trim().to_string();
            } else if let Some(d) = trimmed.strip_prefix("data:") {
                cur_data.push(d.trim_start().to_string());
            }
        }
    });

    let deadline = Instant::now() + Duration::from_secs(timeout_secs.clamp(15, 600));
    let endpoint_deadline = Instant::now() + Duration::from_secs(15);

    // 1. Wait for `event: endpoint`
    let post_url = loop {
        let now = Instant::now();
        if now >= endpoint_deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err(HttpExchangeError::Other(
                "Timed out waiting for SSE session endpoint".to_string(),
            ));
        }
        match rx.recv_timeout(endpoint_deadline - now) {
            Ok(SseEvent::HttpAuthError { status, www_auth, preview }) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(HttpExchangeError::Unauthorized {
                    status,
                    www_authenticate: www_auth,
                    preview,
                });
            }
            Ok(SseEvent::HttpError(msg)) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(HttpExchangeError::Other(msg));
            }
            Ok(SseEvent::Endpoint(ep)) => {
                break resolve_relative_url(sse_url, &ep);
            }
            Ok(SseEvent::Message(_)) => continue,
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(HttpExchangeError::Other(
                    "SSE stream closed before providing session endpoint".to_string(),
                ));
            }
        }
    };

    let wait_sse_rpc = |expected_id: u64| -> Result<Value, HttpExchangeError> {
        loop {
            let now = Instant::now();
            if now >= deadline {
                return Err(HttpExchangeError::Other(
                    "Timed out waiting for SSE MCP response".to_string(),
                ));
            }
            match rx.recv_timeout(deadline - now) {
                Ok(SseEvent::Message(val)) => {
                    if val.get("id").and_then(Value::as_u64) == Some(expected_id) {
                        if let Some(err) = val.get("error") {
                            let msg = err
                                .get("message")
                                .and_then(Value::as_str)
                                .unwrap_or("MCP JSON-RPC error");
                            return Err(HttpExchangeError::Other(msg.to_string()));
                        }
                        return Ok(val.get("result").cloned().unwrap_or(Value::Null));
                    }
                }
                Ok(SseEvent::HttpAuthError { status, www_auth, preview }) => {
                    return Err(HttpExchangeError::Unauthorized {
                        status,
                        www_authenticate: www_auth,
                        preview,
                    });
                }
                Ok(SseEvent::HttpError(m)) => return Err(HttpExchangeError::Other(m)),
                Ok(SseEvent::Endpoint(_)) => continue,
                Err(_) => {
                    return Err(HttpExchangeError::Other(
                        "SSE stream ended before response arrived".to_string(),
                    ));
                }
            }
        }
    };

    let send_and_read = |body: &Value, id: u64| -> Result<Value, HttpExchangeError> {
        let (status, resp_hdrs, resp_body) =
            http_post_raw(&post_url, headers, None, &body.to_string(), timeout_secs)
                .map_err(HttpExchangeError::Other)?;
        if status == 401 || status == 403 {
            return Err(HttpExchangeError::Unauthorized {
                status,
                www_authenticate: extract_header(&resp_hdrs, "www-authenticate"),
                preview: resp_body.chars().take(240).collect(),
            });
        }
        if !(200..300).contains(&status) {
            return Err(HttpExchangeError::Other(format!(
                "HTTP {status} posting SSE message: {}",
                resp_body.chars().take(240).collect::<String>()
            )));
        }
        if !resp_body.trim().is_empty() && resp_body.trim().starts_with('{') {
            if let Ok(parsed) = parse_json_or_sse_response(&resp_body, id) {
                return Ok(parsed);
            }
        }
        wait_sse_rpc(id)
    };

    let init_req = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": { "name": "NeuralChroma", "version": env!("CARGO_PKG_VERSION") }
        }
    });
    let init_val = match send_and_read(&init_req, 1) {
        Ok(v) => v,
        Err(e) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(e);
        }
    };
    let server_info = format_server_info(&init_val);

    let notif = json!({
        "jsonrpc": "2.0",
        "method": "notifications/initialized",
        "params": {}
    });
    let _ = http_post_raw(&post_url, headers, None, &notif.to_string(), 15);

    let call_req = json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": method,
        "params": params
    });
    let call_val = send_and_read(&call_req, 2);
    let _ = child.kill();
    let _ = child.wait();
    Ok((server_info, call_val?))
}

pub(crate) fn url_origin(url: &str) -> Option<String> {
    let scheme_end = url.find("://")?;
    let after_scheme = &url[scheme_end + 3..];
    let host_len = after_scheme.find('/').unwrap_or(after_scheme.len());
    Some(url[..scheme_end + 3 + host_len].to_string())
}

fn resolve_relative_url(base_url: &str, relative: &str) -> String {
    let rel = relative.trim();
    if rel.starts_with("https://") || rel.starts_with("http://") {
        return rel.to_string();
    }
    if let Some(origin) = url_origin(base_url) {
        if rel.starts_with('/') {
            return format!("{origin}{rel}");
        }
        return format!("{origin}/{rel}");
    }
    rel.to_string()
}

fn http_post_jsonrpc_detailed(
    url: &str,
    headers: &HashMap<String, String>,
    session_id: Option<&str>,
    body: &Value,
    expected_id: u64,
    timeout_secs: u64,
) -> Result<(Value, Option<String>), HttpExchangeError> {
    let (status, resp_headers, resp_body) =
        http_post_raw(url, headers, session_id, &body.to_string(), timeout_secs)
            .map_err(HttpExchangeError::Other)?;
    if status == 401 || status == 403 {
        return Err(HttpExchangeError::Unauthorized {
            status,
            www_authenticate: extract_header(&resp_headers, "www-authenticate"),
            preview: resp_body.chars().take(280).collect(),
        });
    }
    if !(200..300).contains(&status) {
        let preview: String = resp_body.chars().take(280).collect();
        return Err(HttpExchangeError::Other(format!(
            "HTTP {status} from MCP server: {preview}"
        )));
    }
    let next_session = extract_header(&resp_headers, "mcp-session-id");
    let parsed = parse_json_or_sse_response(&resp_body, expected_id)
        .map_err(HttpExchangeError::Other)?;
    Ok((parsed, next_session))
}

/// Sends an HTTP POST via system `curl` passing auth headers strictly over stdin (`--config -`)
/// so secret tokens never appear in process argument lists.
pub(crate) fn http_post_raw(
    url: &str,
    headers: &HashMap<String, String>,
    session_id: Option<&str>,
    body_json: &str,
    timeout_secs: u64,
) -> Result<(u16, String, String), String> {
    http_request_raw(
        "POST",
        url,
        headers,
        session_id,
        Some(("application/json", body_json.as_bytes())),
        timeout_secs,
    )
}

pub(crate) fn http_get_raw(
    url: &str,
    headers: &HashMap<String, String>,
    timeout_secs: u64,
) -> Result<(u16, String, String), String> {
    http_request_raw("GET", url, headers, None, None, timeout_secs)
}

pub(crate) fn http_post_form_raw(
    url: &str,
    headers: &HashMap<String, String>,
    form_body: &str,
    timeout_secs: u64,
) -> Result<(u16, String, String), String> {
    http_request_raw(
        "POST",
        url,
        headers,
        None,
        Some(("application/x-www-form-urlencoded", form_body.as_bytes())),
        timeout_secs,
    )
}

fn http_request_raw(
    method: &str,
    url: &str,
    headers: &HashMap<String, String>,
    session_id: Option<&str>,
    body: Option<(&str, &[u8])>,
    timeout_secs: u64,
) -> Result<(u16, String, String), String> {
    let stamp = format!("{}-{}-{:?}", now_ms(), std::process::id(), thread::current().id());
    let clean_stamp: String = stamp
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect();
    let hdr_file = std::env::temp_dir().join(format!("neuralchroma-mcp-hdr-{clean_stamp}.txt"));
    let body_file = std::env::temp_dir().join(format!("neuralchroma-mcp-body-{clean_stamp}.bin"));

    let mut cfg = String::new();
    cfg.push_str(&format!("url = \"{}\"\n", escape_curl(url)));
    cfg.push_str(&format!("request = \"{}\"\n", escape_curl(method)));
    cfg.push_str("header = \"Accept: application/json, text/event-stream\"\n");
    if let Some((content_type, bytes)) = body {
        fs::write(&body_file, bytes)
            .map_err(|e| format!("Failed to stage MCP request payload: {e}"))?;
        cfg.push_str(&format!("header = \"Content-Type: {}\"\n", escape_curl(content_type)));
    }
    if let Some(sid) = session_id {
        cfg.push_str(&format!("header = \"Mcp-Session-Id: {}\"\n", escape_curl(sid)));
    }
    for (k, v) in headers {
        let clean_k = k.trim();
        let clean_v = v.trim();
        if !clean_k.is_empty() && !clean_k.contains(['\r', '\n']) && !clean_v.contains(['\r', '\n']) {
            cfg.push_str(&format!(
                "header = \"{}: {}\"\n",
                escape_curl(clean_k),
                escape_curl(clean_v)
            ));
        }
    }

    let mut cmd = Command::new(curl_bin());
    cmd.arg("--silent")
        .arg("--show-error")
        .arg("--location")
        .arg("--max-time")
        .arg(timeout_secs.to_string())
        .arg("--dump-header")
        .arg(&hdr_file);
    if body.is_some() {
        cmd.arg("--data-binary")
            .arg(format!("@{}", body_file.display()));
    }
    let mut child = cmd
        .arg("--config")
        .arg("-")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Cannot launch curl for MCP HTTP request: {e}"))?;

    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(cfg.as_bytes());
    }

    let output = child
        .wait_with_output()
        .map_err(|e| format!("MCP HTTP request failed: {e}"))?;

    let raw_headers = fs::read_to_string(&hdr_file).unwrap_or_default();
    let _ = fs::remove_file(&hdr_file);
    if body.is_some() {
        let _ = fs::remove_file(&body_file);
    }

    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if err.is_empty() {
            "MCP HTTP connection failed".to_string()
        } else {
            err
        });
    }

    let status = parse_http_status(&raw_headers).unwrap_or(200);
    let body_text = String::from_utf8_lossy(&output.stdout).to_string();
    Ok((status, raw_headers, body_text))
}

fn escape_curl(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"")
}

fn parse_http_status(raw_headers: &str) -> Option<u16> {
    let mut last_code = None;
    for line in raw_headers.lines() {
        if line.starts_with("HTTP/") {
            if let Some(code_str) = line.split_whitespace().nth(1) {
                if let Ok(code) = code_str.parse::<u16>() {
                    last_code = Some(code);
                }
            }
        }
    }
    last_code
}

pub(crate) fn extract_header(raw_headers: &str, name_lower: &str) -> Option<String> {
    let mut found = None;
    for line in raw_headers.lines() {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case(name_lower) {
                found = Some(v.trim().to_string());
            }
        }
    }
    found
}

fn parse_json_or_sse_response(body: &str, expected_id: u64) -> Result<Value, String> {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return Ok(Value::Null);
    }
    // 1. Direct JSON-RPC object
    if trimmed.starts_with('{') {
        let val: Value =
            serde_json::from_str(trimmed).map_err(|e| format!("Invalid MCP JSON response: {e}"))?;
        if let Some(err) = val.get("error") {
            let msg = err
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("MCP JSON-RPC error");
            return Err(msg.to_string());
        }
        return Ok(val.get("result").cloned().unwrap_or(val));
    }

    // 2. Streamable HTTP SSE frames (`data: {...}`)
    let mut fallback_val: Option<Value> = None;
    for line in trimmed.lines() {
        let l = line.trim();
        if let Some(payload) = l.strip_prefix("data:") {
            let data = payload.trim();
            if data.is_empty() || data == "[DONE]" {
                continue;
            }
            if let Ok(val) = serde_json::from_str::<Value>(data) {
                if val.get("id").and_then(Value::as_u64) == Some(expected_id) {
                    if let Some(err) = val.get("error") {
                        let msg = err
                            .get("message")
                            .and_then(Value::as_str)
                            .unwrap_or("MCP JSON-RPC error");
                        return Err(msg.to_string());
                    }
                    return Ok(val.get("result").cloned().unwrap_or(Value::Null));
                }
                if val.get("result").is_some() {
                    fallback_val = val.get("result").cloned();
                }
            }
        }
    }

    if let Some(v) = fallback_val {
        return Ok(v);
    }
    let snippet: String = trimmed.chars().take(240).collect();
    Err(format!("Unrecognized MCP response body: {snippet}"))
}

fn format_server_info(init_result: &Value) -> String {
    let name = init_result
        .pointer("/serverInfo/name")
        .and_then(Value::as_str)
        .unwrap_or("MCP Server");
    let ver = init_result
        .pointer("/serverInfo/version")
        .and_then(Value::as_str)
        .unwrap_or("");
    let proto = init_result
        .get("protocolVersion")
        .and_then(Value::as_str)
        .unwrap_or("2025-03-26");
    if ver.is_empty() {
        format!("{name} (MCP {proto})")
    } else {
        format!("{name} {ver} (MCP {proto})")
    }
}

fn extract_plain_text(result: &Value) -> String {
    let mut lines = Vec::new();
    if let Some(arr) = result.get("content").and_then(Value::as_array) {
        for item in arr {
            if item.get("type").and_then(Value::as_str) == Some("text") {
                if let Some(t) = item.get("text").and_then(Value::as_str) {
                    if !t.trim().is_empty() {
                        lines.push(t.trim().to_string());
                    }
                }
            }
        }
    }
    lines.join("\n")
}

/// Extracts image outputs from MCP tool responses:
/// - Native MCP `image` content blocks (base64)
/// - MCP `resource` blocks with `blob` or image `uri`
/// - Data URIs, direct HTTPS image URLs, or local image paths inside text/JSON blocks
fn extract_result_assets(
    result: &Value,
    job_dir: &Path,
    timeout_secs: u64,
) -> Result<Vec<McpOutputAsset>, String> {
    let mut assets = Vec::new();
    let mut seen_urls = Vec::<String>::new();

    if let Some(arr) = result.get("content").and_then(Value::as_array) {
        for item in arr {
            let kind = item.get("type").and_then(Value::as_str).unwrap_or("");
            if kind == "image" {
                if let Some(b64) = item.get("data").and_then(Value::as_str) {
                    let mime = item
                        .get("mimeType")
                        .and_then(Value::as_str)
                        .unwrap_or("image/png");
                    if let Ok(bytes) = base64_decode(b64) {
                        if let Some(asset) =
                            save_verified_image(&bytes, mime, "MCP image block", job_dir, assets.len())
                        {
                            assets.push(asset);
                        }
                    }
                }
            } else if kind == "resource" {
                if let Some(res) = item.get("resource") {
                    if let Some(b64) = res.get("blob").and_then(Value::as_str) {
                        let mime = res
                            .get("mimeType")
                            .and_then(Value::as_str)
                            .unwrap_or("image/png");
                        if let Ok(bytes) = base64_decode(b64) {
                            if let Some(asset) =
                                save_verified_image(&bytes, mime, "MCP resource", job_dir, assets.len())
                            {
                                assets.push(asset);
                            }
                        }
                    } else if let Some(uri) = res.get("uri").and_then(Value::as_str) {
                        collect_uri_asset(uri, job_dir, timeout_secs, &mut seen_urls, &mut assets);
                    }
                }
            } else if kind == "text" {
                if let Some(text) = item.get("text").and_then(Value::as_str) {
                    extract_assets_from_text(
                        text,
                        job_dir,
                        timeout_secs,
                        &mut seen_urls,
                        &mut assets,
                    );
                }
            }
        }
    }

    if let Some(structured) = result.get("structuredContent") {
        let mut urls = Vec::new();
        collect_urls_from_json(structured, &mut urls);
        for u in urls {
            collect_uri_asset(&u, job_dir, timeout_secs, &mut seen_urls, &mut assets);
        }
    }

    Ok(assets)
}

fn extract_assets_from_text(
    text: &str,
    job_dir: &Path,
    timeout_secs: u64,
    seen_urls: &mut Vec<String>,
    assets: &mut Vec<McpOutputAsset>,
) {
    // 1. Embedded data:image/...;base64,... URI
    if let Some(pos) = text.find("data:image/") {
        let slice = &text[pos..];
        if let Some(comma) = slice.find(";base64,") {
            let mime = &slice["data:".len()..comma];
            let b64_part = &slice[comma + ";base64,".len()..];
            let b64: String = b64_part
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric() || *c == '+' || *c == '/' || *c == '=')
                .collect();
            if let Ok(bytes) = base64_decode(&b64) {
                if let Some(asset) =
                    save_verified_image(&bytes, mime, "Data URI", job_dir, assets.len())
                {
                    assets.push(asset);
                }
            }
        }
    }

    // 2. If text is JSON, extract URL/path fields cleanly
    if let Ok(val) = serde_json::from_str::<Value>(text.trim()) {
        let mut urls = Vec::new();
        collect_urls_from_json(&val, &mut urls);
        for u in urls {
            collect_uri_asset(&u, job_dir, timeout_secs, seen_urls, assets);
        }
        return;
    }

    // 3. Scan whitespace/quote-delimited tokens for https://... or local image file paths
    for raw_tok in text.split(|c: char| {
        c.is_whitespace() || matches!(c, '"' | '\'' | '(' | ')' | '[' | ']' | '<' | '>' | ',')
    }) {
        let tok = raw_tok.trim_end_matches('.');
        if tok.starts_with("https://") || tok.starts_with("http://") {
            let lower = tok.to_ascii_lowercase();
            let path_only = lower.split('?').next().unwrap_or("");
            if path_only.ends_with(".png")
                || path_only.ends_with(".jpg")
                || path_only.ends_with(".jpeg")
                || path_only.ends_with(".webp")
                || lower.contains("image")
                || lower.contains("cdn")
                || lower.contains("storage")
                || lower.contains("asset")
            {
                collect_uri_asset(tok, job_dir, timeout_secs, seen_urls, assets);
            }
        } else if tok.starts_with('/') {
            let lower = tok.to_ascii_lowercase();
            if lower.ends_with(".png")
                || lower.ends_with(".jpg")
                || lower.ends_with(".jpeg")
                || lower.ends_with(".webp")
            {
                collect_uri_asset(tok, job_dir, timeout_secs, seen_urls, assets);
            }
        }
    }
}

fn collect_urls_from_json(val: &Value, out: &mut Vec<String>) {
    match val {
        Value::String(s) => {
            if s.starts_with("https://")
                || s.starts_with("http://")
                || s.starts_with("file://")
                || (s.starts_with('/')
                    && (s.ends_with(".png")
                        || s.ends_with(".jpg")
                        || s.ends_with(".jpeg")
                        || s.ends_with(".webp")))
            {
                out.push(s.clone());
            }
        }
        Value::Array(arr) => {
            for item in arr {
                collect_urls_from_json(item, out);
            }
        }
        Value::Object(map) => {
            for (k, v) in map {
                let kl = k.to_ascii_lowercase();
                if kl == "app_url" || kl == "appurl" || kl == "dashboard_url" || kl == "web_url" {
                    continue;
                }
                collect_urls_from_json(v, out);
            }
        }
        _ => {}
    }
}

fn collect_uri_asset(
    uri: &str,
    job_dir: &Path,
    timeout_secs: u64,
    seen: &mut Vec<String>,
    assets: &mut Vec<McpOutputAsset>,
) {
    if assets.len() >= 8 || seen.iter().any(|u| u == uri) {
        return;
    }
    seen.push(uri.to_string());

    if let Some(local_path) = uri.strip_prefix("file://").or_else(|| {
        if uri.starts_with('/') {
            Some(uri)
        } else {
            None
        }
    }) {
        if let Ok(bytes) = fs::read(local_path) {
            if let Some(asset) =
                save_verified_image(&bytes, "", "Local file output", job_dir, assets.len())
            {
                assets.push(asset);
            }
        }
        return;
    }

    if uri.starts_with("https://") || uri.starts_with("http://") {
        if let Ok(bytes) = download_image_bytes(uri, timeout_secs.min(60)) {
            if let Some(asset) =
                save_verified_image(&bytes, "", "Remote image URL", job_dir, assets.len())
            {
                assets.push(asset);
            }
        }
    }
}

fn download_image_bytes(url: &str, timeout_secs: u64) -> Result<Vec<u8>, String> {
    let output = Command::new(curl_bin())
        .arg("--silent")
        .arg("--fail")
        .arg("--location")
        .arg("--max-filesize")
        .arg(MAX_DOWNLOAD_BYTES.to_string())
        .arg("--max-time")
        .arg(timeout_secs.to_string())
        .arg("--proto")
        .arg("=http,https")
        .arg(url)
        .output()
        .map_err(|e| format!("Download failed: {e}"))?;
    if !output.status.success() {
        return Err("Download returned non-2xx status".to_string());
    }
    Ok(output.stdout)
}

fn sniff_image_format(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    if bytes.len() >= 8 && &bytes[..8] == PNG_MAGIC {
        return Some(("png", "image/png"));
    }
    if bytes.len() >= 3 && &bytes[..3] == JPEG_MAGIC {
        return Some(("jpg", "image/jpeg"));
    }
    if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some(("webp", "image/webp"));
    }
    None
}

fn save_verified_image(
    bytes: &[u8],
    _declared_mime: &str,
    source_label: &str,
    job_dir: &Path,
    index: usize,
) -> Option<McpOutputAsset> {
    if bytes.is_empty() || bytes.len() > MAX_DOWNLOAD_BYTES {
        return None;
    }
    let (ext, mime) = sniff_image_format(bytes)?;
    let path = job_dir.join(format!("output_{index}.{ext}"));
    fs::write(&path, bytes).ok()?;
    Some(McpOutputAsset {
        index,
        path: path.display().to_string(),
        mime_type: mime.to_string(),
        bytes: bytes.len(),
        source_label: source_label.to_string(),
    })
}

pub fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

pub fn base64_decode(input: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity((input.len() * 3) / 4);
    let mut buf: u32 = 0;
    let mut bits: u32 = 0;
    for b in input.bytes() {
        if b.is_ascii_whitespace() || b == b'=' {
            continue;
        }
        let val = match b {
            b'A'..=b'Z' => (b - b'A') as u32,
            b'a'..=b'z' => (b - b'a' + 26) as u32,
            b'0'..=b'9' => (b - b'0' + 52) as u32,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => return Err("Invalid base64 byte".to_string()),
        };
        buf = (buf << 6) | val;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use std::net::TcpListener;

    // Minimal valid 1x1 transparent PNG
    const SAMPLE_PNG_B64: &str =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

    #[test]
    fn parses_standard_mcp_servers_json_and_detects_providers() {
        let raw = r#"{
          "mcpServers": {
            "magnific": {
              "url": "https://api.magnific.ai/mcp",
              "headers": { "Authorization": "Bearer test-tok" }
            },
            "hedra-studio": {
              "command": "npx",
              "args": ["-y", "@hedra/mcp-server"],
              "env": { "HEDRA_API_KEY": "sk-test" }
            },
            "higgsfield": {
              "url": "https://mcp.higgsfield.ai/sse"
            }
          }
        }"#;
        let servers = parse_mcp_servers_json(raw).expect("parse mcpServers json");
        assert_eq!(servers.len(), 3);
        let mag = servers.iter().find(|s| s.id == "magnific").unwrap();
        assert_eq!(mag.transport, "http");
        assert_eq!(mag.provider_hint, "magnific");
        let hedra = servers.iter().find(|s| s.id == "hedra-studio").unwrap();
        assert_eq!(hedra.transport, "stdio");
        assert_eq!(hedra.provider_hint, "hedra");
        assert_eq!(hedra.args, vec!["-y", "@hedra/mcp-server"]);
        let higgs = servers.iter().find(|s| s.id == "higgsfield").unwrap();
        assert_eq!(higgs.provider_hint, "higgsfield");
    }

    #[test]
    fn end_to_end_stdio_mcp_discovers_tools_and_extracts_png_image() {
        let tmp = std::env::temp_dir().join(format!("neuralchroma-mcp-stdio-test-{}", now_ms()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let script_path = tmp.join("mock_mcp.py");
        let py = format!(
            r#"import json, sys
for line in sys.stdin:
    line = line.strip()
    if not line: continue
    req = json.loads(line)
    m = req.get("method")
    rid = req.get("id")
    if m == "initialize":
        resp = {{"jsonrpc":"2.0","id":rid,"result":{{"protocolVersion":"2025-03-26","serverInfo":{{"name":"MockImageMCP","version":"2.1"}}}}}}
        print(json.dumps(resp), flush=True)
    elif m == "tools/list":
        resp = {{"jsonrpc":"2.0","id":rid,"result":{{"tools":[{{"name":"upscale_4x","description":"Upscale image 4x","inputSchema":{{"type":"object","properties":{{"image":{{"type":"string"}},"prompt":{{"type":"string"}}}}}}}}]}}}}
        print(json.dumps(resp), flush=True)
    elif m == "tools/call":
        resp = {{"jsonrpc":"2.0","id":rid,"result":{{"content":[{{"type":"text","text":"Upscaled OK"}},{{"type":"image","data":"{}","mimeType":"image/png"}}]}}}}
        print(json.dumps(resp), flush=True)
"#,
            SAMPLE_PNG_B64
        );
        fs::write(&script_path, py).unwrap();

        let cfg = McpServerConfig {
            id: "mock-stdio".to_string(),
            name: "Mock Stdio".to_string(),
            provider_hint: "magnific".to_string(),
            transport: "stdio".to_string(),
            enabled: true,
            command: "python3".to_string(),
            args: vec![script_path.display().to_string()],
            env: HashMap::new(),
            url: String::new(),
            headers: HashMap::new(),
            oauth: None,
            timeout_seconds: 20,
            cached_tools: Vec::new(),
            last_connected_ms: None,
            last_server_info: None,
            last_error: None,
        };

        let conn = connect_and_list_tools(&tmp, cfg);
        assert!(conn.ok, "connect failed: {:?}", conn.error);
        assert_eq!(conn.tools.len(), 1);
        assert_eq!(conn.tools[0].name, "upscale_4x");

        let out_dir = tmp.join("job-out");
        fs::create_dir_all(&out_dir).unwrap();
        let (assets, txt) = invoke_mcp_tool(
            &conn.server,
            "upscale_4x",
            json!({ "prompt": "ultra sharp" }),
            &out_dir,
        )
        .expect("invoke stdio tool");
        assert_eq!(txt, "Upscaled OK");
        assert_eq!(assets.len(), 1);
        assert_eq!(assets[0].mime_type, "image/png");
        let saved = fs::read(&assets[0].path).unwrap();
        assert_eq!(&saved[..8], PNG_MAGIC);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn end_to_end_streamable_http_sse_mcp_forwards_session_and_downloads_image() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let png_bytes = base64_decode(SAMPLE_PNG_B64).unwrap();
        let img_url = format!("http://{addr}/rendered.png");

        let server_thread = thread::spawn(move || {
            for _ in 0..7 {
                let Ok((mut stream, _)) = listener.accept() else {
                    break;
                };
                let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                let mut raw = vec![0u8; 16384];
                let n = stream.read(&mut raw).unwrap_or(0);
                let req_str = String::from_utf8_lossy(&raw[..n]).to_string();
                let first_line = req_str.lines().next().unwrap_or("");

                if first_line.starts_with("GET /rendered.png") {
                    let hdr = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        png_bytes.len()
                    );
                    let _ = stream.write_all(hdr.as_bytes());
                    let _ = stream.write_all(&png_bytes);
                    continue;
                }

                let body = req_str.split("\r\n\r\n").nth(1).unwrap_or("");
                let parsed: Value = serde_json::from_str(body.trim()).unwrap_or(Value::Null);
                let method = parsed.get("method").and_then(Value::as_str).unwrap_or("");
                let id = parsed.get("id").and_then(Value::as_u64).unwrap_or(0);

                if method == "initialize" {
                    let sse = format!(
                        "event: message\ndata: {}\n\n",
                        json!({"jsonrpc":"2.0","id":id,"result":{"protocolVersion":"2025-03-26","serverInfo":{"name":"MockHTTP","version":"1.0"}}})
                    );
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nMcp-Session-Id: sess-xyz\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        sse.len(),
                        sse
                    );
                    let _ = stream.write_all(resp.as_bytes());
                } else if method == "notifications/initialized" {
                    let _ = stream.write_all(
                        b"HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    );
                } else if method == "tools/list" {
                    assert!(req_str.to_ascii_lowercase().contains("mcp-session-id: sess-xyz"));
                    let payload = json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "tools": [{
                                "name": "generate_image",
                                "description": "Generate studio image",
                                "inputSchema": { "type": "object", "properties": { "prompt": { "type": "string" } } }
                            }]
                        }
                    })
                    .to_string();
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        payload.len(),
                        payload
                    );
                    let _ = stream.write_all(resp.as_bytes());
                } else if method == "tools/call" {
                    let sse = format!(
                        "data: {}\n\n",
                        json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": {
                                "content": [{
                                    "type": "text",
                                    "text": json!({ "status": "done", "image_url": img_url }).to_string()
                                }]
                            }
                        })
                    );
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        sse.len(),
                        sse
                    );
                    let _ = stream.write_all(resp.as_bytes());
                }
            }
        });

        let tmp = std::env::temp_dir().join(format!("neuralchroma-mcp-http-test-{}", now_ms()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let cfg = McpServerConfig {
            id: "mock-http".to_string(),
            name: "Mock HTTP".to_string(),
            provider_hint: "higgsfield".to_string(),
            transport: "http".to_string(),
            enabled: true,
            command: String::new(),
            args: Vec::new(),
            env: HashMap::new(),
            url: format!("http://{addr}/mcp"),
            headers: HashMap::from([("Authorization".to_string(), "Bearer secret".to_string())]),
            oauth: None,
            timeout_seconds: 15,
            cached_tools: Vec::new(),
            last_connected_ms: None,
            last_server_info: None,
            last_error: None,
        };

        let conn = connect_and_list_tools(&tmp, cfg);
        assert!(conn.ok, "http connect failed: {:?}", conn.error);
        assert_eq!(conn.tools.len(), 1);
        assert_eq!(conn.tools[0].name, "generate_image");

        let out_dir = tmp.join("job-http");
        fs::create_dir_all(&out_dir).unwrap();
        let (assets, _) = invoke_mcp_tool(
            &conn.server,
            "generate_image",
            json!({ "prompt": "leica studio" }),
            &out_dir,
        )
        .expect("invoke http tool");
        assert_eq!(assets.len(), 1);
        assert_eq!(assets[0].mime_type, "image/png");
        let saved = fs::read(&assets[0].path).unwrap();
        assert_eq!(&saved[..8], PNG_MAGIC);

        let _ = server_thread.join();
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn converts_white_on_black_mask_png_to_alpha_transparency_png() {
        let tmp = std::env::temp_dir().join(format!("neuralchroma-alpha-mask-test-{}", now_ms()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let src = tmp.join("mask.png");
        let dst = tmp.join("alpha_mask.png");
        // Write a 2x1 RGBA PNG (left pixel = white 255 -> edit/transparent; right pixel = black 0 -> keep/opaque)
        crate::formats::write_rgba_png(&src, 2, 1, &[255, 255, 255, 255, 0, 0, 0, 255])
            .expect("write test mask");

        convert_white_mask_to_alpha_png(&src, &dst).expect("convert alpha mask");
        let bytes = fs::read(&dst).unwrap();
        assert_eq!(&bytes[..8], PNG_MAGIC);

        // Verify left pixel alpha == 0 (transparent = edit), right pixel alpha == 255 (opaque = preserve)
        let decoded = image::open(&dst).expect("decode alpha mask").to_rgba8();
        assert_eq!(decoded.dimensions(), (2, 1));
        assert_eq!(decoded.get_pixel(0, 0)[3], 0);
        assert_eq!(decoded.get_pixel(1, 0)[3], 255);
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn scenario_multipart_upload_uses_upload_url_and_completes_without_parts_key() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let stop_srv = Arc::clone(&stop);
        let put_received = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let put_srv = Arc::clone(&put_received);
        listener.set_nonblocking(true).unwrap();

        let srv_thread = thread::spawn(move || {
            while !stop_srv.load(std::sync::atomic::Ordering::SeqCst) {
                let mut stream = match listener.accept() {
                    Ok((s, _)) => s,
                    Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(10));
                        continue;
                    }
                    Err(_) => break,
                };
                let _ = stream.set_nonblocking(false);
                let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                let mut buf = vec![0u8; 16384];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                let first = req.lines().next().unwrap_or("");

                if first.starts_with("PUT /s3-part-1") {
                    // Drain any remaining body bytes if split across packets
                    put_srv.store(true, std::sync::atomic::Ordering::SeqCst);
                    let _ = stream.write_all(
                        b"HTTP/1.1 200 OK\r\nETag: \"abc123\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    );
                    continue;
                }

                let body = req.split("\r\n\r\n").nth(1).unwrap_or("");
                let parsed: Value = serde_json::from_str(body.trim()).unwrap_or(Value::Null);
                let method = parsed.get("method").and_then(Value::as_str).unwrap_or("");
                let id = parsed.get("id").and_then(Value::as_u64).unwrap_or(0);

                if method == "notifications/initialized" {
                    let _ = stream.write_all(
                        b"HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    );
                } else if method == "initialize" {
                    let payload = json!({
                        "jsonrpc": "2.0", "id": id,
                        "result": { "protocolVersion": "2025-03-26", "serverInfo": { "name": "ScenarioMock", "version": "1.0" } }
                    })
                    .to_string();
                    let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", payload.len(), payload);
                    let _ = stream.write_all(resp.as_bytes());
                } else if method == "tools/call" {
                    let tname = parsed.pointer("/params/name").and_then(Value::as_str).unwrap_or("");
                    let targs = parsed.pointer("/params/arguments").cloned().unwrap_or(Value::Null);
                    let res_text = if tname == "upload_asset" {
                        json!({
                            "upload_id": "upl_mock_123",
                            "parts": [{
                                "part_number": 1,
                                "upload_url": format!("http://{addr}/s3-part-1?sig=ok"),
                                "content_length": 90000
                            }],
                            "part_size": 6000000
                        })
                        .to_string()
                    } else if tname == "upload_asset_complete" {
                        assert_eq!(targs.get("upload_id").and_then(Value::as_str), Some("upl_mock_123"));
                        assert!(targs.get("parts").is_none(), "upload_asset_complete must not send unknown 'parts' field");
                        json!({ "asset_id": "asset_uploaded_999", "status": "ready" }).to_string()
                    } else {
                        "{}".to_string()
                    };
                    let payload = json!({
                        "jsonrpc": "2.0", "id": id,
                        "result": { "content": [{ "type": "text", "text": res_text }] }
                    })
                    .to_string();
                    let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", payload.len(), payload);
                    let _ = stream.write_all(resp.as_bytes());
                }
            }
        });

        let tmp = std::env::temp_dir().join(format!("neuralchroma-scenario-up-test-{}", now_ms()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let big_png = tmp.join("canvas.png");
        let mut fake_png = PNG_MAGIC.to_vec();
        fake_png.resize(90 * 1024, 0x42);
        fs::write(&big_png, &fake_png).unwrap();

        let srv = McpServerConfig {
            id: "scenario".to_string(),
            name: "Scenario".to_string(),
            provider_hint: "scenario".to_string(),
            transport: "http".to_string(),
            enabled: true,
            command: String::new(),
            args: Vec::new(),
            env: HashMap::new(),
            url: format!("http://{addr}/mcp"),
            headers: HashMap::new(),
            oauth: None,
            timeout_seconds: 15,
            cached_tools: Vec::new(),
            last_connected_ms: None,
            last_server_info: None,
            last_error: None,
        };

        let asset_id = upload_scenario_asset(&tmp, &srv, &big_png, Some("team_1"), Some("proj_1"))
            .expect("scenario multipart upload");
        assert_eq!(asset_id, "asset_uploaded_999");
        assert!(put_received.load(std::sync::atomic::Ordering::SeqCst));

        stop.store(true, std::sync::atomic::Ordering::SeqCst);
        let _ = srv_thread.join();
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn fits_generated_image_to_exact_selection_png_dimensions() {
        let tmp = std::env::temp_dir().join(format!("neuralchroma-fit-png-test-{}", now_ms()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let src = tmp.join("raw_1x1.png");
        let dst = tmp.join("fitted_64x48.png");
        fs::write(&src, base64_decode(SAMPLE_PNG_B64).unwrap()).unwrap();

        fit_image_to_png_dimensions(&src, &dst, 64, 48).expect("fit image to 64x48 PNG");
        let bytes = fs::read(&dst).unwrap();
        assert_eq!(&bytes[..8], PNG_MAGIC);
        let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        assert_eq!((w, h), (64, 48));
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn keychain_scrubs_secrets_from_json_and_roundtrips_cleanly() {
        let tmp = std::env::temp_dir().join(format!("neuralchroma-keychain-test-{}", now_ms()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let mut headers = HashMap::new();
        headers.insert("Authorization".into(), "Key fal_super_secret_12345".into());
        headers.insert("X-Custom-Label".into(), "public-tag".into());

        let srv = McpServerConfig {
            id: "fal-kc".into(),
            name: "fal.ai".into(),
            provider_hint: "fal".into(),
            transport: "http".into(),
            enabled: true,
            command: String::new(),
            args: Vec::new(),
            env: HashMap::new(),
            url: "https://mcp.fal.ai/mcp-relay".into(),
            headers,
            oauth: Some(McpOAuthState {
                access_token: Some("oauth_access_xyz987".into()),
                refresh_token: Some("oauth_refresh_abc654".into()),
                expires_at_ms: Some(9_999_999_999_999),
                token_endpoint: Some("https://mcp.fal.ai/token".into()),
                client_id: Some("client_pub".into()),
                client_secret: Some("client_secret_999".into()),
                scope: Some("read write".into()),
            }),
            timeout_seconds: 120,
            cached_tools: Vec::new(),
            last_connected_ms: None,
            last_server_info: None,
            last_error: None,
        };

        save_mcp_servers(&tmp, &[srv]).expect("save with keychain");
        let on_disk = fs::read_to_string(store_path(&tmp)).expect("read json");
        assert!(!on_disk.contains("fal_super_secret_12345"), "API key leaked to disk!");
        assert!(!on_disk.contains("oauth_access_xyz987"), "OAuth access token leaked to disk!");
        assert!(!on_disk.contains("oauth_refresh_abc654"), "OAuth refresh token leaked to disk!");
        assert!(!on_disk.contains("client_secret_999"), "OAuth client secret leaked to disk!");
        assert!(on_disk.contains(KEYCHAIN_SENTINEL), "sentinel missing");
        assert!(on_disk.contains("public-tag"), "non-secret header lost");

        let loaded = load_mcp_servers(&tmp);
        assert_eq!(loaded.len(), 1);
        assert_eq!(
            loaded[0].headers.get("Authorization").map(String::as_str),
            Some("Key fal_super_secret_12345")
        );
        let oa = loaded[0].oauth.as_ref().expect("oauth hydrated");
        assert_eq!(oa.access_token.as_deref(), Some("oauth_access_xyz987"));
        assert_eq!(oa.refresh_token.as_deref(), Some("oauth_refresh_abc654"));
        assert_eq!(oa.client_secret.as_deref(), Some("client_secret_999"));

        delete_mcp_server(&tmp, "fal-kc").expect("delete server");
        assert!(keychain_read_secret(&tmp, "fal-kc").is_none());
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn auto_caps_oversized_4k_canvas_upload_payload() {
        let tmp = std::env::temp_dir().join(format!("neuralchroma-cap-upload-{}", now_ms()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        // Opaque 3200x1600 image -> auto-resized to <=2048px and encoded as compact JPEG data-URI
        let opaque_path = tmp.join("big_opaque.png");
        let img = image::RgbaImage::from_pixel(3200, 1600, image::Rgba([40, 120, 210, 255]));
        img.save(&opaque_path).expect("save 3200x1600 png");

        let uri = encode_bound_image_for_mcp(&opaque_path, false, true).expect("encode opaque");
        assert!(uri.starts_with("data:image/jpeg;base64,"), "expected jpeg data URI for oversized opaque image");
        let b64 = uri.strip_prefix("data:image/jpeg;base64,").unwrap();
        let decoded = image::load_from_memory(&base64_decode(b64).unwrap()).unwrap();
        assert!(decoded.width() <= 2048 && decoded.height() <= 2048);
        assert_eq!((decoded.width(), decoded.height()), (2048, 1024));

        // Transparent 2400x1200 image -> auto-resized to <=2048px and keeps lossless PNG alpha!
        let alpha_path = tmp.join("big_alpha.png");
        let mut aimg = image::RgbaImage::from_pixel(2400, 1200, image::Rgba([200, 50, 90, 255]));
        aimg.put_pixel(10, 10, image::Rgba([0, 0, 0, 0]));
        aimg.save(&alpha_path).expect("save alpha png");

        let auri = encode_bound_image_for_mcp(&alpha_path, false, true).expect("encode alpha");
        assert!(auri.starts_with("data:image/png;base64,"), "expected png data URI for transparent image");
        let ab64 = auri.strip_prefix("data:image/png;base64,").unwrap();
        let adec = image::load_from_memory(&base64_decode(ab64).unwrap()).unwrap();
        assert_eq!((adec.width(), adec.height()), (2048, 1024));

        let _ = fs::remove_dir_all(&tmp);
    }
}
