use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_GENERATIONS: usize = 2;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryEntry {
    pub doc_key: String,
    pub display_name: String,
    pub source_path: String,
    pub revision: u64,
    pub width: u32,
    pub height: u32,
    pub saved_at_ms: u64,
    pub generation: u64,
    pub checkpoint_path: String,
    pub sha256: String,
    #[serde(default)]
    pub source_saved_at_ms: Option<u64>,
    #[serde(default)]
    pub source_sha256: Option<String>,
    #[serde(default)]
    pub source_exists: bool,
    #[serde(default)]
    pub source_current_mtime_ms: Option<u64>,
    #[serde(default)]
    pub source_changed_externally: bool,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecoveryManifest {
    schema: u32,
    entries: Vec<RecoveryEntry>,
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn recovery_root(config_dir: &Path) -> PathBuf {
    config_dir.join("recovery")
}

fn manifest_path(root: &Path) -> PathBuf {
    root.join("manifest.json")
}

pub fn sanitize_key(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len().min(48));
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch);
        } else {
            out.push('_');
        }
        if out.len() >= 48 {
            break;
        }
    }
    if out.is_empty() {
        "doc".to_string()
    } else {
        out
    }
}

pub fn next_checkpoint_path(config_dir: &Path, doc_key: &str, generation: u64) -> Result<PathBuf, String> {
    let root = recovery_root(config_dir);
    fs::create_dir_all(&root).map_err(|e| format!("Cannot create recovery dir: {e}"))?;
    let safe = sanitize_key(doc_key);
    let slot = (generation % (MAX_GENERATIONS as u64)) + 1;
    Ok(root.join(format!("{safe}-gen{slot}.xcf")))
}

fn load_manifest_raw(root: &Path) -> RecoveryManifest {
    let path = manifest_path(root);
    let Ok(bytes) = fs::read(&path) else {
        return RecoveryManifest {
            schema: 1,
            entries: Vec::new(),
        };
    };
    serde_json::from_slice::<RecoveryManifest>(&bytes).unwrap_or(RecoveryManifest {
        schema: 1,
        entries: Vec::new(),
    })
}

fn save_manifest_atomic(root: &Path, manifest: &RecoveryManifest) -> Result<(), String> {
    fs::create_dir_all(root).map_err(|e| format!("Cannot create recovery dir: {e}"))?;
    let tmp = root.join("manifest.json.tmp");
    let dst = manifest_path(root);
    let bytes = serde_json::to_vec_pretty(manifest)
        .map_err(|e| format!("Cannot serialize recovery manifest: {e}"))?;
    fs::write(&tmp, bytes).map_err(|e| format!("Cannot write recovery manifest: {e}"))?;
    fs::rename(&tmp, &dst).map_err(|e| format!("Cannot commit recovery manifest: {e}"))?;
    Ok(())
}

fn verify_xcf_checksum(path: &Path, expected_sha256: &str) -> bool {
    let Ok(bytes) = fs::read(path) else {
        return false;
    };
    if !bytes.starts_with(b"gimp xcf") {
        return false;
    }
    sha256_hex(&bytes) == expected_sha256
}

fn quarantine_file(root: &Path, file_path: &Path) {
    if !file_path.exists() {
        return;
    }
    let qdir = root.join("quarantine");
    let _ = fs::create_dir_all(&qdir);
    if let Some(name) = file_path.file_name() {
        let _ = fs::rename(file_path, qdir.join(name));
    }
}

fn file_mtime_ms(path: &Path) -> Option<u64> {
    fs::metadata(path)
        .ok()?
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|d| d.as_millis() as u64)
}

fn file_fingerprint(path: &Path) -> (Option<u64>, Option<String>) {
    if !path.is_file() {
        return (None, None);
    }
    let mtime = file_mtime_ms(path);
    let sha = fs::read(path).ok().map(|b| sha256_hex(&b));
    (mtime, sha)
}

fn refresh_source_status(entry: &mut RecoveryEntry) {
    if entry.source_path.is_empty() {
        entry.source_exists = false;
        entry.source_current_mtime_ms = None;
        entry.source_changed_externally = false;
        return;
    }
    let src = Path::new(&entry.source_path);
    if !src.is_file() {
        entry.source_exists = false;
        entry.source_current_mtime_ms = None;
        entry.source_changed_externally = false;
        return;
    }
    entry.source_exists = true;
    let (cur_mtime, cur_sha) = file_fingerprint(src);
    entry.source_current_mtime_ms = cur_mtime;
    entry.source_changed_externally = match (&entry.source_sha256, &cur_sha) {
        (Some(orig), Some(now)) => orig != now,
        _ => match (entry.source_saved_at_ms, cur_mtime) {
            (Some(orig_m), Some(now_m)) => now_m != orig_m,
            _ => false,
        },
    };
}

/// Validates stored checkpoints, quarantines incomplete/corrupted files, inspects W5 source status, and returns valid entries newest-first.
pub fn list_recoverable(config_dir: &Path) -> Vec<RecoveryEntry> {
    let root = recovery_root(config_dir);
    if !root.exists() {
        return Vec::new();
    }
    let mut manifest = load_manifest_raw(&root);
    let mut valid = Vec::new();
    let mut changed = false;

    for mut entry in manifest.entries.drain(..) {
        let cp = PathBuf::from(&entry.checkpoint_path);
        if verify_xcf_checksum(&cp, &entry.sha256) {
            refresh_source_status(&mut entry);
            valid.push(entry);
        } else {
            quarantine_file(&root, &cp);
            changed = true;
        }
    }

    valid.sort_by(|a, b| b.saved_at_ms.cmp(&a.saved_at_ms));
    if changed {
        let updated = RecoveryManifest {
            schema: 1,
            entries: valid.clone(),
        };
        let _ = save_manifest_atomic(&root, &updated);
    }
    valid
}

pub fn record_checkpoint(
    config_dir: &Path,
    doc_key: String,
    display_name: String,
    source_path: String,
    revision: u64,
    width: u32,
    height: u32,
    checkpoint_path: &Path,
) -> Result<RecoveryEntry, String> {
    let root = recovery_root(config_dir);
    let bytes = fs::read(checkpoint_path)
        .map_err(|e| format!("Cannot read checkpoint file for verification: {e}"))?;
    if !bytes.starts_with(b"gimp xcf") {
        let _ = fs::remove_file(checkpoint_path);
        return Err("Checkpoint file is not a valid XCF archive".to_string());
    }
    let digest = sha256_hex(&bytes);

    let mut manifest = load_manifest_raw(&root);
    let prev_gen = manifest
        .entries
        .iter()
        .find(|e| e.doc_key == doc_key)
        .map(|e| e.generation)
        .unwrap_or(0);

    let (source_saved_at_ms, source_sha256) = if source_path.is_empty() {
        (None, None)
    } else {
        file_fingerprint(Path::new(&source_path))
    };

    let mut entry = RecoveryEntry {
        doc_key: doc_key.clone(),
        display_name,
        source_path,
        revision,
        width,
        height,
        saved_at_ms: now_ms(),
        generation: prev_gen + 1,
        checkpoint_path: checkpoint_path.display().to_string(),
        sha256: digest,
        source_saved_at_ms,
        source_sha256,
        source_exists: false,
        source_current_mtime_ms: None,
        source_changed_externally: false,
    };
    refresh_source_status(&mut entry);

    manifest.entries.retain(|e| e.doc_key != doc_key);
    manifest.entries.insert(0, entry.clone());
    manifest.schema = 1;
    save_manifest_atomic(&root, &manifest)?;
    Ok(entry)
}

pub fn discard_doc(config_dir: &Path, doc_key: &str) -> Result<(), String> {
    let root = recovery_root(config_dir);
    if !root.exists() {
        return Ok(());
    }
    let mut manifest = load_manifest_raw(&root);
    let safe = sanitize_key(doc_key);
    for slot in 1..=(MAX_GENERATIONS as u64) {
        let _ = fs::remove_file(root.join(format!("{safe}-gen{slot}.xcf")));
    }
    for entry in manifest.entries.iter().filter(|e| e.doc_key == doc_key) {
        let _ = fs::remove_file(&entry.checkpoint_path);
    }
    manifest.entries.retain(|e| e.doc_key != doc_key);
    save_manifest_atomic(&root, &manifest)
}

/// Self-contained FIPS 180-4 SHA-256 returning 32 raw digest bytes.
pub fn sha256_bytes(data: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = Vec::with_capacity(((data.len() + 9 + 63) / 64) * 64);
    msg.extend_from_slice(data);
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut digest = [0u8; 32];
    for (i, word) in h.iter().enumerate() {
        digest[i * 4..(i + 1) * 4].copy_from_slice(&word.to_be_bytes());
    }
    digest
}

pub fn sha256_hex(data: &[u8]) -> String {
    let digest = sha256_bytes(data);
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_matches_standard_vector() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn quarantines_corrupted_checkpoint_and_keeps_valid() {
        let dir = std::env::temp_dir().join("gimp-next-recovery-unit");
        let _ = fs::remove_dir_all(&dir);

        let cp = next_checkpoint_path(&dir, "doc-1", 0).expect("cp path");
        fs::write(&cp, b"gimp xcf v014 fake payload").expect("write");
        let rec = record_checkpoint(
            &dir,
            "doc-1".into(),
            "f0.xcf".into(),
            "/orig/f0.xcf".into(),
            3,
            1024,
            768,
            &cp,
        )
        .expect("record");
        assert_eq!(list_recoverable(&dir).len(), 1);
        assert_eq!(list_recoverable(&dir)[0].sha256, rec.sha256);

        // Corrupt the checkpoint file -> startup must quarantine and hide it
        fs::write(&cp, b"gimp xcf CORRUPTED").expect("corrupt");
        assert!(list_recoverable(&dir).is_empty());
        assert!(recovery_root(&dir).join("quarantine").exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn w5_recovery_detects_newer_independent_save_and_preserves_both() {
        let dir = std::env::temp_dir().join("gimp-next-recovery-w5");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("mkdir");

        let orig = dir.join("project.xcf");
        fs::write(&orig, b"gimp xcf v014 original saved state").expect("write orig");

        let cp = next_checkpoint_path(&dir, "w5-doc", 0).expect("cp path");
        fs::write(&cp, b"gimp xcf v014 checkpoint with added title").expect("write cp");

        let rec = record_checkpoint(
            &dir,
            "w5-doc".into(),
            "project.xcf".into(),
            orig.display().to_string(),
            5,
            1024,
            768,
            &cp,
        )
        .expect("record");
        assert!(rec.source_exists);
        assert!(!rec.source_changed_externally);
        assert!(rec.source_saved_at_ms.is_some());

        // Independent external save modifies original file on disk
        fs::write(&orig, b"gimp xcf v014 independently saved newer version").expect("update orig");

        let found = list_recoverable(&dir);
        assert_eq!(found.len(), 1);
        assert!(found[0].source_exists);
        assert!(
            found[0].source_changed_externally,
            "W5 must flag externally modified original so user can compare both"
        );
        assert!(found[0].source_current_mtime_ms.is_some());
        // Both files intact
        assert_eq!(
            fs::read(&orig).unwrap(),
            b"gimp xcf v014 independently saved newer version"
        );
        assert_eq!(
            fs::read(&cp).unwrap(),
            b"gimp xcf v014 checkpoint with added title"
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
