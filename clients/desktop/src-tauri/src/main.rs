// Rayuela Editor Desktop - main.rs
// Tauri 2.0 entry point

#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

fn main() {
    rayuela_desktop_lib::run()
}
