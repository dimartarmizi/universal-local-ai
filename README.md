# Universal Local AI (Rust Native — 1 File `.exe`)

Versi **1 file `.exe` tanpa ribet** untuk user awam:
- **0 install Chrome Extension**
- **0 Native Messaging / Registry**
- **0 Node.js / Playwright / Auth Token**
- **0 masalah blokir Google Login / Cloudflare** (karena membuka Chrome / Edge asli!)
- **RAM super irit (~8–15 MB untuk binary Rust)**

## Cara Kerja

```mermaid
flowchart TD
    EXE["ulai.exe (1 File Rust Native ~4-8 MB)"]
    HUB["Launcher & Control Hub (127.0.0.1 — Pilih AI, Folder Proyek, Approvals)"]
    BROWSER["Chrome / Edge Asli (Profil Khusus + CDP)"]
    BRIDGE["Private CDP Binding (window.ulaiCall — Zero CORS, Zero CSP)"]
    AI["ChatGPT / Gemini / DeepSeek / Meta AI / Claude / Grok / Qwen / Z.ai"]
    TOOLS["15 Native Rust Tools (FS Sandbox, Terminal, SysInfo, CDP Browser Control)"]

    EXE --> HUB
    EXE --> BROWSER
    BROWSER --> HUB
    BROWSER --> AI
    EXE <--> BRIDGE
    BRIDGE <--> AI
    EXE --> TOOLS
```

## Cara Build

```powershell
cd C:\Laragon\www\universal-local-ai-rust
cargo test
cargo build --release
```

Hasil binary 1 file siap pakai (**~2.95 MB**, RAM idle **~11–12 MB**):
`C:\Laragon\www\universal-local-ai-rust\dist\UniversalLocalAI.exe`
*(atau di `target\x86_64-pc-windows-gnullvm\release\ulai.exe`)*

## Cara Pakai (User Awam)

1. Double-click **`ulai.exe`**.
2. Browser Chrome/Edge otomatis terbuka di halaman **Universal Local AI Hub**:
   - Klik **📂 Pilih Folder** untuk memilih folder proyek yang boleh diakses AI.
   - Klik salah satu AI favorit (**ChatGPT, Gemini, DeepSeek, Meta AI, Claude, Grok, Qwen, Z.ai**).
3. Di pojok kanan bawah tab AI akan muncul tombol mengambang **`⚡ Hubungkan`** → klik 1 kali!
4. Langsung chat seperti biasa (misal: *"Cek spek PC saya"*, *"Buatkan project Laravel"*, *"Buka halaman localhost lalu screenshot"*).
5. Saat jendela browser ditutup, `ulai.exe` otomatis berhenti dengan bersih.

## Daftar 15 Tools Built-in

- **Filesystem (Sandboxed)**: `fs_list_dir`, `fs_read_file`, `fs_write_file`, `fs_edit_file`, `fs_delete_file`, `fs_search_files`
- **Universal Terminal**: `terminal_run` (PowerShell/sh + Hard Blocklist + timeout hingga 5 menit)
- **System Info (Native `sysinfo`)**: `system_info`, `system_processes`
- **Browser Control (Native CDP)**: `browser_list_tabs`, `browser_open_url`, `browser_get_text`, `browser_click`, `browser_type`, `browser_screenshot`
