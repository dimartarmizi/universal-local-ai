use crate::config::clean_path;
use crate::tools::fs_tools::resolve_sandboxed_path;
use serde_json::{json, Value};
use std::process::Stdio;
use std::time::Instant;
use tokio::io::AsyncReadExt;
use tokio::process::Command;
use tokio::time::{timeout, Duration};

const MAX_OUTPUT_BYTES: usize = 32_768;

const BLOCKED_SNIPPETS: &[&str] = &[
    "format c:",
    "format d:",
    "diskpart",
    "shutdown",
    "restart-computer",
    "stop-computer",
    "reg delete hklm",
    "rm -rf /",
];

pub fn assert_safe_command(command: &str) -> Result<(), String> {
    let lower = command.to_lowercase();
    for bad in BLOCKED_SNIPPETS {
        if lower.contains(bad) {
            return Err(format!("Perintah diblokir demi keamanan ({bad})."));
        }
    }
    Ok(())
}

pub async fn execute_terminal_tool(args: &Value, allowed_root: &str) -> Result<Value, String> {
    let command = args
        .get("command")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .ok_or("Parameter 'command' wajib diisi.")?;
    let cwd_arg = args.get("cwd").and_then(|v| v.as_str()).unwrap_or(".");
    let timeout_ms = args
        .get("timeoutMs")
        .and_then(|v| v.as_u64())
        .unwrap_or(60_000)
        .clamp(1_000, 300_000);

    assert_safe_command(command)?;
    let cwd = resolve_sandboxed_path(cwd_arg, allowed_root, true)?;
    let started = Instant::now();

    let mut cmd = Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", command])
        .current_dir(&cwd)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);

    let mut child = cmd.spawn().map_err(|e| format!("Gagal spawn terminal: {e}"))?;
    let mut out_pipe = child.stdout.take();
    let mut err_pipe = child.stderr.take();

    let read_out = tokio::spawn(async move {
        let mut buf = Vec::new();
        if let Some(mut r) = out_pipe.take() {
            let _ = r.read_to_end(&mut buf).await;
        }
        buf
    });
    let read_err = tokio::spawn(async move {
        let mut buf = Vec::new();
        if let Some(mut r) = err_pipe.take() {
            let _ = r.read_to_end(&mut buf).await;
        }
        buf
    });

    let (exit_code, timed_out) = match timeout(Duration::from_millis(timeout_ms), child.wait()).await
    {
        Ok(Ok(status)) => (status.code().unwrap_or(-1), false),
        Ok(Err(e)) => return Err(e.to_string()),
        Err(_) => {
            let _ = child.kill().await;
            (-1, true)
        }
    };

    let out_bytes = read_out.await.unwrap_or_default();
    let err_bytes = read_err.await.unwrap_or_default();
    let truncated = out_bytes.len() > MAX_OUTPUT_BYTES || err_bytes.len() > MAX_OUTPUT_BYTES;

    Ok(json!({
        "command": command,
        "cwd": clean_path(&cwd),
        "exitCode": exit_code,
        "timedOut": timed_out,
        "durationMs": started.elapsed().as_millis() as u64,
        "truncated": truncated,
        "stdout": String::from_utf8_lossy(&out_bytes[..out_bytes.len().min(MAX_OUTPUT_BYTES)]).trim(),
        "stderr": String::from_utf8_lossy(&err_bytes[..err_bytes.len().min(MAX_OUTPUT_BYTES)]).trim()
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_dangerous_commands() {
        assert!(assert_safe_command("format C:").is_err());
        assert!(assert_safe_command("shutdown /s /t 0").is_err());
        assert!(assert_safe_command("php -v").is_ok());
    }
}
