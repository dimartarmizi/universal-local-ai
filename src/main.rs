mod cdp_bridge;
mod config;
mod permissions;
mod tools;
mod web_hub;

use crate::config::AppConfig;
use crate::permissions::PermissionManager;
use crate::web_hub::HubState;
use std::net::TcpListener;
use std::sync::Arc;
use tokio::sync::RwLock;

fn find_free_port(preferred: u16) -> u16 {
    if TcpListener::bind(("127.0.0.1", preferred)).is_ok() {
        return preferred;
    }
    TcpListener::bind(("127.0.0.1", 0))
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .unwrap_or(preferred + 1)
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let no_launch_browser = args.iter().any(|a| a == "--no-browser");

    let config = Arc::new(RwLock::new(AppConfig::load()));
    let permissions = Arc::new(PermissionManager::new(120));

    let hub_port = find_free_port(4317);
    let cdp_port = find_free_port(9333);
    let hub_url = format!("http://127.0.0.1:{hub_port}/");

    {
        let cfg = config.read().await;
        println!("====================================================");
        println!(" Universal Local AI (Rust Native 1-File .exe)");
        println!(" Hub URL   : {hub_url}");
        println!(" CDP Port  : {cdp_port}");
        println!(" Workspace : {}", cfg.active_root);
        println!("====================================================");
    }

    // 1. Start localhost-only Launcher & Control Hub
    let router = web_hub::create_router(HubState {
        config: Arc::clone(&config),
        permissions: Arc::clone(&permissions),
    });
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", hub_port))
        .await
        .expect("Gagal bind localhost port untuk Hub");

    tokio::spawn(async move {
        if let Err(e) = axum::serve(listener, router).await {
            eprintln!("[Hub] Server error: {e}");
        }
    });

    // 2. Start background CDP tab watcher & bridge injector
    let watcher_cfg = Arc::clone(&config);
    let watcher_perms = Arc::clone(&permissions);
    let watcher_hub = hub_url.clone();
    tokio::spawn(async move {
        cdp_bridge::run_cdp_watcher(cdp_port, watcher_hub, watcher_cfg, watcher_perms).await;
    });

    // 3. Launch real Chrome / Edge with dedicated profile & CDP enabled
    if !no_launch_browser {
        match cdp_bridge::launch_browser(cdp_port, &hub_url) {
            Ok(mut child) => {
                println!("[Ready] Tutup jendela browser Universal Local AI untuk keluar.");
                let wait_browser = tokio::task::spawn_blocking(move || child.wait());
                tokio::select! {
                    _ = wait_browser => {
                        println!("[Exit] Jendela browser ditutup. Menghentikan agent...");
                    }
                    _ = tokio::signal::ctrl_c() => {
                        println!("\n[Exit] Ctrl+C diterima. Menghentikan agent...");
                    }
                }
            }
            Err(e) => {
                eprintln!("[Error] {e}");
                println!("Tekan Ctrl+C untuk keluar...");
                let _ = tokio::signal::ctrl_c().await;
            }
        }
    } else {
        println!("[Headless] Menunggu Ctrl+C...");
        let _ = tokio::signal::ctrl_c().await;
    }
}
