#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if std::env::args().any(|a| a == "--mcp-stdio") {
        gimp_next_desktop_lib::run_mcp_stdio_bridge();
        return;
    }
    gimp_next_desktop_lib::run();
}
