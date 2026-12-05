//! Content-based duplicate detection for ordinary file imports, before filename templates run.
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::Read,
    path::{Path, PathBuf},
};
use walkdir::WalkDir;

// Serialize both import paths so two simultaneous imports cannot bypass each other's checks.
pub(crate) static IMPORT_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[derive(Default)]
pub(crate) struct ContentIndex {
    by_size: HashMap<u64, Vec<PathBuf>>,
}

impl ContentIndex {
    pub(crate) fn new(root: &Path) -> Result<Self, String> {
        let mut index = Self::default();
        if root.exists() {
            for entry in WalkDir::new(root)
                .follow_links(false)
                .into_iter()
                .filter_entry(|e| {
                    e.depth() == 0 || !e.file_name().to_string_lossy().starts_with('.')
                })
            {
                let entry = entry.map_err(|e| e.to_string())?;
                if entry.file_type().is_file() {
                    index.add(entry.path())?;
                }
            }
        }
        Ok(index)
    }

    pub(crate) fn add(&mut self, path: &Path) -> Result<(), String> {
        let size = fs::metadata(path)
            .map_err(|e| format!("{}: {e}", path.display()))?
            .len();
        self.by_size.entry(size).or_default().push(path.to_owned());
        Ok(())
    }

    pub(crate) fn find(&self, source: &Path) -> Result<Option<PathBuf>, String> {
        let size = fs::metadata(source).map_err(|e| e.to_string())?.len();
        let Some(candidates) = self.by_size.get(&size) else {
            return Ok(None);
        };
        let source_hash = hash(source)?;
        self.find_hash(candidates, &source_hash)
    }

    #[cfg(target_os = "android")]
    pub(crate) fn find_bytes(&self, bytes: &[u8]) -> Result<Option<PathBuf>, String> {
        let Some(candidates) = self.by_size.get(&(bytes.len() as u64)) else {
            return Ok(None);
        };
        self.find_hash(candidates, &Sha256::digest(bytes))
    }

    fn find_hash(&self, candidates: &[PathBuf], digest: &[u8]) -> Result<Option<PathBuf>, String> {
        for candidate in candidates {
            if !candidate.exists() {
                continue;
            }
            if hash(candidate)? == digest {
                return Ok(Some(candidate.clone()));
            }
        }
        Ok(None)
    }
}

fn hash(path: &Path) -> Result<Vec<u8>, String> {
    let before = fs::metadata(path).map_err(|e| e.to_string())?;
    let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut digest = Sha256::new();
    let mut buffer = vec![0; 1024 * 1024];
    loop {
        let count = file.read(&mut buffer).map_err(|e| e.to_string())?;
        if count == 0 {
            break;
        }
        digest.update(&buffer[..count]);
    }
    let after = fs::metadata(path).map_err(|e| e.to_string())?;
    if before.len() != after.len() || before.modified().ok() != after.modified().ok() {
        return Err(format!(
            "File changed during duplicate check: {}",
            path.display()
        ));
    }
    Ok(digest.finalize().to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renamed_nested_files_are_duplicates_but_same_size_different_contents_are_not() {
        let temp = tempfile::tempdir().unwrap();
        let library = temp.path().join("library");
        fs::create_dir_all(library.join("2025/date")).unwrap();
        let existing = library.join("2025/date/20260107_0166.CR3");
        fs::write(&existing, b"photo one").unwrap();
        let source = temp.path().join("IMG_1522.CR3");
        fs::write(&source, b"photo one").unwrap();
        let index = ContentIndex::new(&library).unwrap();
        assert_eq!(index.find(&source).unwrap(), Some(existing.clone()));
        fs::write(&source, b"photo two").unwrap();
        assert_eq!(index.find(&source).unwrap(), None);
        fs::write(&existing, b"photo two").unwrap();
        assert_eq!(index.find(&source).unwrap(), Some(existing));
    }

    #[test]
    fn catches_copies_within_one_batch_and_does_not_trust_removed_files() {
        let temp = tempfile::tempdir().unwrap();
        let library = temp.path().join("library");
        let mut index = ContentIndex::new(&library).unwrap();
        fs::create_dir_all(&library).unwrap();
        let first = library.join("renamed.jpg");
        let second = temp.path().join("different-name.jpg");
        fs::write(&first, b"identical bytes").unwrap();
        fs::write(&second, b"identical bytes").unwrap();
        index.add(&first).unwrap();
        assert_eq!(index.find(&second).unwrap(), Some(first.clone()));
        fs::remove_file(first).unwrap();
        assert_eq!(index.find(&second).unwrap(), None);
        assert!(second.exists());
    }
}
