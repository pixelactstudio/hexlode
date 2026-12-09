//! Reading a node's settings.

use serde::de::DeserializeOwned;

use crate::codes;

/// Parses the settings JSON into the node's settings type, or returns [`codes::BAD_SETTINGS`].
///
/// Derive `serde::Deserialize` for the settings type. The host has already checked the settings
/// against the manifest and filled in their defaults, so a setting with a default in the manifest
/// is always present. Still mark the type `#[serde(deny_unknown_fields)]`, give it the manifest's
/// defaults with `#[serde(default)]`, and check ranges after parsing: a node then behaves the same
/// in tests and in any host.
pub fn parse_settings<T: DeserializeOwned>(settings: &[u8]) -> Result<T, i32> {
    serde_json::from_slice(settings).map_err(|_| codes::BAD_SETTINGS)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Debug, PartialEq, Eq, Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Settings {
        #[serde(default = "four")]
        levels: u8,
    }

    fn four() -> u8 {
        4
    }

    #[test]
    fn parses_settings_into_the_node_type() {
        assert_eq!(
            parse_settings(br#"{"levels":8}"#),
            Ok(Settings { levels: 8 })
        );
        assert_eq!(parse_settings(b"{}"), Ok(Settings { levels: 4 }));
    }

    #[test]
    fn rejects_settings_that_do_not_fit() {
        let bad = |json: &[u8]| parse_settings::<Settings>(json);
        assert_eq!(bad(b"not json"), Err(codes::BAD_SETTINGS));
        assert_eq!(bad(br#"{"levels":300}"#), Err(codes::BAD_SETTINGS));
        assert_eq!(bad(br#"{"levels":-1}"#), Err(codes::BAD_SETTINGS));
        assert_eq!(bad(br#"{"levels":"8"}"#), Err(codes::BAD_SETTINGS));
        assert_eq!(bad(br#"{"levels":8,"other":1}"#), Err(codes::BAD_SETTINGS));
    }
}
