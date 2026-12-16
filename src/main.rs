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

const DEFAULT_CDP_PORT: u16 = 9333;

fn free_port(preferred: u16) -> u16 {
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
    let config = Arc::new(RwLock::new(AppConfig::load()));
    let permissions = Arc::new(PermissionManager::new(120));

    let hub_port = free_port(4317);
    let hub_url = format!("http://127.0.0.1:{hub_port}/");

    let reusing = cdp_bridge::is_cdp_alive(DEFAULT_CDP_PORT).await;
    let cdp_port = if reusing {
        DEFAULT_CDP_PORT
    } else {
        free_port(DEFAULT_CDP_PORT)
    };

    println!("Universal Local AI | Hub: {hub_url} | CDP: {cdp_port}");
    println!("Workspace: {}", config.read().await.active_root);

    let router = web_hub::create_router(HubState {
        config: Arc::clone(&config),
        permissions: Arc::clone(&permissions),
    });
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", hub_port))
        .await
        .expect("Gagal bind port Hub");
    tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });

    tokio::spawn(cdp_bridge::run_cdp_watcher(
        cdp_port,
        hub_url.clone(),
        Arc::clone(&config),
        Arc::clone(&permissions),
    ));

    if reusing {
        let _ = cdp_bridge::open_tab_via_cdp(cdp_port, &hub_url).await;
    } else if let Err(e) = cdp_bridge::launch_browser(cdp_port, &hub_url) {
        eprintln!("[Error] {e}");
        let _ = tokio::signal::ctrl_c().await;
        return;
    } else {
        for _ in 0..30 {
            if cdp_bridge::is_cdp_alive(cdp_port).await {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        }
    }

    let wait_browser_close = async {
        let mut misses = 0u8;
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            if cdp_bridge::is_cdp_alive(cdp_port).await {
                misses = 0;
            } else {
                misses += 1;
                if misses >= 2 {
                    break;
                }
            }
        }
    };

    tokio::select! {
        _ = wait_browser_close => {}
        _ = tokio::signal::ctrl_c() => {}
    }
}
