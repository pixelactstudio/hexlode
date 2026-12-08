//! Resolves paths that may not exist yet, so commands can check where a folder will be before
//! they create it.

use std::ffi::OsString;
use std::io;
use std::path::{Component, Path, PathBuf};

/// The canonical form of a path whose last folders may not exist yet. The nearest ancestor that
/// exists is canonicalised, following symbolic links, and the missing rest is appended. The
/// missing rest may hold only plain names, never `..` or `.`.
pub fn resolve(path: &Path) -> io::Result<PathBuf> {
    let absolute = std::path::absolute(path)?;
    let mut missing: Vec<OsString> = Vec::new();
    let mut existing = absolute.as_path();
    loop {
        match existing.canonicalize() {
            Ok(mut resolved) => {
                for name in missing.iter().rev() {
                    resolved.push(name);
                }
                return Ok(resolved);
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                let Some(parent) = existing.parent() else {
                    return Err(error);
                };
                match existing.components().next_back() {
                    Some(Component::Normal(name)) => missing.push(name.to_owned()),
                    _ => {
                        return Err(io::Error::new(
                            io::ErrorKind::InvalidInput,
                            format!(
                                "{} names `..` or `.` inside a folder that does not exist yet.",
                                path.display()
                            ),
                        ));
                    }
                }
                existing = parent;
            }
            Err(error) => return Err(error),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    #[test]
    fn existing_paths_are_canonical_and_missing_names_are_appended() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path().canonicalize().unwrap();
        fs::create_dir(root.join("a")).unwrap();
        assert_eq!(resolve(&folder.path().join("a")).unwrap(), root.join("a"));
        assert_eq!(
            resolve(&folder.path().join("a/b/c")).unwrap(),
            root.join("a").join("b").join("c")
        );
        assert_eq!(
            resolve(&folder.path().join("a/../a/b")).unwrap(),
            root.join("a").join("b")
        );
    }

    #[test]
    fn dots_in_missing_folders_are_refused() {
        let folder = tempfile::tempdir().unwrap();
        let error = resolve(&folder.path().join("missing/../escape")).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::InvalidInput);
    }

    #[cfg(unix)]
    #[test]
    fn links_are_followed_to_where_they_lead() {
        let folder = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), folder.path().join("link")).unwrap();
        let resolved = resolve(&folder.path().join("link/new")).unwrap();
        assert_eq!(resolved, outside.path().canonicalize().unwrap().join("new"));
    }
}
