//! The `.hexlode` pipeline file: versioned JSON. Every published version stays readable; import
//! migrates older versions one step at a time, then checks the structure and the graph.
//!
//! Unknown keys are ignored, as the browser's zod schemas strip them.

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};

use crate::constants::{
    MAX_CONNECTION_ID_LENGTH, MAX_CONNECTIONS, MAX_CUSTOM_NODES, MAX_NODE_ID_LENGTH, MAX_NODES,
    MAX_PINNED_SETTINGS, MAX_PIPELINE_FILE_BYTES, MAX_PIPELINE_NAME_LENGTH,
    MAX_TOOL_DESCRIPTION_LENGTH, MAX_TOOL_TITLE_LENGTH, PIPELINE_FILE_FORMAT,
    PIPELINE_FILE_VERSION,
};
use crate::error::{FileError, FileErrorCode};
use crate::fields::js_length;
use crate::migrate::{js_number, migration};
use crate::validate::{ValidPipeline, validate};

/// A pipeline file, at the current version.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PipelineFile {
    /// Always `hexlode-pipeline`.
    pub format: String,
    /// Always [`PIPELINE_FILE_VERSION`] once read.
    pub version: u32,
    /// The pipeline's name.
    pub name: String,
    /// The nodes and connections.
    pub pipeline: Pipeline,
    /// The tool made from the pipeline: its title and the settings others may change.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub tool: Option<Tool>,
    /// The custom nodes the pipeline needs.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub requires: Option<Requires>,
}

/// Nodes and the connections between them.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct Pipeline {
    /// The nodes, in the order the file lists them.
    pub nodes: Vec<PipelineNode>,
    /// The connections, in the order the file lists them.
    pub connections: Vec<Connection>,
}

/// One node of a pipeline.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PipelineNode {
    /// Unique within the pipeline.
    pub id: String,
    /// The node type, such as `resize` or `custom:<sha256>`.
    #[serde(rename = "type")]
    pub node_type: String,
    /// The settings as the file holds them. Missing settings take their defaults.
    pub settings: Map<String, Value>,
    /// Where the node sits on the Studio canvas.
    pub position: NodePosition,
}

/// A node's place on the canvas.
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
pub struct NodePosition {
    /// Left, in canvas units.
    pub x: f64,
    /// Top, in canvas units.
    pub y: f64,
}

/// A connection from one node's output port to another node's input.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Connection {
    /// Unique within the pipeline.
    pub id: String,
    /// The node items leave.
    pub source: String,
    /// The port of the source node items leave by.
    #[serde(rename = "sourcePort")]
    pub source_port: String,
    /// The node items enter.
    pub target: String,
}

/// A pipeline published as a tool: a title and the settings people may change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Tool {
    /// The tool's title.
    pub title: String,
    /// What the tool does.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub description: Option<String>,
    /// The settings the tool shows.
    pub pinned: Vec<PinnedSetting>,
}

/// A setting a tool shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PinnedSetting {
    /// The node's id.
    pub node: String,
    /// The setting's key in the node's settings.
    pub setting: String,
    /// The label the tool shows, instead of the setting's own.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub label: Option<String>,
}

/// What a pipeline needs beyond the built-in nodes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Requires {
    /// The custom nodes, by module hash.
    #[serde(rename = "customNodes")]
    pub custom_nodes: Vec<CustomNodeRef>,
}

/// A custom node module a pipeline uses. Its node type is `custom:<sha256>`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CustomNodeRef {
    /// The module's id in the Hub.
    pub id: String,
    /// The SHA-256 of the module, in lowercase hex.
    pub sha256: String,
}

/// An optional field that may be missing but not `null`, as zod's `.optional()` reads it.
fn present<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    T::deserialize(deserializer).map(Some)
}

impl PipelineFile {
    /// A file at the current version.
    pub fn new(name: impl Into<String>, pipeline: Pipeline) -> Self {
        Self {
            format: PIPELINE_FILE_FORMAT.to_owned(),
            version: PIPELINE_FILE_VERSION,
            name: name.into(),
            pipeline,
            tool: None,
            requires: None,
        }
    }

    /// The file as text, as the Studio exports it: two-space indents and a final newline.
    pub fn to_json_string(&self) -> Result<String, serde_json::Error> {
        serde_json::to_string_pretty(self).map(|text| format!("{text}\n"))
    }

    /// Reads, migrates and checks a pipeline file.
    pub fn import(text: &str) -> Result<ValidPipeline, FileError> {
        if text.len() > MAX_PIPELINE_FILE_BYTES {
            return Err(FileError::new(
                FileErrorCode::TooLarge,
                format!(
                    "This .hexlode file is larger than {} MB.",
                    MAX_PIPELINE_FILE_BYTES / 1024 / 1024
                ),
            ));
        }
        let raw: Value = serde_json::from_str(text).map_err(|_| FileError::not_pipeline_file())?;
        validate(Self::from_value(raw)?)
    }

    /// Migrates and checks the structure of a parsed pipeline file, without checking its graph.
    pub fn from_value(raw: Value) -> Result<Self, FileError> {
        let Value::Object(mut raw) = raw else {
            return Err(FileError::not_pipeline_file());
        };
        if raw.get("format").and_then(Value::as_str) != Some(PIPELINE_FILE_FORMAT) {
            return Err(FileError::not_pipeline_file());
        }
        let mut version = js_number(raw.get("version"));
        if !is_integer(version) {
            return Err(FileError::not_pipeline_file());
        }
        if version > f64::from(PIPELINE_FILE_VERSION) {
            return Err(FileError::new(
                FileErrorCode::NewerVersion,
                "This file was made by a newer version of Hexlode.",
            ));
        }
        while version < f64::from(PIPELINE_FILE_VERSION) {
            let Some(migrate) = migration(version) else {
                return Err(FileError::new(
                    FileErrorCode::TooOld,
                    "This .hexlode file is too old to open.",
                ));
            };
            raw = migrate(raw);
            version = js_number(raw.get("version"));
            if !is_integer(version) {
                return Err(FileError::damaged("version"));
            }
        }
        // The version is now the current one, whichever way the file wrote the number.
        raw.insert("version".to_owned(), Value::from(PIPELINE_FILE_VERSION));
        let file: Self = serde_json::from_value(Value::Object(raw))
            .map_err(|error| FileError::damaged(error.to_string()))?;
        file.check_structure()?;
        Ok(file)
    }

    fn check_structure(&self) -> Result<(), FileError> {
        let nodes = &self.pipeline.nodes;
        let connections = &self.pipeline.connections;
        if nodes.len() > MAX_NODES || connections.len() > MAX_CONNECTIONS {
            return Err(FileError::new(
                FileErrorCode::TooLarge,
                format!(
                    "This pipeline has more than {MAX_NODES} nodes or {MAX_CONNECTIONS} connections."
                ),
            ));
        }
        within("name", &self.name, 0, MAX_PIPELINE_NAME_LENGTH)?;
        for (index, node) in nodes.iter().enumerate() {
            within(
                &format!("pipeline.nodes.{index}.id"),
                &node.id,
                1,
                MAX_NODE_ID_LENGTH,
            )?;
            within(
                &format!("pipeline.nodes.{index}.type"),
                &node.node_type,
                1,
                MAX_NODE_ID_LENGTH,
            )?;
        }
        for (index, connection) in connections.iter().enumerate() {
            let path = format!("pipeline.connections.{index}");
            within(
                &format!("{path}.id"),
                &connection.id,
                1,
                MAX_CONNECTION_ID_LENGTH,
            )?;
            within(&format!("{path}.source"), &connection.source, 1, usize::MAX)?;
            within(
                &format!("{path}.sourcePort"),
                &connection.source_port,
                1,
                usize::MAX,
            )?;
            within(&format!("{path}.target"), &connection.target, 1, usize::MAX)?;
        }
        if let Some(tool) = &self.tool {
            within("tool.title", &tool.title, 1, MAX_TOOL_TITLE_LENGTH)?;
            if let Some(description) = &tool.description {
                within(
                    "tool.description",
                    description,
                    0,
                    MAX_TOOL_DESCRIPTION_LENGTH,
                )?;
            }
            if tool.pinned.len() > MAX_PINNED_SETTINGS {
                return Err(FileError::damaged("tool.pinned"));
            }
            for (index, pinned) in tool.pinned.iter().enumerate() {
                let path = format!("tool.pinned.{index}");
                within(&format!("{path}.node"), &pinned.node, 1, MAX_NODE_ID_LENGTH)?;
                within(
                    &format!("{path}.setting"),
                    &pinned.setting,
                    1,
                    MAX_NODE_ID_LENGTH,
                )?;
                if let Some(label) = &pinned.label {
                    within(&format!("{path}.label"), label, 1, MAX_TOOL_TITLE_LENGTH)?;
                }
            }
        }
        if let Some(requires) = &self.requires {
            if requires.custom_nodes.len() > MAX_CUSTOM_NODES {
                return Err(FileError::damaged("requires.customNodes"));
            }
            for (index, custom) in requires.custom_nodes.iter().enumerate() {
                let path = format!("requires.customNodes.{index}");
                within(&format!("{path}.id"), &custom.id, 1, MAX_NODE_ID_LENGTH)?;
                let hex = custom.sha256.len() == 64
                    && custom
                        .sha256
                        .bytes()
                        .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte));
                if !hex {
                    return Err(FileError::damaged(format!("{path}.sha256")));
                }
            }
        }
        Ok(())
    }
}

fn is_integer(number: f64) -> bool {
    number.is_finite() && number.fract() == 0.0
}

fn within(path: &str, text: &str, min: usize, max: usize) -> Result<(), FileError> {
    let length = js_length(text);
    if length < min || length > max {
        return Err(FileError::damaged(path));
    }
    Ok(())
}

/// A safe file name for a pipeline, as the Studio names exports: letters, digits, `_`, `-` and
/// spaces, with runs of spaces turned into `-`.
pub fn pipeline_file_name(name: &str) -> String {
    let kept: String = name
        .chars()
        .filter(|character| character.is_alphanumeric() || matches!(character, '_' | ' ' | '-'))
        .collect();
    let safe = kept.split_whitespace().collect::<Vec<_>>().join("-");
    if safe.is_empty() {
        "pipeline.hexlode".to_owned()
    } else {
        format!("{safe}.hexlode")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn file(version: Value) -> Value {
        let mut file = json!({
            "format": "hexlode-pipeline",
            "version": null,
            "name": "Web images",
            "pipeline": {
                "nodes": [
                    { "id": "files", "type": "files", "settings": {}, "position": { "x": 0, "y": 0 } },
                    { "id": "convert", "type": "convert", "settings": { "format": "avif" }, "position": { "x": 200, "y": 0 } },
                    { "id": "output", "type": "output", "settings": {}, "position": { "x": 400, "y": 0 } },
                ],
                "connections": [
                    { "id": "c1", "source": "files", "sourcePort": "out", "target": "convert" },
                    { "id": "c2", "source": "convert", "sourcePort": "out", "target": "output" },
                ],
            },
        });
        file["version"] = version;
        file
    }

    fn code(value: &Value) -> FileErrorCode {
        PipelineFile::import(&value.to_string()).unwrap_err().code
    }

    #[test]
    fn version_one_files_migrate_to_version_two() {
        let valid = PipelineFile::import(&file(json!(1)).to_string()).unwrap();
        assert_eq!(valid.file.version, 2);
        assert_eq!(valid.file.name, "Web images");
        assert_eq!(valid.file.pipeline.nodes.len(), 3);
        assert_eq!(valid.file.tool, None);
    }

    #[test]
    fn version_two_files_keep_their_tool_and_requirements() {
        let mut value = file(json!(2));
        value["tool"] = json!({
            "title": "Make AVIF",
            "pinned": [{ "node": "convert", "setting": "avif", "label": "AVIF quality" }],
        });
        value["requires"] = json!({ "customNodes": [] });
        let valid = PipelineFile::import(&value.to_string()).unwrap();
        let tool = valid.file.tool.as_ref().unwrap();
        assert_eq!(tool.title, "Make AVIF");
        assert_eq!(tool.pinned[0].label.as_deref(), Some("AVIF quality"));
        let text = valid.file.to_json_string().unwrap();
        assert!(text.ends_with("}\n"));
        let again = PipelineFile::import(&text).unwrap();
        assert_eq!(again.file, valid.file);
    }

    #[test]
    fn unknown_keys_are_ignored_and_exports_drop_them() {
        let mut value = file(json!(2));
        value["extra"] = json!(true);
        value["pipeline"]["nodes"][0]["colour"] = json!("red");
        let valid = PipelineFile::import(&value.to_string()).unwrap();
        let text = valid.file.to_json_string().unwrap();
        assert!(!text.contains("extra"));
        assert!(!text.contains("colour"));
    }

    #[test]
    fn versions_read_like_javascript_numbers() {
        assert!(PipelineFile::import(&file(json!(2.0)).to_string()).is_ok());
        assert!(PipelineFile::import(&file(json!("1")).to_string()).is_ok());
        assert_eq!(code(&file(json!(1.5))), FileErrorCode::NotPipelineFile);
        assert_eq!(code(&file(json!(3))), FileErrorCode::NewerVersion);
        assert_eq!(code(&file(json!(0))), FileErrorCode::TooOld);
        assert_eq!(code(&file(Value::Null)), FileErrorCode::TooOld);
        let mut missing = file(json!(2));
        missing.as_object_mut().unwrap().remove("version");
        assert_eq!(code(&missing), FileErrorCode::NotPipelineFile);
    }

    #[test]
    fn other_files_are_not_pipeline_files() {
        let error = PipelineFile::import("not json").unwrap_err();
        assert_eq!(error.code, FileErrorCode::NotPipelineFile);
        assert_eq!(error.message, "This is not a .hexlode file.");
        assert_eq!(code(&json!([1, 2])), FileErrorCode::NotPipelineFile);
        let mut other = file(json!(2));
        other["format"] = json!("other");
        assert_eq!(code(&other), FileErrorCode::NotPipelineFile);
    }

    #[test]
    fn broken_structure_is_damaged() {
        let mut no_position = file(json!(2));
        no_position["pipeline"]["nodes"][0]
            .as_object_mut()
            .unwrap()
            .remove("position");
        assert_eq!(code(&no_position), FileErrorCode::Damaged);
        let mut long_name = file(json!(2));
        long_name["name"] = json!("x".repeat(81));
        assert_eq!(code(&long_name), FileErrorCode::Damaged);
        let mut empty_id = file(json!(2));
        empty_id["pipeline"]["connections"][0]["id"] = json!("");
        assert_eq!(code(&empty_id), FileErrorCode::Damaged);
        let mut settings_list = file(json!(2));
        settings_list["pipeline"]["nodes"][0]["settings"] = json!([]);
        assert_eq!(code(&settings_list), FileErrorCode::Damaged);
        let mut null_tool = file(json!(2));
        null_tool["tool"] = Value::Null;
        assert_eq!(code(&null_tool), FileErrorCode::Damaged);
        let mut bad_hash = file(json!(2));
        bad_hash["requires"] = json!({ "customNodes": [{ "id": "blur", "sha256": "ABC" }] });
        assert_eq!(code(&bad_hash), FileErrorCode::Damaged);
    }

    #[test]
    fn oversized_files_are_refused_before_parsing() {
        let text = " ".repeat(MAX_PIPELINE_FILE_BYTES + 1);
        let error = PipelineFile::import(&text).unwrap_err();
        assert_eq!(error.code, FileErrorCode::TooLarge);
        let mut many = file(json!(2));
        let nodes: Vec<Value> = (0..=MAX_NODES)
            .map(|index| json!({ "id": format!("n{index}"), "type": "resize", "settings": {}, "position": { "x": 0, "y": 0 } }))
            .collect();
        many["pipeline"]["nodes"] = Value::Array(nodes);
        assert_eq!(code(&many), FileErrorCode::TooLarge);
    }

    #[test]
    fn export_names_are_safe() {
        assert_eq!(pipeline_file_name("Web  images!"), "Web-images.hexlode");
        assert_eq!(pipeline_file_name("../.."), "pipeline.hexlode");
        assert_eq!(pipeline_file_name("Café 2"), "Café-2.hexlode");
    }
}
