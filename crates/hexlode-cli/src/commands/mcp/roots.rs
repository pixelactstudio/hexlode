//! The folders an MCP client may reach. Every path a tool takes is made absolute and canonical,
//! following symbolic links, and must then lie inside one of them.

use std::io;
use std::path::{Path, PathBuf};

use crate::exit::{Exit, Failure};
use crate::paths::resolve;

/// The longest path a tool takes, in bytes.
pub const MAX_PATH_BYTES: usize = 4096;

/// The canonical folders a session may read from and write into.
#[derive(Debug, Clone, Default)]
pub struct AllowedRoots {
    roots: Vec<PathBuf>,
}

fn outside(path: &str) -> Failure {
    Failure::new(
        Exit::Usage,
        "path_not_allowed",
        format!(
            "{path} is outside the folders this server may use. Start it with --allow for that folder."
        ),
    )
}

impl AllowedRoots {
    /// The folders `--allow` names. Each must exist and be a folder.
    pub fn new(folders: &[PathBuf]) -> Result<Self, Failure> {
        let mut roots = Vec::with_capacity(folders.len());
        for folder in folders {
            let root = folder.canonicalize().map_err(|error| {
                Failure::new(
                    Exit::Usage,
                    "allow_invalid",
                    format!("{} cannot be allowed: {error}.", folder.display()),
                )
            })?;
            if !root.is_dir() {
                return Err(Failure::new(
                    Exit::Usage,
                    "allow_invalid",
                    format!("{} is not a folder.", folder.display()),
                ));
            }
            roots.push(root);
        }
        Ok(Self { roots })
    }

    /// Whether no folder is allowed.
    pub fn is_empty(&self) -> bool {
        self.roots.is_empty()
    }

    /// Whether a canonical path lies inside an allowed folder.
    pub fn contains(&self, canonical: &Path) -> bool {
        self.roots.iter().any(|root| canonical.starts_with(root))
    }

    fn checked_text(&self, path: &str) -> Result<PathBuf, Failure> {
        if self.roots.is_empty() {
            return Err(Failure::new(
                Exit::Usage,
                "no_allowed_folders",
                "This server may not touch files. Start it with --allow <folder>.",
            ));
        }
        if path.is_empty() || path.len() > MAX_PATH_BYTES || path.contains('\0') {
            return Err(Failure::new(
                Exit::Usage,
                "invalid_path",
                format!("A path must be 1 to {MAX_PATH_BYTES} bytes, without NUL characters."),
            ));
        }
        let candidate = PathBuf::from(path);
        if !candidate.is_absolute() {
            return Err(Failure::new(
                Exit::Usage,
                "invalid_path",
                format!("{path} is not an absolute path."),
            ));
        }
        Ok(candidate)
    }

    /// The canonical form of a path that exists, inside an allowed folder.
    pub fn existing(&self, path: &str) -> Result<PathBuf, Failure> {
        let candidate = self.checked_text(path)?;
        let canonical = candidate.canonicalize().map_err(|error| {
            // Whether a path outside the allowed folders exists is not told: a missing path is
            // judged by the nearest folder above it that exists.
            let inside = resolve(&candidate).is_ok_and(|resolved| self.contains(&resolved));
            if !inside {
                outside(path)
            } else if error.kind() == io::ErrorKind::NotFound {
                Failure::new(
                    Exit::Input,
                    "input_missing",
                    format!("{path} does not exist."),
                )
            } else {
                Failure::new(
                    Exit::Input,
                    "input_unreadable",
                    format!("{path} could not be read: {error}."),
                )
            }
        })?;
        if !self.contains(&canonical) {
            return Err(outside(path));
        }
        Ok(canonical)
    }

    /// Whether the nearest folder above `candidate` that exists lies inside an allowed folder.
    fn nearest_existing_is_inside(&self, candidate: &Path) -> bool {
        candidate
            .ancestors()
            .find_map(|ancestor| ancestor.canonicalize().ok())
            .is_some_and(|existing| self.contains(&existing))
    }

    /// The canonical form of a folder that may not exist yet, inside an allowed folder.
    pub fn folder(&self, path: &str) -> Result<PathBuf, Failure> {
        let candidate = self.checked_text(path)?;
        let resolved = resolve(&candidate).map_err(|error| {
            // Like `existing`, nothing is told about a path outside the allowed folders.
            if !self.nearest_existing_is_inside(&candidate) {
                return outside(path);
            }
            Failure::new(
                Exit::Output,
                "output_failed",
                format!("{path} cannot be used: {error}"),
            )
        })?;
        if !self.contains(&resolved) {
            return Err(outside(path));
        }
        Ok(resolved)
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    fn text(path: &Path) -> String {
        path.to_str().unwrap().to_owned()
    }

    #[test]
    fn paths_inside_are_canonical_and_paths_outside_are_refused() {
        let allowed = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        fs::write(allowed.path().join("a.png"), b"x").unwrap();
        fs::write(other.path().join("b.png"), b"x").unwrap();
        let roots = AllowedRoots::new(&[allowed.path().to_path_buf()]).unwrap();
        let inside = roots
            .existing(&text(&allowed.path().join("a.png")))
            .unwrap();
        assert_eq!(inside, allowed.path().canonicalize().unwrap().join("a.png"));
        let failure = roots
            .existing(&text(&other.path().join("b.png")))
            .unwrap_err();
        assert_eq!(failure.code, "path_not_allowed");
        let sneaky = allowed
            .path()
            .join("..")
            .join(other.path().file_name().unwrap())
            .join("b.png");
        assert_eq!(
            roots.existing(&text(&sneaky)).unwrap_err().code,
            "path_not_allowed"
        );
        assert_eq!(
            roots.existing("relative/a.png").unwrap_err().code,
            "invalid_path"
        );
        assert_eq!(
            roots
                .folder(&text(&other.path().join("new")))
                .unwrap_err()
                .code,
            "path_not_allowed"
        );
        let new = roots
            .folder(&text(&allowed.path().join("out/nested")))
            .unwrap();
        assert!(new.starts_with(allowed.path().canonicalize().unwrap()));
    }

    #[test]
    fn folders_outside_that_cannot_be_resolved_tell_nothing() {
        let allowed = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        fs::write(allowed.path().join("file"), b"x").unwrap();
        fs::write(other.path().join("file"), b"x").unwrap();
        let roots = AllowedRoots::new(&[allowed.path().to_path_buf()]).unwrap();
        // A file where a folder should be, and `..` inside a missing folder, fail to resolve.
        for outside in [
            other.path().join("file/out"),
            other.path().join("missing/../out"),
        ] {
            let failure = roots.folder(&text(&outside)).unwrap_err();
            assert_eq!(failure.code, "path_not_allowed");
            assert!(!failure.message.contains("directory"));
        }
        let inside = roots
            .folder(&text(&allowed.path().join("file/out")))
            .unwrap_err();
        assert_eq!(inside.code, "output_failed");
    }

    #[test]
    fn without_allowed_folders_every_path_is_refused() {
        let roots = AllowedRoots::new(&[]).unwrap();
        assert!(roots.is_empty());
        assert_eq!(
            roots.existing("/tmp").unwrap_err().code,
            "no_allowed_folders"
        );
        assert!(AllowedRoots::new(&[PathBuf::from("/no/such/folder")]).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn links_that_lead_out_are_refused() {
        let allowed = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        fs::write(other.path().join("secret.png"), b"x").unwrap();
        std::os::unix::fs::symlink(
            other.path().join("secret.png"),
            allowed.path().join("link.png"),
        )
        .unwrap();
        std::os::unix::fs::symlink(other.path(), allowed.path().join("elsewhere")).unwrap();
        let roots = AllowedRoots::new(&[allowed.path().to_path_buf()]).unwrap();
        assert_eq!(
            roots
                .existing(&text(&allowed.path().join("link.png")))
                .unwrap_err()
                .code,
            "path_not_allowed"
        );
        let through = allowed.path().join("elsewhere/out");
        assert_eq!(
            roots.folder(&text(&through)).unwrap_err().code,
            "path_not_allowed"
        );
    }
}
