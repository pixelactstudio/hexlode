//! `hexlode inspect`: reads an image and reports what it holds.

use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};

use hexlode_engine::ItemLimits;
use hexlode_engine::inspect::inspect_file;
use hexlode_engine::pixels::display_size;
use serde::Serialize;

use crate::cli::InspectArgs;
use crate::exit::{Exit, Failure};
use crate::report::{human_bytes, print_json, print_stdout};

/// The metadata blocks of an image, and the facts read from its EXIF block.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetadataSummary {
    /// The size of the EXIF block in bytes, absent when there is none.
    pub exif_bytes: Option<usize>,
    /// The size of the XMP packet in bytes, absent when there is none.
    pub xmp_bytes: Option<usize>,
    /// The size of the ICC colour profile in bytes, absent when there is none.
    pub icc_bytes: Option<usize>,
    /// The EXIF orientation tag, 1 when there is none.
    pub exif_orientation: u16,
    /// Whether the EXIF block holds location data.
    pub gps: bool,
    /// The EXIF artist.
    pub artist: Option<String>,
    /// The EXIF copyright notice.
    pub copyright: Option<String>,
}

/// What `hexlode inspect` found in a file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Inspection {
    /// The file.
    pub path: PathBuf,
    /// Its size in bytes.
    pub bytes: u64,
    /// Its format, as the pipeline file names formats, such as `jpeg`.
    pub format: &'static str,
    /// Stored width.
    pub width: u32,
    /// Stored height.
    pub height: u32,
    /// Width as a viewer shows it, after the orientation.
    pub display_width: u32,
    /// Height as a viewer shows it, after the orientation.
    pub display_height: u32,
    /// The orientation still to apply to the stored pixels, 1 to 8.
    pub orientation: u16,
    /// Whether any pixel is not fully opaque.
    pub alpha: bool,
    /// The metadata it carries.
    pub metadata: MetadataSummary,
}

fn read_bounded(path: &Path, max_bytes: u64) -> Result<Vec<u8>, Failure> {
    let unreadable = |error: std::io::Error| {
        let (code, text) = if error.kind() == std::io::ErrorKind::NotFound {
            ("input_missing", "does not exist".to_owned())
        } else {
            ("input_unreadable", format!("could not be read: {error}"))
        };
        Failure::new(Exit::Input, code, format!("{} {text}.", path.display()))
    };
    let too_large = || {
        Failure::new(
            Exit::Input,
            "file_too_large",
            format!(
                "{} is larger than {}.",
                path.display(),
                human_bytes(max_bytes)
            ),
        )
    };
    let file = File::open(path).map_err(unreadable)?;
    let metadata = file.metadata().map_err(unreadable)?;
    if !metadata.is_file() {
        return Err(Failure::new(
            Exit::Input,
            "input_unreadable",
            format!("{} is not a file.", path.display()),
        ));
    }
    if metadata.len() > max_bytes {
        return Err(too_large());
    }
    // The file may grow while it is read, so the read is bounded too.
    let mut bytes = Vec::new();
    file.take(max_bytes + 1)
        .read_to_end(&mut bytes)
        .map_err(unreadable)?;
    if bytes.len() as u64 > max_bytes {
        return Err(too_large());
    }
    Ok(bytes)
}

/// Reads and decodes an image within the limits, and reports what it holds.
pub fn inspect_path(path: &Path, limits: &ItemLimits) -> Result<Inspection, Failure> {
    let bytes = read_bounded(path, limits.max_input_bytes)?;
    let file = inspect_file(&bytes, limits).map_err(|error| {
        Failure::new(
            Exit::Input,
            error.code,
            format!("{}: {}", path.display(), error.message),
        )
    })?;
    let (display_width, display_height) = display_size(file.width, file.height, file.orientation);
    let size = |block: Option<&std::sync::Arc<[u8]>>| block.map(|block| block.len());
    Ok(Inspection {
        path: path.to_path_buf(),
        bytes: bytes.len() as u64,
        format: file.format.as_str(),
        width: file.width,
        height: file.height,
        display_width,
        display_height,
        orientation: file.orientation,
        alpha: file.pixels.has_transparency(),
        metadata: MetadataSummary {
            exif_bytes: size(file.metadata.exif.as_ref()),
            xmp_bytes: size(file.metadata.xmp.as_ref()),
            icc_bytes: size(file.metadata.icc.as_ref()),
            exif_orientation: file.exif_orientation(),
            gps: file.has_gps(),
            artist: file.artist(),
            copyright: file.copyright(),
        },
    })
}

/// The lines people read.
pub fn lines(inspection: &Inspection) -> Vec<String> {
    let mut lines = vec![format!(
        "{}: {}, {} × {}, {}",
        inspection.path.display(),
        inspection.format,
        inspection.width,
        inspection.height,
        human_bytes(inspection.bytes)
    )];
    if inspection.orientation != 1 {
        lines.push(format!(
            "Orientation {}: shown as {} × {}.",
            inspection.orientation, inspection.display_width, inspection.display_height
        ));
    }
    let transparency = if inspection.alpha { "yes" } else { "no" };
    lines.push(format!("Transparency: {transparency}."));
    let metadata = &inspection.metadata;
    let blocks: Vec<String> = [
        ("EXIF", metadata.exif_bytes),
        ("XMP", metadata.xmp_bytes),
        ("ICC profile", metadata.icc_bytes),
    ]
    .into_iter()
    .filter_map(|(name, bytes)| {
        bytes.map(|bytes| format!("{name} ({})", human_bytes(bytes as u64)))
    })
    .collect();
    if blocks.is_empty() {
        lines.push("Metadata: none.".to_owned());
    } else {
        lines.push(format!("Metadata: {}.", blocks.join(", ")));
    }
    if metadata.gps {
        lines.push("The EXIF block holds location data.".to_owned());
    }
    if let Some(artist) = &metadata.artist {
        lines.push(format!("Artist: {artist}"));
    }
    if let Some(copyright) = &metadata.copyright {
        lines.push(format!("Copyright: {copyright}"));
    }
    lines
}

/// Inspects the file and prints what it holds.
pub fn command(args: &InspectArgs) -> Result<Exit, Failure> {
    let inspection = inspect_path(&args.file, &ItemLimits::default())?;
    if args.json {
        print_json(&inspection)?;
    } else {
        print_stdout(&lines(&inspection).join("\n"))?;
    }
    Ok(Exit::Ok)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn inspection() -> Inspection {
        Inspection {
            path: PathBuf::from("in/photo.jpg"),
            bytes: 2048,
            format: "jpeg",
            width: 48,
            height: 32,
            display_width: 32,
            display_height: 48,
            orientation: 6,
            alpha: false,
            metadata: MetadataSummary {
                exif_bytes: Some(1536),
                xmp_bytes: None,
                icc_bytes: None,
                exif_orientation: 6,
                gps: true,
                artist: None,
                copyright: Some("Studio".to_owned()),
            },
        }
    }

    #[test]
    fn people_read_size_orientation_and_metadata() {
        assert_eq!(
            lines(&inspection()),
            [
                "in/photo.jpg: jpeg, 48 × 32, 2.0 KB",
                "Orientation 6: shown as 32 × 48.",
                "Transparency: no.",
                "Metadata: EXIF (1.5 KB).",
                "The EXIF block holds location data.",
                "Copyright: Studio",
            ]
        );
    }

    #[test]
    fn json_uses_camel_case_and_null_for_missing_blocks() {
        let json = serde_json::to_value(inspection()).unwrap();
        assert_eq!(json["displayWidth"], 32);
        assert_eq!(json["metadata"]["exifBytes"], 1536);
        assert!(json["metadata"]["xmpBytes"].is_null());
        assert_eq!(json["metadata"]["exifOrientation"], 6);
    }

    #[test]
    fn missing_folders_and_oversized_files_are_input_failures() {
        let folder = tempfile::tempdir().unwrap();
        let failure =
            inspect_path(&folder.path().join("nope.png"), &ItemLimits::default()).unwrap_err();
        assert_eq!(
            (failure.exit, failure.code.as_str()),
            (Exit::Input, "input_missing")
        );
        let failure = inspect_path(folder.path(), &ItemLimits::default()).unwrap_err();
        assert_eq!(failure.code, "input_unreadable");
        let path = folder.path().join("big.png");
        std::fs::write(&path, [0_u8; 64]).unwrap();
        let limits = ItemLimits {
            max_input_bytes: 16,
            ..ItemLimits::default()
        };
        let failure = inspect_path(&path, &limits).unwrap_err();
        assert_eq!(failure.code, "file_too_large");
        std::fs::write(&path, b"not an image").unwrap();
        let failure = inspect_path(&path, &ItemLimits::default()).unwrap_err();
        assert_eq!(failure.exit, Exit::Input);
    }
}
