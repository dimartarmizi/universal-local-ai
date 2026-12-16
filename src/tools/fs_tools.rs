use crate::config::clean_path;
use serde_json::{json, Value};
use std::fs;
use std::path::{Component, Path, PathBuf};
use walkdir::WalkDir;

fn req_str<'a>(args: &'a Value, key: &str) -> Result<&'a str, String> {
    args.get(key)
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("Parameter '{key}' wajib diisi."))
}

pub fn resolve_sandboxed_path(
    input: &str,
    allowed_root: &str,
    must_exist: bool,
) -> Result<PathBuf, String> {
    if input.trim().is_empty() {
        return Err("Path tidak boleh kosong.".into());
    }
    let real_root = fs::canonicalize(allowed_root)
        .map_err(|e| format!("Workspace tidak valid ({allowed_root}): {e}"))?;

    let p = Path::new(input);
    let candidate = if p.is_absolute() {
        p.to_path_buf()
    } else {
        real_root.join(p)
    };

    let mut normalized = PathBuf::new();
    for comp in candidate.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                normalized.pop();
            }
            other => normalized.push(other.as_os_str()),
        }
    }

    let effective = if normalized.exists() {
        fs::canonicalize(&normalized).map_err(|e| e.to_string())?
    } else if must_exist {
        return Err(format!("Tidak ditemukan: {input}"));
    } else {
        normalized
    };

    let target_str = clean_path(&effective).to_lowercase();
    let root_str = clean_path(&real_root).to_lowercase();
    let sep = std::path::MAIN_SEPARATOR;
    let in_root = target_str == root_str
        || target_str.starts_with(&format!("{}{sep}", root_str.trim_end_matches(sep)));

    if !in_root {
        return Err(format!("Akses ditolak: \"{input}\" di luar workspace."));
    }
    Ok(effective)
}

pub fn execute_fs_tool(name: &str, args: &Value, allowed_root: &str) -> Result<Value, String> {
    match name {
        "fs_list_dir" => {
            let p = args.get("path").and_then(|v| v.as_str()).unwrap_or(".");
            let dir = resolve_sandboxed_path(p, allowed_root, true)?;
            let mut entries: Vec<Value> = fs::read_dir(&dir)
                .map_err(|e| e.to_string())?
                .flatten()
                .map(|e| {
                    let is_dir = e.file_type().map(|t| t.is_dir()).unwrap_or(false);
                    json!({
                        "name": e.file_name().to_string_lossy(),
                        "type": if is_dir { "directory" } else { "file" }
                    })
                })
                .collect();
            entries.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
            Ok(json!({ "path": clean_path(&dir), "entries": entries }))
        }

        "fs_read_file" => {
            let path = resolve_sandboxed_path(req_str(args, "path")?, allowed_root, true)?;
            let max_bytes = args
                .get("maxBytes")
                .and_then(|v| v.as_u64())
                .unwrap_or(100_000)
                .min(2_000_000) as usize;
            let bytes = fs::read(&path).map_err(|e| e.to_string())?;
            let truncated = bytes.len() > max_bytes;
            let content = String::from_utf8_lossy(&bytes[..bytes.len().min(max_bytes)]).to_string();
            Ok(json!({ "path": clean_path(&path), "bytes": bytes.len(), "truncated": truncated, "content": content }))
        }

        "fs_write_file" => {
            let path = resolve_sandboxed_path(req_str(args, "path")?, allowed_root, false)?;
            let content = args
                .get("content")
                .and_then(|v| v.as_str())
                .ok_or("Parameter 'content' wajib diisi.")?;
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            fs::write(&path, content).map_err(|e| e.to_string())?;
            Ok(json!({ "path": clean_path(&path), "writtenBytes": content.len() }))
        }

        "fs_edit_file" => {
            let path = resolve_sandboxed_path(req_str(args, "path")?, allowed_root, true)?;
            let target = req_str(args, "target")?;
            let replacement = args
                .get("replacement")
                .and_then(|v| v.as_str())
                .ok_or("Parameter 'replacement' wajib diisi.")?;
            let original = fs::read_to_string(&path).map_err(|e| e.to_string())?;
            if !original.contains(target) {
                return Err("Teks target tidak ditemukan di file.".into());
            }
            fs::write(&path, original.replacen(target, replacement, 1))
                .map_err(|e| e.to_string())?;
            Ok(json!({ "path": clean_path(&path), "replaced": true }))
        }

        "fs_delete_file" => {
            let path = resolve_sandboxed_path(req_str(args, "path")?, allowed_root, true)?;
            if path.is_dir() {
                return Err("Penghapusan direktori tidak diizinkan.".into());
            }
            fs::remove_file(&path).map_err(|e| e.to_string())?;
            Ok(json!({ "path": clean_path(&path), "deleted": true }))
        }

        "fs_search_files" => {
            let p = args.get("path").and_then(|v| v.as_str()).unwrap_or(".");
            let query = req_str(args, "query")?.to_lowercase();
            let max_results = args
                .get("maxResults")
                .and_then(|v| v.as_u64())
                .unwrap_or(50)
                .min(200) as usize;
            let root = resolve_sandboxed_path(p, allowed_root, true)?;
            let matches: Vec<String> = WalkDir::new(&root)
                .into_iter()
                .filter_entry(|e| {
                    let n = e.file_name().to_string_lossy();
                    !matches!(n.as_ref(), "node_modules" | ".git" | "target" | "vendor")
                })
                .flatten()
                .filter(|e| e.file_name().to_string_lossy().to_lowercase().contains(&query))
                .take(max_results)
                .map(|e| clean_path(e.path()))
                .collect();
            Ok(json!({ "root": clean_path(&root), "query": query, "matches": matches }))
        }

        _ => Err(format!("Unknown fs tool: {name}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_path_traversal() {
        let tmp = std::env::temp_dir().join("ulai_test_sandbox");
        let _ = fs::create_dir_all(&tmp);
        let root = tmp.to_string_lossy().to_string();

        assert!(resolve_sandboxed_path("hello.txt", &root, false).is_ok());
        assert!(resolve_sandboxed_path("../../Windows/System32/cmd.exe", &root, false).is_err());

        let _ = fs::remove_dir_all(&tmp);
    }
}
