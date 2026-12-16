mod prefs;
mod worker;

use prefs::{load_prefs, save_prefs, WorkspacePrefs};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::ipc::Response;
use tauri::{AppHandle, Manager, State};
use worker::{
    default_fixtures, is_allowed_json_command, pack_tile_response, validate_command_arguments,
    validate_thumbnail_request, validate_tile_rect, DefaultFixtures, HostError, WorkerHost,
    WorkerStatus,
};

struct AppState {
    worker: Mutex<WorkerHost>,
}

fn resolve_config_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("gimp-next-config"))
}

#[tauri::command]
fn get_workspace_prefs(app: AppHandle) -> WorkspacePrefs {
    load_prefs(&resolve_config_dir(&app))
}

#[tauri::command]
fn save_workspace_prefs(app: AppHandle, prefs: WorkspacePrefs) -> Result<WorkspacePrefs, String> {
    save_prefs(&resolve_config_dir(&app), prefs)
}

#[tauri::command]
fn worker_status(state: State<'_, AppState>) -> Result<WorkerStatus, String> {
    let mut host = state
        .worker
        .lock()
        .map_err(|_| "Worker host lock poisoned".to_string())?;
    Ok(host.status())
}

#[tauri::command]
fn worker_restart(state: State<'_, AppState>) -> Result<WorkerStatus, String> {
    let mut host = state
        .worker
        .lock()
        .map_err(|_| "Worker host lock poisoned".to_string())?;
    host.restart()
        .map_err(|e| format!("{}: {}", e.code, e.message))
}

#[tauri::command]
fn get_default_fixtures() -> DefaultFixtures {
    default_fixtures()
}

#[tauri::command]
fn doc_command(
    state: State<'_, AppState>,
    command: String,
    document: Option<String>,
    incarnation: Option<u64>,
    base_revision: Option<i64>,
    arguments: Option<Value>,
) -> Value {
    if !is_allowed_json_command(&command) {
        return HostError::new(
            "UNSUPPORTED_OPERATION",
            format!("Disallowed command '{command}'"),
        )
        .to_envelope_json("host");
    }

    let args = arguments.unwrap_or_else(|| json!({}));
    if let Err(err) = validate_command_arguments(&command, &args) {
        return err.to_envelope_json("host");
    }

    let mut host = match state.worker.lock() {
        Ok(guard) => guard,
        Err(_) => {
            return HostError::new("FAILED", "Worker host lock poisoned").to_envelope_json("host");
        }
    };

    match host.request(
        &command,
        document.as_deref(),
        incarnation,
        base_revision,
        args,
    ) {
        Ok((resp, _bin, _host_ms)) => resp,
        Err(err) => err.to_envelope_json("host"),
    }
}

#[tauri::command]
fn projection_tile(
    state: State<'_, AppState>,
    document: String,
    incarnation: u64,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    scale: Option<f64>,
) -> Result<Response, String> {
    let resolved_scale = scale.unwrap_or(1.0);
    validate_tile_rect(width, height, resolved_scale)
        .map_err(|e| serde_json::to_string(&e.to_envelope_json("host")).unwrap_or(e.message))?;

    let mut host = state
        .worker
        .lock()
        .map_err(|_| "Worker host lock poisoned".to_string())?;

    let (resp, pixels, host_ms) = host
        .request(
            "projection.readRect",
            Some(&document),
            Some(incarnation),
            None,
            json!({
                "x": x,
                "y": y,
                "width": width,
                "height": height,
                "scale": resolved_scale
            }),
        )
        .map_err(|e| serde_json::to_string(&e.to_envelope_json("host")).unwrap_or(e.message))?;

    if resp.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err(serde_json::to_string(&resp)
            .unwrap_or_else(|_| "Worker projection.readRect failed".to_string()));
    }

    let worker_ms = resp.get("workerMs").and_then(Value::as_f64).unwrap_or(0.0);
    let data = resp.get("data").cloned().unwrap_or_else(|| json!({}));

    let packed = pack_tile_response(data, worker_ms, host_ms, &pixels)
        .map_err(|e| serde_json::to_string(&e.to_envelope_json("host")).unwrap_or(e.message))?;

    Ok(Response::new(packed))
}

#[tauri::command]
fn layer_thumbnail(
    state: State<'_, AppState>,
    document: String,
    incarnation: u64,
    layer_id: String,
    component: String,
    max_size: Option<i32>,
) -> Result<Response, String> {
    let size = max_size.unwrap_or(56);
    validate_thumbnail_request(&component, size)
        .map_err(|e| serde_json::to_string(&e.to_envelope_json("host")).unwrap_or(e.message))?;

    let mut host = state
        .worker
        .lock()
        .map_err(|_| "Worker host lock poisoned".to_string())?;

    let (resp, pixels, host_ms) = host
        .request(
            "layer.thumbnail",
            Some(&document),
            Some(incarnation),
            None,
            json!({
                "layerId": layer_id,
                "component": component,
                "maxSize": size
            }),
        )
        .map_err(|e| serde_json::to_string(&e.to_envelope_json("host")).unwrap_or(e.message))?;

    if resp.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err(serde_json::to_string(&resp)
            .unwrap_or_else(|_| "Worker layer.thumbnail failed".to_string()));
    }

    let worker_ms = resp.get("workerMs").and_then(Value::as_f64).unwrap_or(0.0);
    let data = resp.get("data").cloned().unwrap_or_else(|| json!({}));

    let packed = pack_tile_response(data, worker_ms, host_ms, &pixels)
        .map_err(|e| serde_json::to_string(&e.to_envelope_json("host")).unwrap_or(e.message))?;

    Ok(Response::new(packed))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            worker: Mutex::new(WorkerHost::new()),
        })
        .invoke_handler(tauri::generate_handler![
            get_workspace_prefs,
            save_workspace_prefs,
            worker_status,
            worker_restart,
            get_default_fixtures,
            doc_command,
            projection_tile,
            layer_thumbnail
        ])
        .run(tauri::generate_context!())
        .expect("error while running GIMP-next Tauri application");
}
