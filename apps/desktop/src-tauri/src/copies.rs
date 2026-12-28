//! The copies on this computer: which are there, and giving one back to the Recycle Bin.
use crate::controller::Controller;
use galroon_core::local_copies::{self, Found};
use std::{path::Path, sync::Arc};

type State<'a> = tauri::State<'a, Arc<Controller>>;

async fn blocking<T: Send + 'static>(
    run: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(run).await.map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn local_copies(
    controller: State<'_>,
    library: String,
    work: Option<String>,
) -> Result<Vec<Found>, String> {
    let base = controller.base.clone();
    blocking(move || local_copies::list(&base, &library, work.as_deref())).await
}
#[tauri::command]
pub async fn local_space(folder: String) -> Result<Option<u64>, String> {
    blocking(move || Ok(local_copies::space(Path::new(&folder)))).await
}
#[tauri::command]
pub async fn local_copy_forget(controller: State<'_>, id: String) -> Result<(), String> {
    let base = controller.base.clone();
    blocking(move || local_copies::forget(&base, &id)).await
}
/// Moves the folder to the Recycle Bin and takes the copy off the list once it is gone.
#[tauri::command]
pub async fn local_copy_remove(controller: State<'_>, id: String) -> Result<(), String> {
    let base = controller.base.clone();
    blocking(move || {
        local_copies::recycle(&local_copies::removable(&base, &id)?)?;
        local_copies::forget(&base, &id)
    })
    .await
}
