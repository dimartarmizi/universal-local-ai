# Universal Local AI Agent

Arsitektur universal berbasis **MCP (Model Context Protocol) + Chrome Extension (MV3) + Native Messaging** untuk menghubungkan **ChatGPT Web, Gemini Web, DeepSeek Web, Meta AI, Claude Web, Grok, Qwen Chat, dan Z.ai (`chat.z.ai`)**, maupun API model lain ke komputer lokal secara aman.

## Fitur Utama

- **15 Built-in MCP Tools** (via Official `@modelcontextprotocol/sdk`):
  - **Filesystem (Sandboxed)**: `fs_list_dir`, `fs_read_file`, `fs_write_file`, `fs_edit_file`, `fs_delete_file`, `fs_search_files`
  - **Browser Control (Playwright)**: `browser_open_url`, `browser_click`, `browser_type`, `browser_get_text`, `browser_screenshot`, `browser_close` *(otomatis fallback ke Google Chrome / Microsoft Edge yang sudah terinstall jika Chromium Playwright belum di-download)*
  - **Universal Terminal**: `terminal_run` — jalankan `npm`, `composer` (Laravel), `php artisan`, `git`, `python`, `docker`, `ssh`, dll di dalam direktori sandbox
  - **System Info (Read-Only)**: `system_info` (OS, CPU, RAM, Disk, GPU, IP lokal) & `system_processes` (top proses CPU/RAM)
- **Plug-and-Play External MCP Servers**: tambahkan MCP server lain (GitHub, PostgreSQL/MySQL, Docker, Notion, dll) lewat `externalMcpServers` di `agent.config.json`.
- **1-Klik Start & Stop dari Extension (Zero-Terminal)**: nyalakan Local Agent diam-diam di background lewat Chrome Native Messaging tanpa perlu buka PowerShell.
- **Full-Auto & Clean UI di Chrome Extension**:
  - **Auto-Approve Semua Tool (Bypass Ask)** — toggle live dari Popup Extension atau Dashboard (`127.0.0.1:4317`), tersimpan permanen di `agent.config.json`.
  - **Full-Auto (Auto-Run & Auto-Kirim Hasil)** — cukup kirim chat 1 kali; extension otomatis mengeksekusi 1 maupun banyak tool (JSON array) lalu mengirim hasilnya balik ke AI.
  - **Sembunyikan JSON Tool (Clean UI)** — otomatis melipat blok JSON `ulai-tool` dan balasan `ulai-tool-result` menjadi 1 baris status ringkas (dengan tombol **Detail**).

## Arsitektur & Cara Kerja

### 1. Arsitektur Sistem

```mermaid
flowchart TD
    subgraph WebAI["AI di Browser & API"]
        W1["ChatGPT Web / Gemini Web / DeepSeek Web"]
        W2["Meta AI / Claude / Grok / Qwen"]
        GW["AI Gateway (OpenAI / DeepSeek / Gemini / Ollama API)"]
    end

    subgraph Ext["Chrome Extension (Manifest V3)"]
        CS["Content Script (Auto-Run, Auto-Send, Clean UI)"]
        POP["Popup UI (1-Klik Start/Stop, Auto-Approve, Approvals)"]
        BG["Background Service Worker"]
        CS <--> BG
        POP <--> BG
    end

    subgraph Bridge["Jembatan Lokal (Loopback Only)"]
        NM["Chrome Native Messaging Host (Auto-Spawn Background Agent)"]
        HTTP["Localhost HTTP Bridge (127.0.0.1:4317 + X-ULAI-Token)"]
    end

    subgraph Agent["Local AI Agent (Node.js / TypeScript)"]
        PM["Permission Manager (allow / ask / deny + Auto-Approve)"]
        DASH["Approval & Control Dashboard (http://127.0.0.1:4317/)"]
        MCP["MCP Hub (Official @modelcontextprotocol/sdk)"]
    end

    subgraph Tools["Tools & Komputer Lokal (OS)"]
        FS["Sandboxed Filesystem (allowedRoots + anti path-traversal)"]
        BR["Browser Control (Playwright / Chrome / Edge)"]
        TERM["Universal Terminal (PowerShell/sh + Hard Blocklist)"]
        EXTMCP["External MCP Servers (GitHub, DB, Docker, dll)"]
    end

    W1 <--> CS
    W2 <--> CS
    BG <--> NM
    BG <--> HTTP
    NM <--> HTTP
    GW <--> HTTP
    HTTP <--> DASH
    HTTP --> PM
    PM --> MCP
    MCP --> FS
    MCP --> BR
    MCP --> TERM
    MCP --> EXTMCP
```

### 2. Alur Kerja Full-Auto (1-Klik)

```mermaid
sequenceDiagram
    actor User as Pengguna
    participant Popup as Extension Popup
    participant Native as Native Messaging Host
    participant Agent as Local AI Agent (MCP)
    participant Content as Extension Content Script
    participant AI as AI di Browser (ChatGPT/Gemini/DeepSeek/Meta)

    User->>Popup: Klik "Start Agent & Kirim Prompt"
    Popup->>Native: start_agent
    Native->>Agent: Auto-spawn di background (jika offline)
    Agent-->>Native: Online + Auth Token + 13 MCP Tools
    Native-->>Popup: System Prompt siap
    Popup->>Content: inject_and_send_prompt
    Content->>AI: Auto-kirim System Prompt awal
    AI-->>User: "Siap, terhubung ke Universal Local AI Agent."

    User->>AI: Kirim perintah (misal: "Install Laravel / Buat file")
    AI-->>Content: Keluarkan blok markdown ulai-tool (JSON)
    Note over Content: Clean UI melipat JSON jadi 1 baris status
    Content->>Agent: execute_tool (via Background + Token)
    Note over Agent: Validasi Permission + Sandbox + Hard Blocklist
    Agent->>Agent: Eksekusi via MCP Hub (FS / Playwright / Terminal)
    Agent-->>Content: Hasil eksekusi (ulai-tool-result)
    Content->>AI: Auto-insert & Auto-kirim hasil ke kolom chat
    Note over Content: Clean UI melipat bubble hasil jadi pill ringkas
    AI-->>User: Jawaban akhir / lanjut tool berikutnya otomatis
```

## Struktur Project

```text
universal-local-ai/
├── packages/shared/              # Protokol pesan, Zod schema, parser & system prompt
├── agent/                        # Local AI Agent (MCP Hub + FS Sandbox + Playwright + Terminal + Permission)
├── desktop/native-host/          # Chrome Native Messaging Host (auto-spawn agent) + Windows Registry Installer
├── extension/chrome-extension/   # Chrome Extension Manifest V3 (ChatGPT, Gemini, DeepSeek)
└── gateway/                      # Universal AI Gateway (OpenAI-compatible / DeepSeek / Gemini API + Tool Router)
```

## 1. Instalasi & Build

```powershell
cd C:\Laragon\www\universal-local-ai
npm install
npm run build
npm test
```

## 2. Pasang Chrome Extension (MV3)

1. Buka Chrome → `chrome://extensions`
2. Aktifkan **Developer mode** (pojok kanan atas)
3. Klik **Load unpacked** → pilih folder:
   `C:\Laragon\www\universal-local-ai\extension\chrome-extension\dist`
4. *(Opsional jika pakai Incognito)*: klik **Details** pada extension → aktifkan **Allow in Incognito**.

## 3. Setup Sekali Saja untuk Mode 1-Klik (Tanpa Terminal)

Salin **Extension ID** dari `chrome://extensions`, lalu jalankan sekali di PowerShell:

```powershell
cd C:\Laragon\www\universal-local-ai
powershell -ExecutionPolicy Bypass -File ".\desktop\native-host\scripts\install-windows.ps1" -ExtensionId "<EXTENSION_ID_KAMU>"
```

Script ini otomatis membuat `agent.config.json` (jika belum ada) dan mendaftarkan Chrome Native Messaging Host ke Windows Registry.

## 4. Cara Menjalankan (2 Pilihan)

### Cara A — 1-Klik lewat Chrome Extension (Rekomendasi Harian)
1. Klik ikon **Universal Local AI Agent** di Chrome.
2. Klik **`🚀 Start Agent & Copy Prompt`** (Local Agent menyala di background, token tersinkron otomatis, dan System Prompt tersalin ke clipboard).
3. Paste ke **ChatGPT Web / Gemini Web / DeepSeek Web**, lalu mulai chat!
4. Klik **`Stop Agent`** di popup kapan pun kamu ingin mematikan background agent.

### Cara B — Manual lewat Terminal (Untuk Debugging / Melihat Log)
```powershell
cd C:\Laragon\www\universal-local-ai
npm run start:agent
```
Buka Approval & Control Dashboard di `http://127.0.0.1:4317/`.

## 5. Menambah External MCP Server (Opsional)

Edit `agent.config.json` dan tambahkan server MCP di bagian `externalMcpServers`:

```json
"externalMcpServers": [
  {
    "name": "github",
    "command": "npx",
    "args": ["-y", "@modelcontextprotocol/server-github"],
    "env": {
      "GITHUB_PERSONAL_ACCESS_TOKEN": "ghp_xxx"
    }
  }
]
```

## 6. Keamanan

- **Localhost-Only Binding**: Local Agent hanya boleh berjalan di `127.0.0.1` / `localhost` dan menolak ekspos ke internet.
- **Auth Token (`X-ULAI-Token`)**: Semua endpoint `/api/*` dilindungi token lokal.
- **Filesystem & Terminal Sandbox**: Validasi `realpath` mencegah path-traversal (`..`) dan symlink escape di luar `allowedRoots`.
- **Per-Tool Permission**: Setiap tool memiliki policy `allow` / `ask` / `deny`.
- **Hard Command Blocklist**: `terminal_run` tetap memblokir perintah destruktif fatal (`format`, `shutdown`, `diskpart`, `rm -rf /`, `del /s /q C:\`, `reg delete hklm`) meskipun mode Auto-Approve aktif.
