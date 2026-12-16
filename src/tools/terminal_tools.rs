use crate::config::strip_windows_verbatim;
use crate::tools::fs_tools::resolve_sandboxed_path;
use regex::Regex;
use serde_json::{json, Value};
use std::process::Stdio;
use std::sync::OnceLock;
use std::time::Instant;
use tokio::io::AsyncReadExt;
use tokio::process::Command;
use tokio::time::{timeout, Duration};

const MAX_OUTPUT_BYTES: usize = 32_768;

fn blocked_rules() -> &'static [(Regex, &'static str)] {
    static RULES: OnceLock<Vec<(Regex, &'static str)>> = OnceLock::new();
    RULES.get_or_init(|| {
        vec![
            (
                Regex::new(r"(?i)\bformat\s+[a-z]:").unwrap(),
                "Perintah format drive diblokir demi keamanan.",
            ),
            (
                Regex::new(r"(?i)\brm\s+-[a-z]*r[a-z]*f[a-z]*\s+(/|\*|[a-z]:\\)").unwrap(),
                "Penghapusan rekursif root/drive diblokir demi keamanan.",
            ),
            (
                Regex::new(r"(?i)\b(del|erase)\b[^\n]*/[sqf][^\n]*[a-z]:\\").unwrap(),
                "Penghapusan massal drive diblokir demi keamanan.",
            ),
            (
                Regex::new(r"(?i)\b(rd|rmdir)\b[^\n]*/[sq][^\n]*[a-z]:\\").unwrap(),
                "Penghapusan folder sistem diblokir demi keamanan.",
            ),
            (
                Regex::new(r"(?i)\bremove-item\b[^\n]*-recurse[^\n]*[a-z]:\\(\s|$|windows|program)")
                    .unwrap(),
                "Remove-Item rekursif pada direktori sistem diblokir.",
            ),
            (
                Regex::new(r"(?i)\b(shutdown|restart-computer|stop-computer)\b").unwrap(),
                "Perintah shutdown/restart komputer diblokir demi keamanan.",
            ),
            (
                Regex::new(r"(?i)\bdiskpart\b").unwrap(),
                "Perintah diskpart diblokir demi keamanan.",
            ),
            (
                Regex::new(r"(?i)\breg\s+delete\s+hklm\b").unwrap(),
                "Penghapusan registry HKLM diblokir demi keamanan.",
            ),
        ]
    })
}

pub fn assert_safe_command(command: &str) -> Result<(), String> {
    for (re, reason) in blocked_rules() {
        if re.is_match(command) {
            return Err(format!("Command diblokir oleh keamanan: {reason}"));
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

    #[cfg(windows)]
    let mut cmd = {
        let mut c = Command::new("powershell.exe");
        c.args(["-NoProfile", "-NonInteractive", "-Command", command]);
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        c.creation_flags(CREATE_NO_WINDOW);
        c
    };

    #[cfg(not(windows))]
    let mut cmd = {
        let mut c = Command::new("/bin/sh");
        c.args(["-c", command]);
        c
    };

    cmd.current_dir(&cwd)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Gagal menjalankan perintah terminal: {e}"))?;

    let mut stdout_pipe = child.stdout.take();
    let mut stderr_pipe = child.stderr.take();

    let read_out = tokio::spawn(async move {
        let mut buf = Vec::new();
        if let Some(mut r) = stdout_pipe.take() {
            let _ = r.read_to_end(&mut buf).await;
        }
        buf
    });
    let read_err = tokio::spawn(async move {
        let mut buf = Vec::new();
        if let Some(mut r) = stderr_pipe.take() {
            let _ = r.read_to_end(&mut buf).await;
        }
        buf
    });

    let mut timed_out = false;
    let exit_code = match timeout(Duration::from_millis(timeout_ms), child.wait()).await {
        Ok(Ok(status)) => status.code().unwrap_or(-1),
        Ok(Err(e)) => return Err(format!("Error menunggu proses terminal: {e}")),
        Err(_) => {
            timed_out = true;
            let _ = child.kill().await;
            -1
        }
    };

    let out_bytes = read_out.await.unwrap_or_default();
    let err_bytes = read_err.await.unwrap_or_default();
    let truncated = out_bytes.len() > MAX_OUTPUT_BYTES || err_bytes.len() > MAX_OUTPUT_BYTES;

    let stdout = String::from_utf8_lossy(&out_bytes[..out_bytes.len().min(MAX_OUTPUT_BYTES)])
        .trim()
        .to_string();
    let stderr = String::from_utf8_lossy(&err_bytes[..err_bytes.len().min(MAX_OUTPUT_BYTES)])
        .trim()
        .to_string();

    Ok(json!({
        "command": command,
        "cwd": strip_windows_verbatim(cwd.to_string_lossy().to_string()),
        "exitCode": exit_code,
        "timedOut": timed_out,
        "durationMs": started.elapsed().as_millis() as u64,
        "truncated": truncated,
        "stdout": stdout,
        "stderr": stderr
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
