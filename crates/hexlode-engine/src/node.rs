//! The contract between the engine and a node implementation (`NodeDefinition.run`).

use std::collections::BTreeMap;

use hexlode_format::catalogue::OUTPUT_PORT_ID;

use crate::control::RunControl;
use crate::error::{NodeError, codes};
use crate::events::{NodeRecord, NodeWarning, RunEvent};
use crate::item::Item;
use crate::limits::ItemLimits;
use crate::output::{OutputStore, SavedFile};

/// What a node receives.
pub enum NodeInput<'a> {
    /// One item, for nodes that run per item.
    Each(Item),
    /// Every item that reached a combining node, in item order, loaded one at a time.
    All {
        /// The items.
        items: &'a mut dyn Iterator<Item = Item>,
        /// How many there are.
        count: usize,
    },
}

/// What a node returns, per output.
#[derive(Debug, Clone)]
pub enum NodeResult {
    /// An item leaving a port.
    Output {
        /// The port.
        port: String,
        /// The item.
        item: Item,
    },
    /// A combining node passing one of its inputs on unchanged, by its place in item order
    /// (ADR 0011). The engine reloads the item from where it waited, and the item keeps the
    /// source it came from.
    Passed {
        /// The port.
        port: String,
        /// The input's index.
        input: usize,
    },
    /// One input a combining node could not use, such as a file that does not decode. The node
    /// carries on with the rest, and the engine lists this one as failed.
    Failed {
        /// The input's index.
        input: usize,
        /// Why it failed.
        error: NodeError,
    },
}

impl NodeResult {
    /// An item leaving the `out` port.
    pub fn out(item: Item) -> Self {
        Self::Output {
            port: OUTPUT_PORT_ID.to_owned(),
            item,
        }
    }
}

/// A node implementation. One value is made per node of a pipeline, from its settings, and is
/// shared by every worker thread.
pub trait Node: Send + Sync {
    /// Processes an item (or, for combining nodes, every item) and returns the results.
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError>;
}

/// What a node may use while it runs (`NodeContext`).
pub struct NodeContext<'a> {
    pub(crate) node_id: &'a str,
    pub(crate) source: Option<usize>,
    pub(crate) order: &'a [u64],
    pub(crate) limits: &'a ItemLimits,
    pub(crate) control: &'a RunControl,
    pub(crate) emit: &'a (dyn Fn(RunEvent) + Send + Sync),
    pub(crate) output: Option<&'a dyn OutputStore>,
}

impl NodeContext<'_> {
    /// The id of the node running.
    pub fn node_id(&self) -> &str {
        self.node_id
    }

    /// The source item the input came from, absent after combining nodes.
    pub fn source(&self) -> Option<usize> {
        self.source
    }

    /// The limits on one item.
    pub fn limits(&self) -> &ItemLimits {
        self.limits
    }

    /// Whether the run was cancelled or passed its time limit. Long nodes check it and stop.
    pub fn is_cancelled(&self) -> bool {
        self.control.stopped()
    }

    /// Raises a warning about the item.
    pub fn warn(&self, code: &str, message: impl Into<String>) {
        (self.emit)(RunEvent::NodeWarning {
            node_id: self.node_id.to_owned(),
            source: self.source,
            warning: NodeWarning {
                code: code.to_owned(),
                message: message.into(),
            },
        });
    }

    /// Reports a record about the item.
    pub fn record(&self, name: impl Into<String>, fields: BTreeMap<String, serde_json::Value>) {
        (self.emit)(RunEvent::NodeRecord {
            node_id: self.node_id.to_owned(),
            source: self.source,
            record: NodeRecord {
                name: name.into(),
                fields,
            },
        });
    }

    /// Saves a file for delivery. Only delivering nodes (Output) save files.
    pub fn save(&self, name: &str, bytes: &[u8]) -> Result<(), NodeError> {
        let Some(output) = self.output else {
            return Err(NodeError::new(
                codes::OUTPUT_FAILED,
                "Output storage is not available.",
            ));
        };
        output
            .write(SavedFile {
                node_id: self.node_id,
                name,
                bytes,
                source: self.source,
                order: self.order,
            })
            .map_err(|error| NodeError::new(codes::OUTPUT_FAILED, error.message))
    }
}

#[cfg(test)]
pub(crate) mod testing {
    //! Runs nodes outside a pipeline, for unit tests.

    use std::sync::atomic::AtomicBool;
    use std::sync::{Arc, Mutex};

    use super::*;

    /// A context's surroundings, and the events nodes raised in them.
    pub(crate) struct Harness {
        pub limits: ItemLimits,
        pub control: RunControl,
        pub events: Arc<Mutex<Vec<RunEvent>>>,
    }

    impl Harness {
        pub(crate) fn new() -> Self {
            Self {
                limits: ItemLimits::default(),
                control: RunControl::new(Arc::new(AtomicBool::new(false)), None),
                events: Arc::new(Mutex::new(Vec::new())),
            }
        }

        /// Runs a node on one item.
        pub(crate) fn run(
            &self,
            node: &dyn Node,
            item: Item,
            output: Option<&dyn OutputStore>,
        ) -> Result<Vec<NodeResult>, NodeError> {
            let events = self.events.clone();
            let emit = move |event: RunEvent| events.lock().unwrap().push(event);
            let context = NodeContext {
                node_id: "node",
                source: Some(0),
                order: &[0],
                limits: &self.limits,
                control: &self.control,
                emit: &emit,
                output,
            };
            node.run(NodeInput::Each(item), &context)
        }

        /// The codes of the warnings raised so far.
        pub(crate) fn warnings(&self) -> Vec<String> {
            self.events
                .lock()
                .unwrap()
                .iter()
                .filter_map(|event| match event {
                    RunEvent::NodeWarning { warning, .. } => Some(warning.code.clone()),
                    _ => None,
                })
                .collect()
        }
    }

    /// The single item a node returned on `out`.
    pub(crate) fn only_output(results: Vec<NodeResult>) -> (String, Item) {
        assert_eq!(results.len(), 1, "expected one result");
        match results.into_iter().next().unwrap() {
            NodeResult::Output { port, item } => (port, item),
            NodeResult::Passed { .. } | NodeResult::Failed { .. } => panic!("expected an item"),
        }
    }
}
