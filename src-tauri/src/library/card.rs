use std::path::{Path, PathBuf};
use std::sync::{LazyLock, RwLock};

static CARD_BROWSE_ROOT: LazyLock<RwLock<Option<PathBuf>>> = LazyLock::new(|| RwLock::new(None));

pub fn is_card_read_only_path(path: &Path) -> bool {
    CARD_BROWSE_ROOT
        .read()
        .ok()
        .and_then(|root| root.as_ref().map(|root| path.starts_with(root)))
        .unwrap_or(false)
}

pub fn ensure_card_writable(path: &Path) -> Result<(), String> {
    if is_card_read_only_path(path) {
        Err("Card mode is read-only. Import the photo before modifying it.".to_string())
    } else {
        Ok(())
    }
}

#[tauri::command]
pub fn set_card_browse_root(path: Option<String>) -> Result<(), String> {
    let root = path.map(PathBuf::from);
    let mut guard = CARD_BROWSE_ROOT
        .write()
        .map_err(|_| "Failed to update Card mode".to_string())?;
    *guard = root;
    Ok(())
}
