//! Metadata nodes: Strip metadata and Set copyright / author.

use super::choice::choice;
use crate::fields::{Fields, SettingsError};

choice! {
    /// What Strip metadata removes.
    StripMode {
        /// All metadata, keeping a camera orientation tag other than 1.
        All = "all",
        /// Only location data.
        Location = "location",
        /// Everything except copyright.
        Copyright = "copyright",
    }
}

/// Strip metadata: removes all metadata, only location data, or everything except copyright.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StripMetadataSettings {
    /// What to remove.
    pub mode: StripMode,
    /// Keep the colour profile, which describes the pixels' colours.
    pub keep_colour_profile: bool,
}

impl Default for StripMetadataSettings {
    fn default() -> Self {
        Self {
            mode: StripMode::All,
            keep_colour_profile: true,
        }
    }
}

impl StripMetadataSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        Ok(Self {
            mode: fields.choice("mode", defaults.mode, StripMode::parse)?,
            keep_colour_profile: fields
                .boolean("keepColourProfile", defaults.keep_colour_profile)?,
        })
    }
}

/// Set copyright / author: writes the author and copyright fields. Empty fields stay as they are.
#[derive(Debug, Clone, PartialEq, Eq, Default, serde::Serialize)]
pub struct SetCopyrightSettings {
    /// The author, up to 200 characters.
    pub artist: String,
    /// The copyright notice, up to 200 characters.
    pub copyright: String,
}

impl SetCopyrightSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        Ok(Self {
            artist: fields.string("artist", "", 200)?,
            copyright: fields.string("copyright", "", 200)?,
        })
    }
}
