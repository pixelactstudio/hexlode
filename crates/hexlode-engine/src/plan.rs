//! The flow plan of a pipeline: each node's implementation, what it accepts and where its ports
//! lead, the combining nodes in order, and which combining nodes each Output node waits for
//! (`createFlowPlan`).

use std::collections::HashSet;

use hexlode_format::catalogue::NodeMode;
use hexlode_format::{ItemTypeSet, ValidPipeline};

use crate::node::Node;
use crate::registry::Registry;

/// A connection leaving a port.
pub(crate) struct Edge {
    pub id: String,
    pub target: usize,
}

/// One node, ready to run.
pub(crate) struct PlannedNode {
    pub id: String,
    pub node: Box<dyn Node>,
    pub accepts: ItemTypeSet,
    pub combining: bool,
    /// Ports in the order their first connection appears, each with its connections in file
    /// order.
    pub outgoing: Vec<(String, Vec<Edge>)>,
}

impl PlannedNode {
    pub(crate) fn edges(&self, port: &str) -> &[Edge] {
        self.outgoing
            .iter()
            .find(|(id, _)| id == port)
            .map(|(_, edges)| edges.as_slice())
            .unwrap_or_default()
    }
}

pub(crate) struct FlowPlan {
    pub nodes: Vec<PlannedNode>,
    /// The Files node.
    pub files: usize,
    /// Combining nodes, in topological order.
    pub combining: Vec<usize>,
    /// Each delivering node, in topological order, with the combining nodes before it.
    pub deliveries: Vec<(usize, Vec<usize>)>,
}

/// Every node with a path to `node`.
fn ancestors(pipeline: &ValidPipeline, node: usize) -> HashSet<usize> {
    let graph = pipeline.pipeline();
    let index_of = |id: &str| graph.nodes.iter().position(|node| node.id == id);
    let mut found = HashSet::new();
    let mut pending = vec![node];
    while let Some(current) = pending.pop() {
        let id = graph.nodes[current].id.as_str();
        for connection in &graph.connections {
            if connection.target != id {
                continue;
            }
            if let Some(source) = index_of(&connection.source) {
                if found.insert(source) {
                    pending.push(source);
                }
            }
        }
    }
    found
}

pub(crate) fn plan(pipeline: &ValidPipeline, registry: &Registry) -> FlowPlan {
    let graph = pipeline.pipeline();
    let index_of = |id: &str| graph.nodes.iter().position(|node| node.id == id);
    let nodes: Vec<PlannedNode> = graph
        .nodes
        .iter()
        .zip(&pipeline.settings)
        .map(|(node, settings)| {
            let mut outgoing: Vec<(String, Vec<Edge>)> = Vec::new();
            for connection in graph.connections.iter().filter(|c| c.source == node.id) {
                let Some(target) = index_of(&connection.target) else {
                    continue;
                };
                let edge = Edge {
                    id: connection.id.clone(),
                    target,
                };
                match outgoing
                    .iter_mut()
                    .find(|(port, _)| *port == connection.source_port)
                {
                    Some((_, edges)) => edges.push(edge),
                    None => outgoing.push((connection.source_port.clone(), vec![edge])),
                }
            }
            let info = settings.info();
            PlannedNode {
                id: node.id.clone(),
                node: registry.create(settings),
                accepts: if info.has_input {
                    settings.accepts()
                } else {
                    ItemTypeSet::EMPTY
                },
                combining: info.mode == NodeMode::All,
                outgoing,
            }
        })
        .collect();
    let files = pipeline
        .settings
        .iter()
        .position(|settings| !settings.info().has_input)
        .unwrap_or(0);
    let combining: Vec<usize> = pipeline
        .order
        .iter()
        .copied()
        .filter(|&node| nodes[node].combining)
        .collect();
    let deliveries = pipeline
        .order
        .iter()
        .copied()
        .filter(|&node| pipeline.settings[node].info().delivers)
        .map(|node| {
            let before = ancestors(pipeline, node);
            let waits = combining
                .iter()
                .copied()
                .filter(|combining| before.contains(combining))
                .collect();
            (node, waits)
        })
        .collect();
    FlowPlan {
        nodes,
        files,
        combining,
        deliveries,
    }
}
