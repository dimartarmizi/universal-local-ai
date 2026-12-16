use crate::config::strip_windows_verbatim;
use serde_json::{json, Value};
use std::fs;
use std::path::{Component, Path, PathBuf};
use walkdir::WalkDir;

pub fn resolve_sandboxed_path(
    input: &str,
    allowed_root: &str,
    must_exist: bool,
) -> Result<PathBuf, String> {
    if input.trim().is_empty() {
        return Err("Path tidak boleh kosong.".into());
    }

    let root_path = PathBuf::from(allowed_root);
    let real_root = fs::canonicalize(&root_path)
        .map_err(|e| format!("Folder workspace tidak valid ({allowed_root}): {e}"))?;

    let input_path = Path::new(input);
    let candidate = if input_path.is_absolute() {
        input_path.to_path_buf()
    } else {
        real_root.join(input_path)
    };

    // Normalize logical components first to prevent `..` tricks when file doesn't exist yet
    let normalized = normalize_lexical(&candidate);

    let effective = if normalized.exists() {
        fs::canonicalize(&normalized)
            .map_err(|e| format!("Gagal memverifikasi path ({input}): {e}"))?
    } else {
        if must_exist {
            return Err(format!("File atau direktori tidak ditemukan: {input}"));
        }
        // Resolve nearest existing ancestor to block symlink escape
        let mut ancestor = normalized.parent();
        let mut suffix_parts: Vec<std::ffi::OsString> = Vec::new();
        if let Some(name) = normalized.file_name() {
            suffix_parts.push(name.to_os_string());
        }
        let mut resolved_base = None;
        while let Some(dir) = ancestor {
            if dir.exists() {
                resolved_base = Some(
                    fs::canonicalize(dir)
                        .map_err(|e| format!("Gagal memverifikasi direktori induk: {e}"))?,
                );
                break;
            }
            if let Some(name) = dir.file_name() {
                suffix_parts.push(name.to_os_string());
            }
            ancestor = dir.parent();
        }
        let mut base = resolved_base.ok_or_else(|| "Direktori induk tidak ditemukan.".to_string())?;
        for part in suffix_parts.into_iter().rev() {
            base.push(part);
        }
        base
    };

    if !is_within(&effective, &real_root) {
        return Err(format!(
            "Akses ditolak: \"{input}\" berada di luar direktori workspace ({allowed_root})."
        ));
    }

    Ok(effective)
}

fn normalize_lexical(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn is_within(target: &Path, root: &Path) -> bool {
    let t = strip_windows_verbatim(target.to_string_lossy().to_string());
    let r = strip_windows_verbatim(root.to_string_lossy().to_string());
    #[cfg(windows)]
    let (t_cmp, r_cmp) = (t.to_lowercase(), r.to_lowercase());
    #[cfg(not(windows))]
    let (t_cmp, r_cmp) = (t, r);

    if t_cmp == r_cmp {
        return true;
    }
    let prefix = if r_cmp.ends_with(std::path::MAIN_SEPARATOR) {
        r_cmp
    } else {
        format!("{r_cmp}{}", std::path::MAIN_SEPARATOR)
    };
    t_cmp.starts_with(&prefix)
}

pub fn execute_fs_tool(name: &str, args: &Value, allowed_root: &str) -> Result<Value, String> {
    match name {
        "fs_list_dir" => {
            let p = args.get("path").and_then(|v| v.as_str()).unwrap_or(".");
            let dir = resolve_sandboxed_path(p, allowed_root, true)?;
            let mut entries = Vec::new();
            for entry in fs::read_dir(&dir).map_err(|e| e.to_string())? {
                let entry = entry.map_err(|e| e.to_string())?;
                let ft = entry.file_type().map_err(|e| e.to_string())?;
                entries.push(json!({
                    "name": entry.file_name().to_string_lossy(),
                    "type": if ft.is_dir() { "directory" } else { "file" }
                }));
            }
            entries.sort_by(|a, b| {
                a["name"]
                    .as_str()
                    .unwrap_or("")
                    .cmp(b["name"].as_str().unwrap_or(""))
            });
            Ok(json!({
                "path": strip_windows_verbatim(dir.to_string_lossy().to_string()),
                "entries": entries
            }))
        }

        "fs_read_file" => {
            let p = args
                .get("path")
                .and_then(|v| v.as_str())
                .ok_or("Parameter 'path' wajib diisi.")?;
            let max_bytes = args
                .get("maxBytes")
                .and_then(|v| v.as_u64())
                .unwrap_or(100_000)
                .min(2_000_000) as usize;
            let file_path = resolve_sandboxed_path(p, allowed_root, true)?;
            let bytes = fs::read(&file_path).map_err(|e| e.to_string())?;
            let truncated = bytes.len() > max_bytes;
            let slice = if truncated {
                &bytes[..max_bytes]
            } else {
                &bytes[..]
            };
            let content = String::from_utf8_lossy(slice).to_string();
            Ok(json!({
                "path": strip_windows_verbatim(file_path.to_string_lossy().to_string()),
                "bytes": bytes.len(),
                "truncated": truncated,
                "content": content
            }))
        }

        "fs_write_file" => {
            let p = args
                .get("path")
                .and_then(|v| v.as_str())
                .ok_or("Parameter 'path' wajib diisi.")?;
            let content = args
                .get("content")
                .and_then(|v| v.as_str())
                .ok_or("Parameter 'content' wajib diisi.")?;
            let file_path = resolve_sandboxed_path(p, allowed_root, false)?;
            if let Some(parent) = file_path.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            fs::write(&file_path, content).map_err(|e| e.to_string())?;
            Ok(json!({
                "path": strip_windows_verbatim(file_path.to_string_lossy().to_string()),
                "writtenBytes": content.len()
            }))
        }

        "fs_edit_file" => {
            let p = args
                .get("path")
                .and_then(|v| v.as_str())
                .ok_or("Parameter 'path' wajib diisi.")?;
            let target = args
                .get("target")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .ok_or("Parameter 'target' wajib diisi.")?;
            let replacement = args
                .get("replacement")
                .and_then(|v| v.as_str())
                .ok_or("Parameter 'replacement' wajib diisi.")?;
            let file_path = resolve_sandboxed_path(p, allowed_root, true)?;
            let original = fs::read_to_string(&file_path).map_err(|e| e.to_string())?;
            if !original.contains(target) {
                return Err("Teks target tidak ditemukan di dalam file.".into());
            }
            let updated = original.replacen(target, replacement, 1);
            fs::write(&file_path, updated).map_err(|e| e.to_string())?;
            Ok(json!({
                "path": strip_windows_verbatim(file_path.to_string_lossy().to_string()),
                "replaced": true
            }))
        }

        "fs_delete_file" => {
            let p = args
                .get("path")
                .and_then(|v| v.as_str())
                .ok_or("Parameter 'path' wajib diisi.")?;
            let file_path = resolve_sandboxed_path(p, allowed_root, true)?;
            if file_path.is_dir() {
                return Err("Penghapusan direktori tidak diizinkan demi keamanan.".into());
            }
            fs::remove_file(&file_path).map_err(|e| e.to_string())?;
            Ok(json!({
                "path": strip_windows_verbatim(file_path.to_string_lossy().to_string()),
                "deleted": true
            }))
        }

        "fs_search_files" => {
            let p = args.get("path").and_then(|v| v.as_str()).unwrap_or(".");
            let query = args
                .get("query")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .ok_or("Parameter 'query' wajib diisi.")?
                .to_lowercase();
            let max_results = args
                .get("maxResults")
                .and_then(|v| v.as_u64())
                .unwrap_or(50)
                .min(200) as usize;
            let root = resolve_sandboxed_path(p, allowed_root, true)?;
            let mut matches = Vec::new();
            for entry in WalkDir::new(&root)
                .into_iter()
                .filter_entry(|e| {
                    let n = e.file_name().to_string_lossy();
                    n != "node_modules" && n != ".git" && n != "target" && n != "vendor"
                })
                .flatten()
            {
                if matches.len() >= max_results {
                    break;
                }
                let name = entry.file_name().to_string_lossy().to_lowercase();
                if name.contains(&query) {
                    matches.push(strip_windows_verbatim(
                        entry.path().to_string_lossy().to_string(),
                    ));
                }
            }
            Ok(json!({
                "root": strip_windows_verbatim(root.to_string_lossy().to_string()),
                "query": query,
                "matches": matches
            }))
        }

        _ => Err(format!("Unknown filesystem tool: {name}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_path_traversal() {
        let tmp = std::env::temp_dir().join(format!("ulai_test_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&tmp).unwrap();
        let root = tmp.to_string_lossy().to_string();

        assert!(resolve_sandboxed_path("hello.txt", &root, false).is_ok());
        assert!(resolve_sandboxed_path("../../Windows/System32/cmd.exe", &root, false).is_err());

        let _ = fs::remove_dir_all(&tmp);
    }
}
