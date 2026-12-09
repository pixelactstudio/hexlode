//! Node implementations keyed by node type. A pipeline node whose type has no implementation
//! gets [`NotImplemented`], which fails every item it receives with the code `not_implemented`.

use std::collections::HashMap;

use hexlode_format::catalogue::CUSTOM_NODE;
use hexlode_format::{NodeSettings, ValidPipeline, node_info};

use crate::error::NodeError;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};
use crate::nodes;

/// Makes a node from its settings. Returns `None` when the settings belong to another type.
pub type NodeFactory = Box<dyn Fn(&NodeSettings) -> Option<Box<dyn Node>> + Send + Sync>;

/// The node of a type without a native implementation.
pub struct NotImplemented {
    label: String,
    node_type: String,
}

impl Node for NotImplemented {
    fn run(
        &self,
        _input: NodeInput<'_>,
        _context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        Err(NodeError::not_implemented(&self.label, &self.node_type))
    }
}

/// Node implementations keyed by node type. Custom node types (`custom:<sha256>`) are looked up
/// by their full type first, then under `custom`.
#[derive(Default)]
pub struct Registry {
    factories: HashMap<String, NodeFactory>,
}

impl Registry {
    /// A registry with no implementations.
    pub fn empty() -> Self {
        Self::default()
    }

    /// The nodes the native engine implements (see [`crate::nodes`]).
    pub fn builtin() -> Self {
        let mut registry = Self::empty();
        nodes::register(&mut registry);
        registry
    }

    /// Adds or replaces the implementation of a node type.
    pub fn register(
        &mut self,
        node_type: &str,
        factory: impl Fn(&NodeSettings) -> Option<Box<dyn Node>> + Send + Sync + 'static,
    ) {
        self.factories
            .insert(node_type.to_owned(), Box::new(factory));
    }

    fn factory(&self, node_type: &str) -> Option<&NodeFactory> {
        self.factories.get(node_type).or_else(|| {
            node_type
                .starts_with(hexlode_format::constants::CUSTOM_NODE_PREFIX)
                .then(|| self.factories.get(CUSTOM_NODE.node_type))
                .flatten()
        })
    }

    /// Whether a node type has an implementation.
    pub fn implements(&self, node_type: &str) -> bool {
        self.factory(node_type).is_some()
    }

    /// The node types of a pipeline that have no implementation, each once, in node order.
    pub fn missing(&self, pipeline: &ValidPipeline) -> Vec<String> {
        let mut missing: Vec<String> = Vec::new();
        for settings in &pipeline.settings {
            let node_type = settings.node_type();
            if !self.implements(node_type) && !missing.iter().any(|known| known == node_type) {
                missing.push(node_type.to_owned());
            }
        }
        missing
    }

    /// The node for a pipeline node's settings.
    pub fn create(&self, settings: &NodeSettings) -> Box<dyn Node> {
        let node_type = settings.node_type();
        self.factory(node_type)
            .and_then(|factory| factory(settings))
            .unwrap_or_else(|| {
                let label = node_info(node_type).map_or(node_type, |info| info.label);
                Box::new(NotImplemented {
                    label: label.to_owned(),
                    node_type: node_type.to_owned(),
                })
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::codes;
    use crate::node::testing::Harness;
    use crate::source::tests::png_item;

    #[test]
    fn builtin_nodes_are_implemented() {
        let registry = Registry::builtin();
        for node_type in [
            "files",
            "filter",
            "resize",
            "crop",
            "rotate",
            "strip-metadata",
            "convert",
            "rename",
            "output",
            "inspect",
            "compare",
            "auto-trim",
            "pad",
            "pixel-art",
            "split",
            "adjust",
            "filters",
            "sharpen-blur",
            "background",
            "image-watermark",
            "border",
            "palette",
        ] {
            assert!(registry.implements(node_type), "{node_type}");
        }
        assert!(!registry.implements(&format!("custom:{}", "a".repeat(64))));
    }

    /// A registry that implements only these types, as a build without the other nodes.
    fn only(node_types: &[&str]) -> Registry {
        let mut registry = Registry::empty();
        for node_type in node_types {
            registry.register(node_type, |_| None);
        }
        registry
    }

    #[test]
    fn unimplemented_nodes_fail_items_with_a_code() {
        let registry = only(&["files", "output"]);
        assert!(!registry.implements("palette"));
        let node = registry.create(&NodeSettings::defaults("palette").unwrap());
        let error = Harness::new()
            .run(node.as_ref(), png_item(), None)
            .unwrap_err();
        assert_eq!(error.code, codes::NOT_IMPLEMENTED);
        assert!(error.message.contains("Palette"));
    }

    #[test]
    fn missing_types_are_listed_once() {
        let text = serde_json::json!({
            "format": "hexlode-pipeline",
            "version": 2,
            "name": "Mixed",
            "pipeline": {
                "nodes": [
                    { "id": "f", "type": "files", "settings": {}, "position": { "x": 0, "y": 0 } },
                    { "id": "p", "type": "palette", "settings": {}, "position": { "x": 0, "y": 0 } },
                    { "id": "q", "type": "palette", "settings": {}, "position": { "x": 0, "y": 0 } },
                    { "id": "o", "type": "output", "settings": {}, "position": { "x": 0, "y": 0 } },
                ],
                "connections": [],
            },
        })
        .to_string();
        let pipeline = hexlode_format::PipelineFile::import(&text).unwrap();
        assert_eq!(only(&["files", "output"]).missing(&pipeline), ["palette"]);
    }
}
