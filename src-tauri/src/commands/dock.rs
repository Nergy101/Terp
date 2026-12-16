//! The macOS Dock icon: the bundled mark at launch, or the scene the user picked in Settings → App icon.
//! Takes effect at once, no restart; the choice is applied again each launch by the frontend.

/// The Terp mark that ships in the app (also what "Delft" shows).
pub const BUNDLED_ICON: &[u8] = include_bytes!("../../icons/128x128@2x.png");

/// Set the Dock icon from PNG bytes. Must run on the main thread; does nothing elsewhere.
#[cfg(target_os = "macos")]
pub fn set_dock_icon_from(png: &[u8]) {
    use objc2::AllocAnyThread;
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::{MainThreadMarker, NSData};
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    unsafe {
        let data = NSData::dataWithBytes_length(png.as_ptr() as *const _, png.len());
        if let Some(image) = NSImage::initWithData(NSImage::alloc(), &data) {
            NSApplication::sharedApplication(mtm).setApplicationIconImage(Some(&image));
        }
    }
}

/// Settings → App icon: show `png` in the Dock, or the bundled mark when `png` is `None`.
/// Windows and Linux set their taskbar icon from the frontend, so this does nothing there.
#[tauri::command]
pub async fn set_app_icon(app: tauri::AppHandle, png: Option<Vec<u8>>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    app.run_on_main_thread(move || {
        set_dock_icon_from(png.as_deref().unwrap_or(BUNDLED_ICON));
    })
    .map_err(|e| e.to_string())?;
    #[cfg(not(target_os = "macos"))]
    let _ = (app, png);
    Ok(())
}
