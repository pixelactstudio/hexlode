//! Where Output nodes save files, and how they deliver them (`OutputStore`).
//!
//! Output nodes save each file as it arrives. Once nothing more can reach an Output node, the
//! engine asks the store to deliver it: the store sorts the files by item order, so a run gives
//! the same names however its items were scheduled, and resolves unique, safe names.

use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

use crate::names::NameResolver;

/// One delivered file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DeliveryFile {
    /// Its path, relative to the delivery, with `/` between segments.
    pub name: String,
    /// Its size in bytes.
    pub size: u64,
    /// The source item it came from. Absent after combining nodes.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<usize>,
}

/// A file that could not be delivered.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RefusedFile {
    /// The name it would have had.
    pub name: String,
    /// Why it was refused.
    pub reason: String,
}

/// What an Output node delivered.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Delivery {
    /// The Output node.
    pub node_id: String,
    /// The delivered files, in item order.
    pub files: Vec<DeliveryFile>,
    /// Their total size.
    pub bytes: u64,
    /// The folder they were written to, for stores that write folders.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<PathBuf>,
    /// Files the store could not deliver, such as names that already exist.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub refused: Vec<RefusedFile>,
}

/// A file an Output node saves.
#[derive(Debug, Clone, Copy)]
pub struct SavedFile<'a> {
    /// The Output node.
    pub node_id: &'a str,
    /// The item's name, before it is made unique and safe.
    pub name: &'a str,
    /// The file's bytes.
    pub bytes: &'a [u8],
    /// The source item it came from.
    pub source: Option<usize>,
    /// The item's place in the run: its source index, then each node's output index.
    pub order: &'a [u64],
}

/// Why a store failed.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{message}")]
pub struct OutputError {
    /// What went wrong.
    pub message: String,
}

impl OutputError {
    fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
        }
    }

    fn io(action: &str, path: &Path, error: &io::Error) -> Self {
        Self::new(format!("Could not {action} {}: {error}", path.display()))
    }
}

/// Saves the files Output nodes write and delivers them.
pub trait OutputStore: Send + Sync {
    /// Saves one file. Called from worker threads.
    fn write(&self, file: SavedFile<'_>) -> Result<(), OutputError>;
    /// Delivers every file an Output node saved, once no more can arrive.
    fn deliver(&self, node_id: &str) -> Result<Delivery, OutputError>;
}

/// Sorts saved entries by item order and gives them unique names.
fn resolve_names<T>(mut entries: Vec<(Vec<u64>, String, T)>) -> Vec<(String, T)> {
    entries.sort_by(|a, b| a.0.cmp(&b.0));
    let mut resolver = NameResolver::new();
    entries
        .into_iter()
        .map(|(_, name, value)| (resolver.resolve(&name), value))
        .collect()
}

struct MemoryEntry {
    bytes: Vec<u8>,
    source: Option<usize>,
}

/// Files written so far, by Output node id: each file's item order, its name and its bytes as `T`.
type WrittenFiles<T> = Mutex<HashMap<String, Vec<(Vec<u64>, String, T)>>>;

/// Delivered files by Output node id, each with its resolved name and bytes.
type DeliveredFiles = Mutex<HashMap<String, Vec<(String, Vec<u8>)>>>;

/// Keeps delivered files in memory. Used by tests and by callers that want the bytes back.
#[derive(Default)]
pub struct MemoryOutput {
    written: WrittenFiles<MemoryEntry>,
    delivered: DeliveredFiles,
}

impl MemoryOutput {
    /// An empty store.
    pub fn new() -> Self {
        Self::default()
    }

    /// The files an Output node delivered, with their resolved names, in item order.
    pub fn files(&self, node_id: &str) -> Vec<(String, Vec<u8>)> {
        self.delivered
            .lock()
            .ok()
            .and_then(|delivered| delivered.get(node_id).cloned())
            .unwrap_or_default()
    }
}

impl OutputStore for MemoryOutput {
    fn write(&self, file: SavedFile<'_>) -> Result<(), OutputError> {
        let mut written = self
            .written
            .lock()
            .map_err(|_| OutputError::new("The output store is unavailable."))?;
        written.entry(file.node_id.to_owned()).or_default().push((
            file.order.to_vec(),
            file.name.to_owned(),
            MemoryEntry {
                bytes: file.bytes.to_vec(),
                source: file.source,
            },
        ));
        Ok(())
    }

    fn deliver(&self, node_id: &str) -> Result<Delivery, OutputError> {
        let entries = self
            .written
            .lock()
            .map_err(|_| OutputError::new("The output store is unavailable."))?
            .remove(node_id)
            .unwrap_or_default();
        let resolved = resolve_names(entries);
        let files: Vec<DeliveryFile> = resolved
            .iter()
            .map(|(name, entry)| DeliveryFile {
                name: name.clone(),
                size: entry.bytes.len() as u64,
                source: entry.source,
            })
            .collect();
        let bytes = files.iter().map(|file| file.size).sum();
        let kept = resolved
            .into_iter()
            .map(|(name, entry)| (name, entry.bytes))
            .collect();
        self.delivered
            .lock()
            .map_err(|_| OutputError::new("The output store is unavailable."))?
            .insert(node_id.to_owned(), kept);
        Ok(Delivery {
            node_id: node_id.to_owned(),
            files,
            bytes,
            folder: None,
            refused: Vec::new(),
        })
    }
}

/// How a [`DirectoryOutput`] writes.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct DirectoryOptions {
    /// Replace files that already exist. Without it, a file that exists is refused.
    pub overwrite: bool,
    /// Give each Output node its own folder, named after the node's id. Used when a pipeline
    /// has several Output nodes, so their files cannot collide.
    pub folder_per_node: bool,
}

struct Staged {
    path: PathBuf,
    size: u64,
    source: Option<usize>,
}

/// Writes delivered files into a folder, and never outside it.
///
/// Files are staged in a hidden folder inside the target as they arrive, then moved into place
/// when their Output node delivers. Delivery refuses to follow symbolic links, refuses to replace
/// files unless asked to, and removes the staging folder when the store is dropped.
pub struct DirectoryOutput {
    root: PathBuf,
    staging: PathBuf,
    options: DirectoryOptions,
    next: AtomicU64,
    written: WrittenFiles<Staged>,
}

/// The staging folder's name starts with this, followed by a run-unique suffix.
pub const STAGING_PREFIX: &str = ".hexlode-run-";

impl DirectoryOutput {
    /// A store writing into `root`, which is created when missing.
    pub fn create(root: &Path, options: DirectoryOptions) -> Result<Self, OutputError> {
        fs::create_dir_all(root).map_err(|error| OutputError::io("create", root, &error))?;
        let root = root
            .canonicalize()
            .map_err(|error| OutputError::io("open", root, &error))?;
        if !root.is_dir() {
            return Err(OutputError::new(format!(
                "{} is not a folder.",
                root.display()
            )));
        }
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_nanos());
        let staging = root.join(format!("{STAGING_PREFIX}{}-{stamp:x}", std::process::id()));
        fs::create_dir(&staging).map_err(|error| OutputError::io("create", &staging, &error))?;
        Ok(Self {
            root,
            staging,
            options,
            next: AtomicU64::new(0),
            written: Mutex::new(HashMap::new()),
        })
    }

    /// The folder files are delivered into.
    pub fn root(&self) -> &Path {
        &self.root
    }

    fn delivery_folder(&self, node_id: &str) -> Result<PathBuf, OutputError> {
        if !self.options.folder_per_node {
            return Ok(self.root.clone());
        }
        let folder = NameResolver::new().resolve(node_id).replace('/', "-");
        ensure_folders(&self.root, &folder)
    }

    fn place(&self, staged: &Path, target: &Path) -> Result<(), String> {
        if let Ok(existing) = fs::symlink_metadata(target) {
            if existing.file_type().is_symlink() || existing.is_dir() {
                return Err("a folder or link with this name already exists".to_owned());
            }
            if !self.options.overwrite {
                return Err("a file with this name already exists".to_owned());
            }
            return fs::rename(staged, target).map_err(|error| error.to_string());
        }
        match fs::hard_link(staged, target) {
            Ok(()) => fs::remove_file(staged).map_err(|error| error.to_string()),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                Err("a file with this name already exists".to_owned())
            }
            // Some file systems have no hard links: copy into a file that must be new.
            Err(_) => {
                let mut source = File::open(staged).map_err(|error| error.to_string())?;
                let mut file = OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(target)
                    .map_err(|error| error.to_string())?;
                io::copy(&mut source, &mut file).map_err(|error| error.to_string())?;
                file.flush().map_err(|error| error.to_string())?;
                fs::remove_file(staged).map_err(|error| error.to_string())
            }
        }
    }
}

/// Creates each folder of `relative` under `root`, refusing links and files on the way.
fn ensure_folders(root: &Path, relative: &str) -> Result<PathBuf, OutputError> {
    let mut path = root.to_path_buf();
    for segment in relative.split('/').filter(|segment| !segment.is_empty()) {
        path.push(segment);
        match fs::symlink_metadata(&path) {
            Ok(metadata) if metadata.is_dir() && !metadata.file_type().is_symlink() => {}
            Ok(_) => {
                return Err(OutputError::new(format!(
                    "{} is not a folder Hexlode may write into.",
                    path.display()
                )));
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => match fs::create_dir(&path) {
                Ok(()) => {}
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                    let metadata = fs::symlink_metadata(&path)
                        .map_err(|error| OutputError::io("open", &path, &error))?;
                    if !metadata.is_dir() || metadata.file_type().is_symlink() {
                        return Err(OutputError::new(format!(
                            "{} is not a folder Hexlode may write into.",
                            path.display()
                        )));
                    }
                }
                Err(error) => return Err(OutputError::io("create", &path, &error)),
            },
            Err(error) => return Err(OutputError::io("open", &path, &error)),
        }
    }
    Ok(path)
}

impl OutputStore for DirectoryOutput {
    fn write(&self, file: SavedFile<'_>) -> Result<(), OutputError> {
        let number = self.next.fetch_add(1, Ordering::Relaxed);
        let path = self.staging.join(format!("{number}.part"));
        let mut staged =
            File::create_new(&path).map_err(|error| OutputError::io("create", &path, &error))?;
        staged
            .write_all(file.bytes)
            .and_then(|()| staged.flush())
            .map_err(|error| OutputError::io("write", &path, &error))?;
        let mut written = self
            .written
            .lock()
            .map_err(|_| OutputError::new("The output store is unavailable."))?;
        written.entry(file.node_id.to_owned()).or_default().push((
            file.order.to_vec(),
            file.name.to_owned(),
            Staged {
                path,
                size: file.bytes.len() as u64,
                source: file.source,
            },
        ));
        Ok(())
    }

    fn deliver(&self, node_id: &str) -> Result<Delivery, OutputError> {
        let entries = self
            .written
            .lock()
            .map_err(|_| OutputError::new("The output store is unavailable."))?
            .remove(node_id)
            .unwrap_or_default();
        let folder = self.delivery_folder(node_id)?;
        let mut files = Vec::new();
        let mut refused = Vec::new();
        for (name, staged) in resolve_names(entries) {
            let (parent, leaf) = name.rsplit_once('/').unwrap_or(("", name.as_str()));
            let placed = ensure_folders(&folder, parent)
                .map_err(|error| error.message)
                .and_then(|directory| self.place(&staged.path, &directory.join(leaf)));
            match placed {
                Ok(()) => files.push(DeliveryFile {
                    name,
                    size: staged.size,
                    source: staged.source,
                }),
                Err(reason) => refused.push(RefusedFile { name, reason }),
            }
        }
        Ok(Delivery {
            node_id: node_id.to_owned(),
            bytes: files.iter().map(|file| file.size).sum(),
            files,
            folder: Some(folder),
            refused,
        })
    }
}

impl Drop for DirectoryOutput {
    fn drop(&mut self) {
        // Staged files left behind belong to items that were never delivered.
        let _ = fs::remove_dir_all(&self.staging);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn save<'a>(
        node_id: &'a str,
        name: &'a str,
        bytes: &'a [u8],
        order: &'a [u64],
    ) -> SavedFile<'a> {
        SavedFile {
            node_id,
            name,
            bytes,
            source: order.first().map(|first| *first as usize),
            order,
        }
    }

    #[test]
    fn memory_deliveries_follow_item_order() {
        let store = MemoryOutput::new();
        store.write(save("out", "b.png", b"22", &[1])).unwrap();
        store.write(save("out", "a.png", b"1", &[0, 1])).unwrap();
        store.write(save("out", "a.png", b"333", &[0])).unwrap();
        let delivery = store.deliver("out").unwrap();
        let names: Vec<_> = delivery
            .files
            .iter()
            .map(|file| file.name.as_str())
            .collect();
        assert_eq!(names, ["a.png", "a-2.png", "b.png"]);
        assert_eq!(delivery.bytes, 6);
        assert_eq!(store.files("out")[0], ("a.png".to_owned(), b"333".to_vec()));
        assert_eq!(
            store.deliver("other").unwrap().files,
            [] as [DeliveryFile; 0]
        );
    }

    #[test]
    fn folders_receive_files_and_staging_is_removed() {
        let temp = tempfile::tempdir().unwrap();
        let store = DirectoryOutput::create(temp.path(), DirectoryOptions::default()).unwrap();
        store.write(save("out", "trip/a.png", b"1", &[0])).unwrap();
        store.write(save("out", "../b.png", b"2", &[1])).unwrap();
        let delivery = store.deliver("out").unwrap();
        assert_eq!(delivery.refused, [] as [RefusedFile; 0]);
        assert_eq!(fs::read(temp.path().join("trip/a.png")).unwrap(), b"1");
        assert_eq!(fs::read(temp.path().join("b.png")).unwrap(), b"2");
        drop(store);
        let left: Vec<_> = fs::read_dir(temp.path())
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert!(left.iter().all(|name| !name.starts_with(STAGING_PREFIX)));
    }

    #[test]
    fn existing_files_are_kept_unless_overwriting() {
        let temp = tempfile::tempdir().unwrap();
        fs::write(temp.path().join("a.png"), b"old").unwrap();
        let store = DirectoryOutput::create(temp.path(), DirectoryOptions::default()).unwrap();
        store.write(save("out", "a.png", b"new", &[0])).unwrap();
        let delivery = store.deliver("out").unwrap();
        assert_eq!(delivery.refused.len(), 1);
        assert_eq!(fs::read(temp.path().join("a.png")).unwrap(), b"old");

        let options = DirectoryOptions {
            overwrite: true,
            folder_per_node: false,
        };
        let store = DirectoryOutput::create(temp.path(), options).unwrap();
        store.write(save("out", "a.png", b"new", &[0])).unwrap();
        assert_eq!(
            store.deliver("out").unwrap().refused,
            [] as [RefusedFile; 0]
        );
        assert_eq!(fs::read(temp.path().join("a.png")).unwrap(), b"new");
    }

    #[cfg(unix)]
    #[test]
    fn links_are_never_followed() {
        let temp = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), temp.path().join("trip")).unwrap();
        let options = DirectoryOptions {
            overwrite: true,
            folder_per_node: false,
        };
        let store = DirectoryOutput::create(temp.path(), options).unwrap();
        store.write(save("out", "trip/a.png", b"1", &[0])).unwrap();
        let delivery = store.deliver("out").unwrap();
        assert_eq!(delivery.refused.len(), 1);
        assert!(fs::read_dir(outside.path()).unwrap().next().is_none());
    }

    #[test]
    fn several_output_nodes_get_their_own_folders() {
        let temp = tempfile::tempdir().unwrap();
        let options = DirectoryOptions {
            overwrite: false,
            folder_per_node: true,
        };
        let store = DirectoryOutput::create(temp.path(), options).unwrap();
        store.write(save("web", "a.png", b"1", &[0])).unwrap();
        store.write(save("print", "a.png", b"2", &[0])).unwrap();
        store.deliver("web").unwrap();
        store.deliver("print").unwrap();
        assert_eq!(fs::read(temp.path().join("web/a.png")).unwrap(), b"1");
        assert_eq!(fs::read(temp.path().join("print/a.png")).unwrap(), b"2");
    }
}
