use serde_json::{json, Value};
use sysinfo::{Disks, Networks, System};

fn to_gb(bytes: u64) -> f64 {
    ((bytes as f64 / 1_073_741_824.0) * 100.0).round() / 100.0
}

fn to_mb(bytes: u64) -> f64 {
    ((bytes as f64 / 1_048_576.0) * 10.0).round() / 10.0
}

pub fn execute_system_tool(name: &str, args: &Value) -> Result<Value, String> {
    match name {
        "system_info" => {
            let mut sys = System::new_all();
            sys.refresh_all();

            let total_mem = sys.total_memory();
            let used_mem = sys.used_memory();
            let free_mem = total_mem.saturating_sub(used_mem);
            let used_pct = if total_mem > 0 {
                ((used_mem as f64 / total_mem as f64) * 1000.0).round() / 10.0
            } else {
                0.0
            };

            let cpu_brand = sys
                .cpus()
                .first()
                .map(|c| c.brand().trim().to_string())
                .unwrap_or_else(|| "Unknown".into());
            let cpu_freq = sys.cpus().first().map(|c| c.frequency()).unwrap_or(0);
            let cpu_cores = sys.cpus().len();

            let disks = Disks::new_with_refreshed_list();
            let disk_list: Vec<Value> = disks
                .iter()
                .map(|d| {
                    json!({
                        "mount": d.mount_point().to_string_lossy(),
                        "name": d.name().to_string_lossy(),
                        "totalGB": to_gb(d.total_space()),
                        "freeGB": to_gb(d.available_space()),
                        "fileSystem": d.file_system().to_string_lossy()
                    })
                })
                .collect();

            let networks = Networks::new_with_refreshed_list();
            let net_list: Vec<Value> = networks
                .iter()
                .filter_map(|(iface, data)| {
                    let ips: Vec<String> = data
                        .ip_networks()
                        .iter()
                        .filter(|ip| ip.addr.is_ipv4() && !ip.addr.is_loopback())
                        .map(|ip| ip.addr.to_string())
                        .collect();
                    if ips.is_empty() {
                        None
                    } else {
                        Some(json!({ "interface": iface, "ips": ips }))
                    }
                })
                .collect();

            let uptime = System::uptime();
            Ok(json!({
                "os": {
                    "name": System::name().unwrap_or_else(|| std::env::consts::OS.into()),
                    "version": System::long_os_version().unwrap_or_default(),
                    "arch": std::env::consts::ARCH,
                    "hostname": System::host_name().unwrap_or_default(),
                    "uptime": format!("{}j {}m", uptime / 3600, (uptime % 3600) / 60)
                },
                "cpu": {
                    "model": cpu_brand,
                    "cores": cpu_cores,
                    "speedMHz": cpu_freq,
                    "globalUsagePercent": (sys.global_cpu_usage() * 10.0).round() / 10.0
                },
                "ram": {
                    "totalGB": to_gb(total_mem),
                    "usedGB": to_gb(used_mem),
                    "freeGB": to_gb(free_mem),
                    "usedPercent": used_pct
                },
                "disks": disk_list,
                "networks": net_list
            }))
        }

        "system_processes" => {
            let sort_by = args
                .get("sortBy")
                .and_then(|v| v.as_str())
                .unwrap_or("memory");
            let limit = args
                .get("limit")
                .and_then(|v| v.as_u64())
                .unwrap_or(10)
                .clamp(1, 30) as usize;

            let mut sys = System::new_all();
            sys.refresh_all();

            let mut procs: Vec<(u32, String, u64, f32)> = sys
                .processes()
                .iter()
                .map(|(pid, p)| {
                    (
                        pid.as_u32(),
                        p.name().to_string_lossy().to_string(),
                        p.memory(),
                        p.cpu_usage(),
                    )
                })
                .collect();

            if sort_by == "cpu" {
                procs.sort_by(|a, b| b.3.partial_cmp(&a.3).unwrap_or(std::cmp::Ordering::Equal));
            } else {
                procs.sort_by(|a, b| b.2.cmp(&a.2));
            }

            let top: Vec<Value> = procs
                .into_iter()
                .take(limit)
                .map(|(pid, pname, mem, cpu)| {
                    json!({
                        "pid": pid,
                        "name": pname,
                        "memoryMB": to_mb(mem),
                        "cpuPercent": (cpu * 10.0).round() / 10.0
                    })
                })
                .collect();

            Ok(json!({
                "sortBy": sort_by,
                "count": top.len(),
                "processes": top
            }))
        }

        _ => Err(format!("Unknown system tool: {name}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn returns_valid_cpu_and_ram() {
        let info = execute_system_tool("system_info", &json!({})).unwrap();
        assert!(info["cpu"]["cores"].as_u64().unwrap_or(0) > 0);
        assert!(info["ram"]["totalGB"].as_f64().unwrap_or(0.0) > 0.0);
    }
}
