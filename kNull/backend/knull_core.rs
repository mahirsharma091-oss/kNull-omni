use std::env;
use std::fs;
use std::path::Path;
use std::process::Command;

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() < 3 {
        println!(r#"{{"status":"error","msg":"Usage: knull_core <action> <target>"}}"#);
        return;
    }

    let action = args[1].as_str();
    let target = args[2].as_str();

    match action {
        "delete" => {
            let path = Path::new(target);
            if path.exists() && path.is_file() {
                match fs::remove_file(path) {
                    Ok(_) => println!(r#"{{"status":"ok","engine":"RUST_CORE","msg":"Permanently deleted {}"}}"#, target),
                    Err(e) => println!(r#"{{"status":"error","engine":"RUST_CORE","msg":"{}"}}"#, e),
                }
            } else {
                println!(r#"{{"status":"error","engine":"RUST_CORE","msg":"File not found: {}"}}"#, target);
            }
        }
        "kill" => {
            let output = Command::new("taskkill")
                .args(["/F", "/IM", target])
                .output();
            match output {
                Ok(out) if out.status.success() => {
                    println!(r#"{{"status":"ok","engine":"RUST_CORE","msg":"Force closed {}"}}"#, target);
                }
                _ => {
                    println!(r#"{{"status":"error","engine":"RUST_CORE","msg":"Process {} not active"}}"#, target);
                }
            }
        }
        "sysinfo" => {
            println!(r#"{{"status":"ok","engine":"RUST_CORE","msg":"Rust Native Core Active | OS: Windows | Latency: <1ms"}}"#);
        }
        _ => {
            println!(r#"{{"status":"error","engine":"RUST_CORE","msg":"Unknown Rust command"}}"#);
        }
    }
}
