//! What `hexlode watch` remembers about the files it ran: their size and modified time, by their
//! path inside the watched folder. A state file keeps it between sessions.

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};

use crate::exit::{Exit, Failure};

/// The `format` field of a state file.
pub const STATE_FORMAT: &str = "hexlode-watch-state";
/// The version of the state file this build writes.
pub const STATE_VERSION: u32 = 1;
/// The largest state file read, in bytes.
pub const MAX_STATE_BYTES: u64 = 64 * 1024 * 1024;
/// The most files a session or a state file remembers.
pub const MAX_REMEMBERED: usize = 1_000_000;

/// A file's size and modified time. A file whose signature changed is run again.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Signature {
    /// Its size in bytes.
    pub size: u64,
    /// Its modified time, in nanoseconds since the Unix epoch.
    pub modified: u64,
}

impl Signature {
    /// The signature of a regular file. Folders, links and files that are gone have none.
    pub fn read(path: &Path) -> Option<Self> {
        let metadata = fs::symlink_metadata(path).ok()?;
        if !metadata.file_type().is_file() {
            return None;
        }
        let modified = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |elapsed| {
                u64::try_from(elapsed.as_nanos()).unwrap_or(u64::MAX)
            });
        Some(Self {
            size: metadata.len(),
            modified,
        })
    }
}

#[derive(Serialize, Deserialize)]
struct StateFile {
    format: String,
    version: u32,
    folder: PathBuf,
    files: BTreeMap<String, Signature>,
}

/// The files a session ran, by item name.
#[derive(Debug, Default)]
pub struct Remembered {
    files: BTreeMap<String, Signature>,
    full: bool,
}

impl Remembered {
    /// Whether this file was run as it is now.
    pub fn has(&self, name: &str, signature: Signature) -> bool {
        self.files.get(name) == Some(&signature)
    }

    /// Records a file that was run. Returns false once [`MAX_REMEMBERED`] files are recorded and
    /// this one is new.
    pub fn record(&mut self, name: &str, signature: Signature) -> bool {
        if self.files.len() >= MAX_REMEMBERED && !self.files.contains_key(name) {
            self.full = true;
            return false;
        }
        self.files.insert(name.to_owned(), signature);
        true
    }

    /// Whether a new file could not be recorded.
    pub fn is_full(&self) -> bool {
        self.full
    }

    /// How many files are recorded.
    pub fn len(&self) -> usize {
        self.files.len()
    }

    /// Whether no file is recorded.
    pub fn is_empty(&self) -> bool {
        self.files.is_empty()
    }

    /// Reads a state file written for `folder`. A missing file gives an empty record.
    pub fn load(path: &Path, folder: &Path) -> Result<Self, Failure> {
        let unreadable = |detail: String| {
            Failure::new(
                Exit::Input,
                "state_unreadable",
                format!(
                    "The state file {} could not be read: {detail}",
                    path.display()
                ),
            )
        };
        let file = match File::open(path) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(error) => return Err(unreadable(format!("{error}."))),
        };
        let mut bytes = Vec::new();
        file.take(MAX_STATE_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| unreadable(format!("{error}.")))?;
        if bytes.len() as u64 > MAX_STATE_BYTES {
            return Err(unreadable(format!(
                "it is larger than {} MB.",
                MAX_STATE_BYTES / 1024 / 1024
            )));
        }
        let state: StateFile = serde_json::from_slice(&bytes)
            .map_err(|error| unreadable(format!("it is not a watch state file ({error}).")))?;
        if state.format != STATE_FORMAT || state.version != STATE_VERSION {
            return Err(unreadable(
                "it is not a watch state file of this version.".to_owned(),
            ));
        }
        if state.files.len() > MAX_REMEMBERED {
            return Err(unreadable(format!(
                "it lists more than {MAX_REMEMBERED} files."
            )));
        }
        if state.folder != folder {
            return Err(Failure::new(
                Exit::Usage,
                "state_mismatch",
                format!(
                    "The state file {} belongs to the folder {}, not {}.",
                    path.display(),
                    state.folder.display(),
                    folder.display()
                ),
            ));
        }
        Ok(Self {
            files: state.files,
            full: false,
        })
    }

    /// Writes the record for `folder` into a state file, replacing it in one step.
    pub fn save(&self, path: &Path, folder: &Path) -> io::Result<()> {
        let state = StateFile {
            format: STATE_FORMAT.to_owned(),
            version: STATE_VERSION,
            folder: folder.to_path_buf(),
            files: self.files.clone(),
        };
        let text = serde_json::to_vec(&state).map_err(io::Error::other)?;
        let mut temporary = path.as_os_str().to_owned();
        temporary.push(format!(".{}.tmp", std::process::id()));
        let temporary = PathBuf::from(temporary);
        let written = File::create(&temporary)
            .and_then(|mut file| file.write_all(&text).and_then(|()| file.sync_all()))
            .and_then(|()| fs::rename(&temporary, path));
        if written.is_err() {
            // The partial file is of no use; the error that matters is the one returned.
            let _ = fs::remove_file(&temporary);
        }
        written
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ONE: Signature = Signature {
        size: 10,
        modified: 20,
    };

    #[test]
    fn signatures_tell_files_from_folders_and_changes() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("a.png");
        fs::write(&path, b"abc").unwrap();
        let first = Signature::read(&path).unwrap();
        assert_eq!(first.size, 3);
        assert!(first.modified > 0);
        fs::write(&path, b"abcd").unwrap();
        assert_ne!(Signature::read(&path), Some(first));
        assert_eq!(Signature::read(folder.path()), None);
        assert_eq!(Signature::read(&folder.path().join("gone.png")), None);
    }

    #[test]
    fn the_record_round_trips_through_its_file() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("state.json");
        let watched = folder.path().join("in");
        assert!(Remembered::load(&path, &watched).unwrap().is_empty());
        let mut record = Remembered::default();
        assert!(record.record("2024/a.png", ONE));
        record.save(&path, &watched).unwrap();
        let loaded = Remembered::load(&path, &watched).unwrap();
        assert!(loaded.has("2024/a.png", ONE));
        assert!(!loaded.has("2024/a.png", Signature { size: 11, ..ONE }));
        assert_eq!(loaded.len(), 1);
        // Only the state file is left: the temporary file was renamed into place.
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 1);
    }

    #[test]
    fn foreign_and_damaged_state_files_are_refused() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("state.json");
        let mut record = Remembered::default();
        record.record("a.png", ONE);
        record.save(&path, Path::new("/somewhere/else")).unwrap();
        let failure = Remembered::load(&path, Path::new("/watched")).unwrap_err();
        assert_eq!(
            (failure.exit, failure.code.as_str()),
            (Exit::Usage, "state_mismatch")
        );
        fs::write(&path, b"{ not json").unwrap();
        let failure = Remembered::load(&path, Path::new("/watched")).unwrap_err();
        assert_eq!(
            (failure.exit, failure.code.as_str()),
            (Exit::Input, "state_unreadable")
        );
    }
}
