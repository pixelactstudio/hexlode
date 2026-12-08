//! Finds the files a run takes from the paths on the command line.
//!
//! A file named on the command line is always taken, under its own name. A folder is read
//! recursively in name order, and its files keep their path inside it, starting with the
//! folder's name (`photos/2024/beach.jpg`), as when a folder is dropped on the browser. Hidden
//! entries and symbolic links inside folders are left out, so a walk never leaves the folders it
//! was given.

use std::fs;
use std::path::{Path, PathBuf};

use globset::{GlobBuilder, GlobSet, GlobSetBuilder};

use crate::exit::{Exit, Failure};

/// Extensions folders give when no pattern is set: the formats Hexlode decodes.
pub const IMAGE_EXTENSIONS: [&str; 11] = [
    "jpg", "jpeg", "jpe", "jfif", "png", "webp", "avif", "jxl", "qoi", "heic", "heif",
];

/// How deep a folder walk goes.
pub const MAX_DEPTH: usize = 64;

/// A file a run takes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InputFile {
    /// Where it is.
    pub path: PathBuf,
    /// The item name: its file name, or its path from the folder that was named.
    pub name: String,
}

/// Which files folders give.
#[derive(Debug, Clone)]
pub struct InputRules {
    globs: Option<GlobSet>,
    skip: Option<PathBuf>,
    max_files: usize,
}

impl InputRules {
    /// Rules from `--glob` patterns. `skip` is a folder never read, such as the output folder,
    /// given as a canonical path. More than `max_files` files is refused.
    pub fn new(
        patterns: &[String],
        skip: Option<PathBuf>,
        max_files: usize,
    ) -> Result<Self, Failure> {
        let globs = if patterns.is_empty() {
            None
        } else {
            let mut builder = GlobSetBuilder::new();
            for pattern in patterns {
                let glob = GlobBuilder::new(pattern)
                    .case_insensitive(true)
                    .build()
                    .map_err(|error| invalid_glob(pattern, &error))?;
                builder.add(glob);
            }
            Some(builder.build().map_err(|error| invalid_glob("", &error))?)
        };
        Ok(Self {
            globs,
            skip,
            max_files,
        })
    }

    /// Whether a folder gives the file at this path inside it.
    pub fn takes(&self, relative: &str) -> bool {
        match &self.globs {
            Some(globs) => globs.is_match(relative),
            None => has_image_extension(relative),
        }
    }

    fn skips(&self, folder: &Path) -> bool {
        self.skip
            .as_deref()
            .is_some_and(|skip| folder.starts_with(skip))
    }
}

fn invalid_glob(pattern: &str, error: &globset::Error) -> Failure {
    Failure::new(
        Exit::Usage,
        "invalid_glob",
        format!("The pattern {pattern} is not valid: {error}."),
    )
}

fn has_image_extension(name: &str) -> bool {
    name.rsplit_once('.').is_some_and(|(_, extension)| {
        IMAGE_EXTENSIONS
            .iter()
            .any(|known| known.eq_ignore_ascii_case(extension))
    })
}

fn display_name(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn unreadable(path: &Path, error: &std::io::Error) -> Failure {
    Failure::new(
        Exit::Input,
        "input_unreadable",
        format!("{} could not be read: {error}.", path.display()),
    )
}

/// The files the paths give, in the order they were named.
pub fn collect(paths: &[PathBuf], rules: &InputRules) -> Result<Vec<InputFile>, Failure> {
    let mut files = Vec::new();
    for path in paths {
        let metadata = fs::metadata(path).map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                Failure::new(
                    Exit::Input,
                    "input_missing",
                    format!("{} does not exist.", path.display()),
                )
            } else {
                unreadable(path, &error)
            }
        })?;
        if metadata.is_dir() {
            let folder = path
                .canonicalize()
                .map_err(|error| unreadable(path, &error))?;
            if !rules.skips(&folder) {
                let prefix = display_name(&folder);
                walk(&folder, &prefix, 0, rules, &mut files)?;
            }
        } else if metadata.is_file() {
            files.push(InputFile {
                path: path.clone(),
                name: display_name(path),
            });
        } else {
            return Err(Failure::new(
                Exit::Input,
                "input_unreadable",
                format!("{} is not a file or folder.", path.display()),
            ));
        }
        check_count(&files, rules)?;
    }
    Ok(files)
}

fn check_count(files: &[InputFile], rules: &InputRules) -> Result<(), Failure> {
    if files.len() > rules.max_files {
        return Err(Failure::new(
            Exit::Input,
            "too_many_inputs",
            format!("A run takes at most {} files.", rules.max_files),
        ));
    }
    Ok(())
}

fn walk(
    folder: &Path,
    relative: &str,
    depth: usize,
    rules: &InputRules,
    files: &mut Vec<InputFile>,
) -> Result<(), Failure> {
    if depth > MAX_DEPTH {
        return Err(Failure::new(
            Exit::Input,
            "input_too_deep",
            format!(
                "{} is more than {MAX_DEPTH} folders deep.",
                folder.display()
            ),
        ));
    }
    let mut entries = Vec::new();
    for entry in fs::read_dir(folder).map_err(|error| unreadable(folder, &error))? {
        let entry = entry.map_err(|error| unreadable(folder, &error))?;
        let kind = entry
            .file_type()
            .map_err(|error| unreadable(&entry.path(), &error))?;
        entries.push((
            entry.file_name().to_string_lossy().into_owned(),
            entry.path(),
            kind,
        ));
    }
    entries.sort_by(|a, b| a.0.cmp(&b.0));
    for (name, path, kind) in entries {
        if name.starts_with('.') || kind.is_symlink() {
            continue;
        }
        let inside = if relative.is_empty() {
            name
        } else {
            format!("{relative}/{name}")
        };
        if kind.is_dir() {
            if !rules.skips(&path) {
                walk(&path, &inside, depth + 1, rules, files)?;
            }
        } else if kind.is_file() {
            // Patterns match the path inside the named folder, without the folder's own name.
            let below = inside
                .split_once('/')
                .map_or(inside.as_str(), |(_, rest)| rest);
            if rules.takes(below) {
                files.push(InputFile { path, name: inside });
                check_count(files, rules)?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tree() -> tempfile::TempDir {
        let root = tempfile::tempdir().unwrap();
        let photos = root.path().join("photos");
        fs::create_dir_all(photos.join("2024/summer")).unwrap();
        fs::create_dir_all(photos.join(".cache")).unwrap();
        for file in [
            "b.PNG",
            "a.jpg",
            "notes.txt",
            ".hidden.png",
            "2024/c.webp",
            "2024/summer/d.png",
            ".cache/e.png",
        ] {
            fs::write(photos.join(file), b"x").unwrap();
        }
        root
    }

    fn names(files: &[InputFile]) -> Vec<&str> {
        files.iter().map(|file| file.name.as_str()).collect()
    }

    #[test]
    fn folders_give_their_images_in_name_order() {
        let root = tree();
        let rules = InputRules::new(&[], None, 100).unwrap();
        let files = collect(&[root.path().join("photos")], &rules).unwrap();
        assert_eq!(
            names(&files),
            [
                "photos/2024/c.webp",
                "photos/2024/summer/d.png",
                "photos/a.jpg",
                "photos/b.PNG"
            ]
        );
    }

    #[test]
    fn patterns_match_inside_the_folder_ignoring_case() {
        let root = tree();
        let rules = InputRules::new(&["*.png".to_owned()], None, 100).unwrap();
        let files = collect(&[root.path().join("photos")], &rules).unwrap();
        assert_eq!(names(&files), ["photos/2024/summer/d.png", "photos/b.PNG"]);
        let rules =
            InputRules::new(&["2024/*.webp".to_owned(), "*.txt".to_owned()], None, 100).unwrap();
        let files = collect(&[root.path().join("photos")], &rules).unwrap();
        assert_eq!(names(&files), ["photos/2024/c.webp", "photos/notes.txt"]);
    }

    #[test]
    fn named_files_are_always_taken() {
        let root = tree();
        let rules = InputRules::new(&["*.png".to_owned()], None, 100).unwrap();
        let files = collect(&[root.path().join("photos/notes.txt")], &rules).unwrap();
        assert_eq!(names(&files), ["notes.txt"]);
    }

    #[test]
    fn the_skipped_folder_is_never_read() {
        let root = tree();
        let skip = root.path().join("photos/2024").canonicalize().unwrap();
        let rules = InputRules::new(&[], Some(skip), 100).unwrap();
        let files = collect(&[root.path().join("photos")], &rules).unwrap();
        assert_eq!(names(&files), ["photos/a.jpg", "photos/b.PNG"]);
    }

    #[test]
    fn missing_paths_bad_patterns_and_too_many_files_fail() {
        let root = tree();
        let rules = InputRules::new(&[], None, 100).unwrap();
        let failure = collect(&[root.path().join("nope.jpg")], &rules).unwrap_err();
        assert_eq!(
            (failure.exit, failure.code.as_str()),
            (Exit::Input, "input_missing")
        );
        let failure = InputRules::new(&["[".to_owned()], None, 100).unwrap_err();
        assert_eq!(
            (failure.exit, failure.code.as_str()),
            (Exit::Usage, "invalid_glob")
        );
        let rules = InputRules::new(&[], None, 2).unwrap();
        let failure = collect(&[root.path().join("photos")], &rules).unwrap_err();
        assert_eq!(failure.code, "too_many_inputs");
    }

    #[cfg(unix)]
    #[test]
    fn symbolic_links_inside_folders_are_not_followed() {
        let root = tree();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("secret.png"), b"x").unwrap();
        std::os::unix::fs::symlink(outside.path(), root.path().join("photos/link")).unwrap();
        std::os::unix::fs::symlink(
            outside.path().join("secret.png"),
            root.path().join("photos/secret.png"),
        )
        .unwrap();
        let rules = InputRules::new(&[], None, 100).unwrap();
        let files = collect(&[root.path().join("photos")], &rules).unwrap();
        assert!(names(&files).iter().all(|name| !name.contains("secret")));
    }
}
