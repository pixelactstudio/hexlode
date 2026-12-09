//! Files: starts every pipeline. The engine feeds source items out of it, so it never runs.

use crate::error::{NodeError, codes};
use crate::node::{Node, NodeContext, NodeInput, NodeResult};

/// The Files node.
pub struct Files;

impl Node for Files {
    fn run(
        &self,
        _input: NodeInput<'_>,
        _context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        Err(NodeError::new(
            codes::WRONG_ITEM,
            "Files has no input to process.",
        ))
    }
}
