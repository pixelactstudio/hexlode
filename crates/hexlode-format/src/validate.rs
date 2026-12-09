//! Checks a pipeline's graph against the catalogue, in the browser's order (`validatePipeline`):
//! node types, settings, the single Files node, unique ids, connection ends and ports, loops,
//! then the version 2 fields.

use std::collections::{HashMap, HashSet, VecDeque};

use serde_json::Value;

use crate::catalogue::{NodeSettings, NodeSettingsError, custom_sha256, node_info};
use crate::error::{FileError, FileErrorCode};
use crate::file::{Pipeline, PipelineFile};

/// A pipeline file that passed every check, with its parsed settings.
#[derive(Debug, Clone, PartialEq)]
pub struct ValidPipeline {
    /// The file.
    pub file: PipelineFile,
    /// Each node's settings, in the order of `file.pipeline.nodes`.
    pub settings: Vec<NodeSettings>,
    /// Node indices in an order where every node follows the nodes that feed it.
    pub order: Vec<usize>,
}

impl ValidPipeline {
    /// The pipeline's nodes and connections.
    pub fn pipeline(&self) -> &Pipeline {
        &self.file.pipeline
    }

    /// The node types used, each once, in the order nodes list them.
    pub fn node_types(&self) -> Vec<&str> {
        let mut seen = HashSet::new();
        self.settings
            .iter()
            .map(NodeSettings::node_type)
            .filter(|node_type| seen.insert(*node_type))
            .collect()
    }
}

/// Checks a structurally sound pipeline file against the catalogue.
pub fn validate(file: PipelineFile) -> Result<ValidPipeline, FileError> {
    let pipeline = &file.pipeline;
    let required: HashSet<&str> = file
        .requires
        .iter()
        .flat_map(|requires| {
            requires
                .custom_nodes
                .iter()
                .map(|custom| custom.sha256.as_str())
        })
        .collect();
    let known = |node_type: &str| match custom_sha256(node_type) {
        Some(hash) => required.contains(hash),
        None => node_info(node_type).is_some(),
    };

    let mut missing: Vec<&str> = Vec::new();
    for node in &pipeline.nodes {
        if !known(&node.node_type) && !missing.contains(&node.node_type.as_str()) {
            missing.push(&node.node_type);
        }
    }
    if !missing.is_empty() {
        return Err(FileError::new(
            FileErrorCode::UnknownNodes,
            format!(
                "This pipeline uses nodes this version of Hexlode does not have: {}.",
                missing.join(", ")
            ),
        ));
    }

    let mut settings = Vec::with_capacity(pipeline.nodes.len());
    for node in &pipeline.nodes {
        let value = Value::Object(node.settings.clone());
        let parsed = NodeSettings::parse(&node.node_type, &value).map_err(|error| {
            let label = node_info(&node.node_type).map_or("a node", |info| info.label);
            let detail = match error {
                NodeSettingsError::Invalid(invalid) => format!("{}: {invalid}", node.id),
                NodeSettingsError::UnknownType(node_type) => format!("{}: {node_type}", node.id),
            };
            FileError::new(
                FileErrorCode::InvalidSettings,
                format!("The settings of {label} are not valid."),
            )
            .with_detail(detail)
        })?;
        settings.push(parsed);
    }

    let starts = settings
        .iter()
        .filter(|settings| !settings.info().has_input)
        .count();
    if starts > 1 {
        return Err(FileError::new(
            FileErrorCode::SeveralFilesNodes,
            "A pipeline can have only one Files node.",
        ));
    }

    let mut index_of: HashMap<&str, usize> = HashMap::with_capacity(pipeline.nodes.len());
    for (index, node) in pipeline.nodes.iter().enumerate() {
        if index_of.insert(&node.id, index).is_some() {
            return Err(FileError::new(
                FileErrorCode::DuplicateNodeIds,
                "Two nodes share the same id.",
            )
            .with_detail(node.id.clone()));
        }
    }
    let mut connection_ids = HashSet::with_capacity(pipeline.connections.len());
    for connection in &pipeline.connections {
        if !connection_ids.insert(connection.id.as_str()) {
            return Err(FileError::new(
                FileErrorCode::DuplicateConnectionIds,
                "Two connections share the same id.",
            )
            .with_detail(connection.id.clone()));
        }
    }

    for connection in &pipeline.connections {
        let (Some(&source), Some(_)) = (
            index_of.get(connection.source.as_str()),
            index_of.get(connection.target.as_str()),
        ) else {
            return Err(FileError::new(
                FileErrorCode::MissingNode,
                "A connection points to a node that does not exist.",
            )
            .with_detail(connection.id.clone()));
        };
        let has_port = settings[source]
            .ports()
            .iter()
            .any(|port| port.id == connection.source_port);
        if !has_port {
            return Err(FileError::new(
                FileErrorCode::UnknownPort,
                format!(
                    "A connection leaves {} from an output it does not have.",
                    settings[source].info().label
                ),
            )
            .with_detail(connection.id.clone()));
        }
    }

    let Some(order) = topological_order(pipeline) else {
        return Err(FileError::new(
            FileErrorCode::Loop,
            "The pipeline contains a loop.",
        ));
    };

    if let Some(tool) = &file.tool {
        for pinned in &tool.pinned {
            let Some(&index) = index_of.get(pinned.node.as_str()) else {
                return Err(FileError::new(
                    FileErrorCode::MissingNode,
                    "A pinned setting points to a node that does not exist.",
                )
                .with_detail(pinned.node.clone()));
            };
            if !settings[index].keys().contains(&pinned.setting) {
                return Err(FileError::new(
                    FileErrorCode::InvalidSettings,
                    format!(
                        "A pinned setting is not a setting of {}.",
                        settings[index].info().label
                    ),
                )
                .with_detail(format!("{}: {}", pinned.node, pinned.setting)));
            }
        }
    }

    Ok(ValidPipeline {
        file,
        settings,
        order,
    })
}

/// Node indices in an order where every node follows the nodes that feed it, as Kahn's algorithm
/// in `topologicalOrder` visits them, or `None` when the connections form a loop. Connections to
/// nodes that do not exist are ignored.
pub fn topological_order(pipeline: &Pipeline) -> Option<Vec<usize>> {
    let count = pipeline.nodes.len();
    let mut index_of: HashMap<&str, usize> = HashMap::with_capacity(count);
    for (index, node) in pipeline.nodes.iter().enumerate() {
        index_of.entry(&node.id).or_insert(index);
    }
    let mut incoming = vec![0_usize; count];
    let mut outgoing: Vec<Vec<usize>> = vec![Vec::new(); count];
    for connection in &pipeline.connections {
        let ends = (
            index_of.get(connection.source.as_str()),
            index_of.get(connection.target.as_str()),
        );
        if let (Some(&source), Some(&target)) = ends {
            incoming[target] += 1;
            outgoing[source].push(target);
        }
    }
    let mut ready: VecDeque<usize> = (0..count).filter(|index| incoming[*index] == 0).collect();
    let mut order = Vec::with_capacity(count);
    while let Some(index) = ready.pop_front() {
        order.push(index);
        for &target in &outgoing[index] {
            incoming[target] -= 1;
            if incoming[target] == 0 {
                ready.push_back(target);
            }
        }
    }
    (order.len() == count).then_some(order)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn node(id: &str, node_type: &str, settings: Value) -> Value {
        let mut node = json!({ "id": id, "type": node_type, "position": { "x": 0, "y": 0 } });
        node["settings"] = settings;
        node
    }

    fn link(id: &str, source: &str, port: &str, target: &str) -> Value {
        json!({ "id": id, "source": source, "sourcePort": port, "target": target })
    }

    fn import(nodes: Vec<Value>, connections: Vec<Value>) -> Result<ValidPipeline, FileError> {
        let mut file = json!({ "format": "hexlode-pipeline", "version": 2, "name": "Test" });
        file["pipeline"] = json!({});
        file["pipeline"]["nodes"] = Value::Array(nodes);
        file["pipeline"]["connections"] = Value::Array(connections);
        PipelineFile::import(&file.to_string())
    }

    fn code(nodes: Vec<Value>, connections: Vec<Value>) -> FileErrorCode {
        import(nodes, connections).unwrap_err().code
    }

    #[test]
    fn unknown_node_types_are_listed_once() {
        let error = import(
            vec![
                node("a", "sparkle", json!({})),
                node("b", "glitter", json!({})),
                node("c", "sparkle", json!({})),
            ],
            vec![],
        )
        .unwrap_err();
        assert_eq!(error.code, FileErrorCode::UnknownNodes);
        assert_eq!(
            error.message,
            "This pipeline uses nodes this version of Hexlode does not have: sparkle, glitter."
        );
    }

    #[test]
    fn custom_nodes_must_be_required() {
        let hash = "b".repeat(64);
        let custom = node("blur", &format!("custom:{hash}"), json!({ "radius": 2 }));
        assert_eq!(
            code(vec![custom.clone()], vec![]),
            FileErrorCode::UnknownNodes
        );
        let text = json!({
            "format": "hexlode-pipeline",
            "version": 2,
            "name": "Custom",
            "pipeline": { "nodes": [custom], "connections": [] },
            "requires": { "customNodes": [{ "id": "blur", "sha256": hash }] },
        })
        .to_string();
        assert!(PipelineFile::import(&text).is_ok());
    }

    #[test]
    fn invalid_settings_name_the_node() {
        let error = import(vec![node("r", "resize", json!({ "width": 0 }))], vec![]).unwrap_err();
        assert_eq!(error.code, FileErrorCode::InvalidSettings);
        assert_eq!(error.message, "The settings of Resize are not valid.");
        assert!(error.detail.unwrap().contains("width"));
    }

    #[test]
    fn graph_errors_have_their_codes() {
        let files = || node("f", "files", json!({}));
        let output = || node("o", "output", json!({}));
        assert_eq!(
            code(vec![files(), node("g", "files", json!({}))], vec![]),
            FileErrorCode::SeveralFilesNodes
        );
        assert_eq!(
            code(vec![files(), node("f", "output", json!({}))], vec![]),
            FileErrorCode::DuplicateNodeIds
        );
        assert_eq!(
            code(
                vec![files(), output()],
                vec![link("c", "f", "out", "o"), link("c", "f", "out", "o")]
            ),
            FileErrorCode::DuplicateConnectionIds
        );
        assert_eq!(
            code(vec![files()], vec![link("c", "f", "out", "nowhere")]),
            FileErrorCode::MissingNode
        );
        let error = import(vec![files(), output()], vec![link("c", "f", "side", "o")]).unwrap_err();
        assert_eq!(error.code, FileErrorCode::UnknownPort);
        assert_eq!(
            error.message,
            "A connection leaves Files from an output it does not have."
        );
        assert_eq!(
            code(
                vec![
                    files(),
                    node("a", "resize", json!({})),
                    node("b", "crop", json!({})),
                ],
                vec![
                    link("1", "f", "out", "a"),
                    link("2", "a", "out", "b"),
                    link("3", "b", "out", "a"),
                ]
            ),
            FileErrorCode::Loop
        );
    }

    #[test]
    fn filter_rules_are_ports() {
        let filter = node(
            "filter",
            "filter",
            json!({ "rules": [{ "id": "big", "field": "fileSize" }] }),
        );
        let ok = import(
            vec![
                node("f", "files", json!({})),
                filter.clone(),
                node("o", "output", json!({})),
            ],
            vec![
                link("1", "f", "out", "filter"),
                link("2", "filter", "big", "o"),
                link("3", "filter", "else", "o"),
            ],
        );
        assert!(ok.is_ok());
        assert_eq!(
            code(
                vec![
                    node("f", "files", json!({})),
                    filter,
                    node("o", "output", json!({}))
                ],
                vec![
                    link("1", "f", "out", "filter"),
                    link("2", "filter", "rule-1", "o")
                ],
            ),
            FileErrorCode::UnknownPort
        );
    }

    #[test]
    fn order_follows_kahns_algorithm() {
        let valid = import(
            vec![
                node("o", "output", json!({})),
                node("r", "resize", json!({})),
                node("f", "files", json!({})),
            ],
            vec![link("1", "f", "out", "r"), link("2", "r", "out", "o")],
        )
        .unwrap();
        assert_eq!(valid.order, [2, 1, 0]);
        assert_eq!(valid.node_types(), ["output", "resize", "files"]);
    }

    #[test]
    fn pinned_settings_must_exist() {
        let base = json!({
            "format": "hexlode-pipeline",
            "version": 2,
            "name": "Tool",
            "pipeline": { "nodes": [node("r", "resize", json!({}))], "connections": [] },
        });
        let with_pin = |node: &str, setting: &str| {
            let mut file = base.clone();
            file["tool"] =
                json!({ "title": "Resize", "pinned": [{ "node": node, "setting": setting }] });
            PipelineFile::import(&file.to_string())
        };
        assert!(with_pin("r", "longestEdge").is_ok());
        assert_eq!(
            with_pin("x", "longestEdge").unwrap_err().code,
            FileErrorCode::MissingNode
        );
        assert_eq!(
            with_pin("r", "colour").unwrap_err().code,
            FileErrorCode::InvalidSettings
        );
    }
}
