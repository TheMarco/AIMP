mod prefs;
mod recipes;
mod recovery;
mod worker;

use prefs::{load_prefs, save_prefs, WorkspacePrefs};
use recipes::{delete_recipe, load_recipes, portable_recipe_json, upsert_recipe, ExportRecipe};
use recovery::{
    discard_doc, list_recoverable, next_checkpoint_path, record_checkpoint, RecoveryEntry,
};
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
fn recipes_list(app: AppHandle) -> Vec<ExportRecipe> {
    load_recipes(&resolve_config_dir(&app))
}

#[tauri::command]
fn recipes_upsert(app: AppHandle, recipe: ExportRecipe) -> Result<Vec<ExportRecipe>, String> {
    upsert_recipe(&resolve_config_dir(&app), recipe)
}

#[tauri::command]
fn recipes_delete(app: AppHandle, recipe_id: String) -> Result<Vec<ExportRecipe>, String> {
    delete_recipe(&resolve_config_dir(&app), &recipe_id)
}

#[tauri::command]
fn recipes_portable_json(recipe: ExportRecipe) -> Value {
    portable_recipe_json(&recipe)
}

#[tauri::command]
fn recovery_list(app: AppHandle) -> Vec<RecoveryEntry> {
    list_recoverable(&resolve_config_dir(&app))
}

#[tauri::command]
fn recovery_discard(app: AppHandle, doc_key: String) -> Result<(), String> {
    discard_doc(&resolve_config_dir(&app), &doc_key)
}

#[tauri::command]
fn recovery_checkpoint(
    app: AppHandle,
    state: State<'_, AppState>,
    document: String,
    incarnation: u64,
    doc_key: String,
    display_name: String,
    source_path: String,
    revision: u64,
    width: u32,
    height: u32,
) -> Result<RecoveryEntry, String> {
    let config_dir = resolve_config_dir(&app);
    let existing = list_recoverable(&config_dir);
    let next_gen = existing
        .iter()
        .find(|e| e.doc_key == doc_key)
        .map(|e| e.generation)
        .unwrap_or(0);
    let cp_path = next_checkpoint_path(&config_dir, &doc_key, next_gen)?;

    let mut host = state
        .worker
        .lock()
        .map_err(|_| "Worker host lock poisoned".to_string())?;
    let (resp, _, _) = host
        .request(
            "document.saveCopy",
            Some(&document),
            Some(incarnation),
            None,
            json!({ "destPath": cp_path.display().to_string() }),
        )
        .map_err(|e| format!("{}: {}", e.code, e.message))?;

    if resp.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err(resp
            .pointer("/error/message")
            .and_then(Value::as_str)
            .unwrap_or("Recovery checkpoint save failed")
            .to_string());
    }

    record_checkpoint(
        &config_dir,
        doc_key,
        display_name,
        source_path,
        revision,
        width,
        height,
        &cp_path,
    )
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
fn get_diagnostics_report(app: AppHandle, state: State<'_, AppState>) -> Result<Value, String> {
    let config_dir = resolve_config_dir(&app);
    let recoverable = list_recoverable(&config_dir);
    let mut host = state
        .worker
        .lock()
        .map_err(|_| "Worker host lock poisoned".to_string())?;
    let status = host.status();
    Ok(json!({
        "appName": "GIMP-next Desktop (M4 Public Alpha)",
        "appVersion": env!("CARGO_PKG_VERSION"),
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "configDir": config_dir.display().to_string(),
        "recoverableCount": recoverable.len(),
        "worker": status,
    }))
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
            recipes_list,
            recipes_upsert,
            recipes_delete,
            recipes_portable_json,
            recovery_list,
            recovery_discard,
            recovery_checkpoint,
            worker_status,
            worker_restart,
            get_default_fixtures,
            get_diagnostics_report,
            doc_command,
            projection_tile,
            layer_thumbnail
        ])
        .run(tauri::generate_context!())
        .expect("error while running GIMP-next Tauri application");
}

#[cfg(test)]
mod m3_recovery_rehearsal {
    use super::*;
    use std::fs;
    use worker::{default_fixtures, locate_worker_binary};

    #[test]
    fn recovery_rehearsal_survives_sigkill_without_touching_original() {
        let bin = locate_worker_binary().expect("gimp-next-worker must be built");
        assert!(bin.is_file());
        let fixtures = default_fixtures();
        let orig_bytes = fs::read(&fixtures.f0_path).expect("read original f0.xcf");
        let orig_sha = recovery::sha256_hex(&orig_bytes);

        let cfg_dir = std::env::temp_dir().join("gimp-next-m3-recovery-rehearsal");
        let _ = fs::remove_dir_all(&cfg_dir);

        let mut host = WorkerHost::new();
        host.restart().expect("spawn worker #1");

        // 1. Open F0 and apply a real edit (rename Subject -> SubjectEdited)
        let (opened, _, _) = host
            .request(
                "document.open",
                None,
                None,
                None,
                json!({ "path": fixtures.f0_path }),
            )
            .expect("open f0");
        let doc_id = opened["data"]["snapshot"]["document"]
            .as_str()
            .unwrap()
            .to_string();
        let inc = opened["data"]["snapshot"]["incarnation"].as_u64().unwrap();
        let subj_id = opened["data"]["snapshot"]["layers"]
            .as_array()
            .unwrap()
            .iter()
            .find(|l| l["name"] == "Subject")
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();

        let (renamed, _, _) = host
            .request(
                "layer.rename",
                Some(&doc_id),
                Some(inc),
                None,
                json!({ "layerId": subj_id, "name": "RecoveredSubject" }),
            )
            .expect("rename");
        assert_eq!(renamed["ok"], true);
        let rev = renamed["data"]["snapshot"]["revision"].as_u64().unwrap();

        // 2. Write verified recovery checkpoint into private recovery storage
        let cp_path = next_checkpoint_path(&cfg_dir, "f0-rehearsal", 0).expect("cp path");
        let (saved, _, _) = host
            .request(
                "document.saveCopy",
                Some(&doc_id),
                Some(inc),
                None,
                json!({ "destPath": cp_path.display().to_string() }),
            )
            .expect("save recovery checkpoint");
        assert_eq!(saved["ok"], true);

        let rec = record_checkpoint(
            &cfg_dir,
            "f0-rehearsal".into(),
            "f0.xcf".into(),
            fixtures.f0_path.clone(),
            rev,
            1024,
            768,
            &cp_path,
        )
        .expect("record manifest");
        assert_eq!(rec.revision, rev);

        // 3. Abrupt crash (shutdown / restart fresh worker)
        host.shutdown();
        host.restart().expect("spawn worker #2 after crash");

        // 4. Discover recoverable snapshot on startup, reopen recovered copy, verify edit survived
        let found = list_recoverable(&cfg_dir);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].doc_key, "f0-rehearsal");

        let (reopened, _, _) = host
            .request(
                "document.open",
                None,
                None,
                None,
                json!({ "path": found[0].checkpoint_path }),
            )
            .expect("open recovered copy");
        assert_eq!(reopened["ok"], true);
        let has_recovered_layer = reopened["data"]["snapshot"]["layers"]
            .as_array()
            .unwrap()
            .iter()
            .any(|l| l["name"] == "RecoveredSubject");
        assert!(has_recovered_layer, "recovered copy missing edited layer");

        // 5. Confirm original f0.xcf remained byte-identical throughout
        let after_sha = recovery::sha256_hex(&fs::read(&fixtures.f0_path).unwrap());
        assert_eq!(orig_sha, after_sha);

        discard_doc(&cfg_dir, "f0-rehearsal").expect("discard");
        assert!(list_recoverable(&cfg_dir).is_empty());
        host.shutdown();
        let _ = fs::remove_dir_all(&cfg_dir);
    }

    #[test]
    fn m3_host_w1_live_text_selection_and_export_roundtrip() {
        let work_dir = std::env::temp_dir().join("gimp-next-m3-host-w1");
        let _ = fs::remove_dir_all(&work_dir);
        fs::create_dir_all(&work_dir).expect("create work dir");

        let mut host = WorkerHost::new();
        host.restart().expect("spawn worker");

        // Create document, draw selection, mask background, create & edit live text, resize + DPI, export PNG & JPEG, re-import PNG
        let (created, _, _) = host
            .request(
                "document.create",
                None,
                None,
                None,
                json!({
                    "name": "W1HostTest",
                    "width": 320,
                    "height": 240,
                    "background": "white",
                    "resolutionX": 300.0,
                    "resolutionY": 300.0
                }),
            )
            .expect("create doc");
        assert_eq!(created["ok"], true, "create failed: {created}");
        let doc_id = created["data"]["snapshot"]["document"]
            .as_str()
            .unwrap()
            .to_string();
        let inc = created["data"]["snapshot"]["incarnation"].as_u64().unwrap();
        let base_layer_id = created["data"]["snapshot"]["layers"][0]["id"]
            .as_str()
            .unwrap()
            .to_string();

        let (sel, _, _) = host
            .request(
                "select.rect",
                Some(&doc_id),
                Some(inc),
                None,
                json!({ "x": 0, "y": 0, "width": 80, "height": 240, "mode": "replace" }),
            )
            .expect("select.rect");
        assert_eq!(sel["ok"], true);
        assert_eq!(sel["data"]["snapshot"]["selection"]["empty"], false);

        let (masked, _, _) = host
            .request(
                "select.maskBackground",
                Some(&doc_id),
                Some(inc),
                None,
                json!({ "layerId": base_layer_id }),
            )
            .expect("select.maskBackground");
        assert_eq!(masked["ok"], true, "maskBackground failed: {masked}");
        assert_eq!(masked["data"]["snapshot"]["selection"]["empty"], true);
        assert_eq!(masked["data"]["snapshot"]["layers"][0]["hasMask"], true);

        let (txt, _, _) = host
            .request(
                "text.create",
                Some(&doc_id),
                Some(inc),
                None,
                json!({ "content": "Host Title", "fontSize": 32.0, "colorHex": "#112233", "x": 20, "y": 24 }),
            )
            .expect("text.create");
        assert_eq!(txt["ok"], true, "text.create failed: {txt}");
        let text_id = txt["data"]["layerId"].as_str().unwrap().to_string();

        let (upd, _, _) = host
            .request(
                "text.update",
                Some(&doc_id),
                Some(inc),
                None,
                json!({ "layerId": text_id, "content": "Updated Title", "fontSize": 36.0 }),
            )
            .expect("text.update");
        assert_eq!(upd["ok"], true, "text.update failed: {upd}");
        assert_eq!(upd["data"]["snapshot"]["layers"][0]["text"]["content"], "Updated Title");

        let (resized, _, _) = host
            .request(
                "image.resizeCanvas",
                Some(&doc_id),
                Some(inc),
                None,
                json!({ "width": 400, "height": 300 }),
            )
            .expect("image.resizeCanvas");
        assert_eq!(resized["ok"], true);
        assert_eq!(resized["data"]["snapshot"]["width"], 400);

        let (res, _, _) = host
            .request(
                "image.setResolution",
                Some(&doc_id),
                Some(inc),
                None,
                json!({ "resolutionX": 150.0, "resolutionY": 150.0 }),
            )
            .expect("image.setResolution");
        assert_eq!(res["ok"], true);
        assert_eq!(res["data"]["snapshot"]["resolutionX"], 150.0);

        let png_path = work_dir.join("out.png");
        let (exp_png, _, _) = host
            .request(
                "document.exportImage",
                Some(&doc_id),
                Some(inc),
                None,
                json!({ "destPath": png_path.display().to_string(), "format": "png", "bitDepth": 8 }),
            )
            .expect("export png");
        assert_eq!(exp_png["ok"], true, "export png failed: {exp_png}");
        assert_eq!(exp_png["data"]["hasAlpha"], true);
        assert!(png_path.is_file());

        let jpg_path = work_dir.join("out.jpg");
        let (exp_jpg, _, _) = host
            .request(
                "document.exportImage",
                Some(&doc_id),
                Some(inc),
                None,
                json!({ "destPath": jpg_path.display().to_string(), "format": "jpeg", "quality": 90, "matteHex": "#204060" }),
            )
            .expect("export jpg");
        assert_eq!(exp_jpg["ok"], true, "export jpg failed: {exp_jpg}");
        assert_eq!(exp_jpg["data"]["hasAlpha"], false);
        assert!(jpg_path.is_file());

        // Re-import exported PNG via document.importImage
        let (imp, _, _) = host
            .request(
                "document.importImage",
                None,
                None,
                None,
                json!({ "path": png_path.display().to_string() }),
            )
            .expect("import png");
        assert_eq!(imp["ok"], true, "import png failed: {imp}");
        assert_eq!(imp["data"]["snapshot"]["imported"], true);
        assert_eq!(imp["data"]["snapshot"]["width"], 400);
        assert_eq!(imp["data"]["snapshot"]["height"], 300);

        host.shutdown();
        let _ = fs::remove_dir_all(&work_dir);
    }

    #[test]
    fn m4_host_alpha_tools_effects_and_protected_save() {
        let fixtures = default_fixtures();
        let mut host = WorkerHost::new();
        host.restart().expect("spawn worker");

        // 1. A13 + W6: Open f0-missing-op.xcf -> protectedOpen == true -> document.save blocked with PROTECTED_DOCUMENT
        let (prot, _, _) = host
            .request(
                "document.open",
                None,
                None,
                None,
                json!({ "path": fixtures.f0_missing_op_path }),
            )
            .expect("open missing-op");
        assert_eq!(prot["ok"], true);
        let pdoc = prot["data"]["snapshot"]["document"].as_str().unwrap().to_string();
        let pinc = prot["data"]["snapshot"]["incarnation"].as_u64().unwrap();
        assert_eq!(prot["data"]["snapshot"]["compatibility"]["protectedOpen"], true);
        assert_eq!(prot["data"]["snapshot"]["compatibility"]["canDisplayFaithfully"], false);

        let (save_rej, _, _) = host
            .request("document.save", Some(&pdoc), Some(pinc), None, json!({}))
            .expect("blocked save");
        assert_eq!(save_rej["ok"], false);
        assert_eq!(save_rej["error"]["code"], "PROTECTED_DOCUMENT");

        let _ = host.request("document.close", Some(&pdoc), Some(pinc), None, json!({}));

        // 2. Create opaque doc -> sample -> crop -> live exposure -> eraser NO_ALPHA_CHANNEL -> addAlpha -> eraser succeeds
        let (created, _, _) = host
            .request(
                "document.create",
                None,
                None,
                None,
                json!({ "name": "M4Host", "width": 200, "height": 160, "background": "#2060c0" }),
            )
            .expect("create");
        assert_eq!(created["ok"], true);
        let doc_id = created["data"]["snapshot"]["document"].as_str().unwrap().to_string();
        let inc = created["data"]["snapshot"]["incarnation"].as_u64().unwrap();
        let layer_id = created["data"]["snapshot"]["layers"][0]["id"].as_str().unwrap().to_string();

        let (sample, _, _) = host
            .request(
                "color.sample",
                Some(&doc_id),
                Some(inc),
                None,
                json!({ "x": 50, "y": 50, "scope": "merged", "radius": 1 }),
            )
            .expect("color.sample");
        assert_eq!(sample["ok"], true, "color.sample failed: {sample}");
        assert_eq!(sample["data"]["srgbHex"], "#2060c0");

        let (cropped, _, _) = host
            .request(
                "image.crop",
                Some(&doc_id),
                Some(inc),
                None,
                json!({ "x": 20, "y": 20, "width": 120, "height": 100, "deletePixels": false }),
            )
            .expect("crop");
        assert_eq!(cropped["ok"], true, "crop failed: {cropped}");
        assert_eq!(cropped["data"]["snapshot"]["width"], 120);
        assert_eq!(cropped["data"]["snapshot"]["height"], 100);

        let (prev, _, _) = host
            .request(
                "filter.previewBegin",
                Some(&doc_id),
                Some(inc),
                None,
                json!({
                    "layerId": layer_id,
                    "operation": "gegl:exposure",
                    "name": "Exposure",
                    "properties": { "exposure": 0.75, "blackLevel": 0.0 }
                }),
            )
            .expect("exposure preview");
        assert_eq!(prev["ok"], true, "exposure preview failed: {prev}");
        let pid = prev["data"]["previewId"].as_str().unwrap().to_string();
        let (committed, _, _) = host
            .request(
                "filter.commitLive",
                Some(&doc_id),
                Some(inc),
                None,
                json!({ "previewId": pid }),
            )
            .expect("commit exposure");
        assert_eq!(committed["ok"], true);
        assert_eq!(
            committed["data"]["snapshot"]["layers"][0]["filters"][0]["operation"],
            "gegl:exposure"
        );

        let (add_a, _, _) = host
            .request(
                "layer.addAlpha",
                Some(&doc_id),
                Some(inc),
                None,
                json!({ "layerId": layer_id }),
            )
            .expect("addAlpha");
        assert_eq!(add_a["ok"], true);

        let (er_begin, _, _) = host
            .request(
                "paint.begin",
                Some(&doc_id),
                Some(inc),
                None,
                json!({
                    "tool": "eraser",
                    "layerId": layer_id,
                    "component": "layer",
                    "brushSize": 16,
                    "hardness": 1.0,
                    "pressureToOpacity": false,
                    "coords": { "x": 40, "y": 40, "pressure": 1.0 }
                }),
            )
            .expect("eraser begin");
        assert_eq!(er_begin["ok"], true, "eraser failed: {er_begin}");
        let sid = er_begin["data"]["strokeId"].as_str().unwrap().to_string();
        let (er_commit, _, _) = host
            .request("paint.commit", Some(&doc_id), Some(inc), None, json!({ "strokeId": sid }))
            .expect("eraser commit");
        assert_eq!(er_commit["ok"], true);

        host.shutdown();
    }

    #[test]
    fn m5_host_curves_recipes_linked_and_paths() {
        let work_dir = std::env::temp_dir().join("gimp-next-m5-host-e2e");
        let _ = fs::remove_dir_all(&work_dir);
        fs::create_dir_all(&work_dir).expect("mkdir");

        let mut host = WorkerHost::new();
        host.restart().expect("spawn worker");

        let (created, _, _) = host
            .request(
                "document.create",
                None,
                None,
                None,
                json!({ "name": "M5Host", "width": 64, "height": 64, "background": "#4080c0", "precision": "u16-non-linear" }),
            )
            .expect("create");
        assert_eq!(created["ok"], true);
        let doc_id = created["data"]["snapshot"]["document"].as_str().unwrap().to_string();
        let inc = created["data"]["snapshot"]["incarnation"].as_u64().unwrap();
        let layer_id = created["data"]["snapshot"]["layers"][0]["id"].as_str().unwrap().to_string();

        // 1. Histogram + Live Curves (W2)
        let (hist, _, _) = host
            .request(
                "image.histogram",
                Some(&doc_id),
                Some(inc),
                None,
                json!({ "scope": "merged", "bins": 64 }),
            )
            .expect("histogram");
        assert_eq!(hist["ok"], true, "histogram failed: {hist}");
        assert_eq!(hist["data"]["bins"], 64);

        let (c_prev, _, _) = host
            .request(
                "filter.previewBegin",
                Some(&doc_id),
                Some(inc),
                None,
                json!({
                    "layerId": layer_id,
                    "operation": "gimp:curves",
                    "name": "Curves",
                    "properties": { "channel": "value", "points": [[0.0, 0.0], [0.5, 0.7], [1.0, 1.0]] }
                }),
            )
            .expect("curves preview");
        assert_eq!(c_prev["ok"], true, "curves preview failed: {c_prev}");
        let c_pid = c_prev["data"]["previewId"].as_str().unwrap().to_string();
        let (c_commit, _, _) = host
            .request("filter.commitLive", Some(&doc_id), Some(inc), None, json!({ "previewId": c_pid }))
            .expect("curves commit");
        assert_eq!(c_commit["ok"], true);
        assert_eq!(c_commit["data"]["snapshot"]["layers"][0]["filters"][0]["operation"], "gimp:curves");

        // 2. Export 16-bit TIFF + Export Recipe (W3/A06)
        let tiff_path = work_dir.join("out16.tiff");
        let (exp_tif, _, _) = host
            .request(
                "document.exportImage",
                Some(&doc_id),
                Some(inc),
                None,
                json!({ "destPath": tiff_path.display().to_string(), "format": "tiff", "bitDepth": 16 }),
            )
            .expect("export tiff");
        assert_eq!(exp_tif["ok"], true, "export tiff failed: {exp_tif}");
        assert!(tiff_path.is_file());

        let out1 = work_dir.join("r1.png");
        let out2 = work_dir.join("r2.png");
        let (rec_ok, _, _) = host
            .request(
                "export.recipeRun",
                Some(&doc_id),
                Some(inc),
                None,
                json!({
                    "source": { "kind": "layer", "layerId": layer_id },
                    "bounds": { "mode": "fixed", "x": 0, "y": 0, "width": 32, "height": 32 },
                    "sampling": "nearest",
                    "outputs": [
                        { "scale": 1.0, "destPath": out1.display().to_string(), "format": "png" },
                        { "scale": 2.0, "destPath": out2.display().to_string(), "format": "png" }
                    ]
                }),
            )
            .expect("recipeRun");
        assert_eq!(rec_ok["ok"], true, "recipeRun failed: {rec_ok}");
        assert!(out1.is_file() && out2.is_file());

        // Missing target must fail with MISSING_TARGET (A06)
        let (rec_miss, _, _) = host
            .request(
                "export.recipeRun",
                Some(&doc_id),
                Some(inc),
                None,
                json!({
                    "source": { "kind": "group", "layerId": "layer-99999" },
                    "outputs": [
                        { "scale": 1.0, "destPath": work_dir.join("never.png").display().to_string(), "format": "png" }
                    ]
                }),
            )
            .expect("missing recipeRun");
        assert_eq!(rec_miss["ok"], false);
        assert_eq!(rec_miss["error"]["code"], "MISSING_TARGET");

        // 3. Retained Link Layer (A04) + Vector Path
        let (placed, _, _) = host
            .request(
                "layer.placeLinked",
                Some(&doc_id),
                Some(inc),
                None,
                json!({ "path": out1.display().to_string(), "name": "LinkedAsset", "x": 4, "y": 4 }),
            )
            .expect("placeLinked");
        assert_eq!(placed["ok"], true, "placeLinked failed: {placed}");
        let link_id = placed["data"]["layerId"].as_str().unwrap().to_string();
        let (scaled, _, _) = host
            .request(
                "layer.setTransform",
                Some(&doc_id),
                Some(inc),
                None,
                json!({ "layerId": link_id, "scaleX": 0.2, "scaleY": 0.2 }),
            )
            .expect("setTransform");
        assert_eq!(scaled["ok"], true);

        let (pth, _, _) = host
            .request(
                "path.create",
                Some(&doc_id),
                Some(inc),
                None,
                json!({
                    "name": "Box",
                    "points": [{ "x": 8, "y": 8 }, { "x": 48, "y": 8 }, { "x": 48, "y": 48 }],
                    "closed": true
                }),
            )
            .expect("path.create");
        assert_eq!(pth["ok"], true, "path.create failed: {pth}");
        let pid = pth["data"]["pathId"].as_str().unwrap().to_string();
        let (p2s, _, _) = host
            .request("path.toSelection", Some(&doc_id), Some(inc), None, json!({ "pathId": pid }))
            .expect("path.toSelection");
        assert_eq!(p2s["ok"], true);
        assert_eq!(p2s["data"]["snapshot"]["selection"]["empty"], false);

        host.shutdown();
        let _ = fs::remove_dir_all(&work_dir);
    }
}
