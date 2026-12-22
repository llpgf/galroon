//! Copies catalog files from a share this computer can reach into a local folder.
//! The work runs in galroon_core::local_transfer; this file only owns the one running transfer.
use galroon_core::local_transfer::{run, Control, Progress, TransferRequest};
use std::sync::{atomic::Ordering, Mutex};

#[derive(Default)]
pub struct Transfers {
    current: Mutex<Option<Control>>,
}

#[tauri::command]
pub fn local_transfer_start(
    state: tauri::State<'_, Transfers>,
    request: TransferRequest,
    password: Option<String>,
) -> Result<(), String> {
    let mut current = state.current.lock().map_err(|_| "Transfer state is unavailable")?;
    if current
        .as_ref()
        .is_some_and(|c| matches!(c.snapshot().state.as_str(), "preparing" | "copying" | "extracting"))
    {
        return Err("Another copy to this computer is still running".into());
    }
    let control = Control::default();
    if let Ok(mut p) = control.progress.lock() {
        p.state = "preparing".into();
    }
    *current = Some(control.clone());
    std::thread::spawn(move || {
        if let Err(e) = run(&request, password.as_deref(), &control) {
            galroon_core::diagnostics::record("error", "desktop.local_transfer", &e, None);
        }
    });
    Ok(())
}
#[tauri::command]
pub fn local_transfer_status(state: tauri::State<'_, Transfers>) -> Result<Option<Progress>, String> {
    Ok(state.current.lock().map_err(|_| "Transfer state is unavailable")?.as_ref().map(|c| c.snapshot()))
}
#[tauri::command]
pub fn local_transfer_cancel(state: tauri::State<'_, Transfers>) -> Result<(), String> {
    if let Some(c) = state.current.lock().map_err(|_| "Transfer state is unavailable")?.as_ref() {
        c.cancel.store(true, Ordering::Release);
    }
    Ok(())
}
