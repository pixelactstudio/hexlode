//! Run events, as the browser engine emits them (`RunEvent` in `engine/types.ts`). Serialised as
//! JSON objects with a kebab-case `type` and camelCase fields, so the CLI's NDJSON stream reads
//! like the Studio's events.

use std::collections::BTreeMap;
use std::sync::Mutex;
use std::sync::mpsc::Sender;

use hexlode_format::ItemFormat;
use serde::Serialize;

use crate::output::Delivery;

/// What happened to an item at a node.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemStatus {
    /// The node ran.
    Processed,
    /// A step cache served the result. The native engine has no step cache yet.
    Cached,
    /// The node does not accept the item's type, so the item skips this branch.
    Skipped,
    /// The node could not process the item.
    Failed,
}

/// How a run ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum RunStatus {
    /// Every item went through. Some may have failed at a node.
    Complete,
    /// The run was cancelled.
    Cancelled,
    /// The run passed its time limit.
    TimedOut,
    /// The run could not go on, such as when a delivery failed.
    Failed,
}

/// A warning a node raises about an item (`NodeWarning`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NodeWarning {
    /// A stable code, such as `metadata_dropped`.
    pub code: String,
    /// The warning, in words for people.
    pub message: String,
}

/// A record a node reports about an item (`NodeRecord`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct NodeRecord {
    /// What the record describes.
    pub name: String,
    /// Its fields: strings, numbers, booleans or null.
    pub fields: BTreeMap<String, serde_json::Value>,
}

/// One event of a run.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum RunEvent {
    /// The run began.
    #[serde(rename_all = "camelCase")]
    RunStarted {
        /// The run's id.
        run_id: String,
        /// The number of source items.
        item_count: usize,
    },
    /// An item reached a node.
    #[serde(rename_all = "camelCase")]
    NodeItem {
        /// The node.
        node_id: String,
        /// The source item the item came from. Absent after combining nodes.
        #[serde(skip_serializing_if = "Option::is_none")]
        source: Option<usize>,
        /// What happened.
        status: ItemStatus,
        /// Encoded bytes that entered, when known.
        #[serde(skip_serializing_if = "Option::is_none")]
        bytes_in: Option<u64>,
        /// Encoded bytes that left, when known.
        #[serde(skip_serializing_if = "Option::is_none")]
        bytes_out: Option<u64>,
        /// Time spent, in milliseconds.
        ms: f64,
        /// Why the item failed.
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
        /// The failure's stable code. The browser leaves it out; the native engine adds it.
        #[serde(skip_serializing_if = "Option::is_none")]
        code: Option<String>,
    },
    /// An item travelled along a connection.
    #[serde(rename_all = "camelCase")]
    ConnectionItem {
        /// The connection.
        connection_id: String,
        /// The item's format.
        format: ItemFormat,
        /// Its encoded size, when known.
        #[serde(skip_serializing_if = "Option::is_none")]
        bytes: Option<u64>,
        /// The size of the file it came from.
        source_bytes: u64,
    },
    /// A node reported a record.
    #[serde(rename_all = "camelCase")]
    NodeRecord {
        /// The node.
        node_id: String,
        /// The source item.
        #[serde(skip_serializing_if = "Option::is_none")]
        source: Option<usize>,
        /// The record.
        record: NodeRecord,
    },
    /// A node raised a warning.
    #[serde(rename_all = "camelCase")]
    NodeWarning {
        /// The node.
        node_id: String,
        /// The source item.
        #[serde(skip_serializing_if = "Option::is_none")]
        source: Option<usize>,
        /// The warning.
        warning: NodeWarning,
    },
    /// A source item went through every branch.
    ItemFinished {
        /// The source item.
        index: usize,
    },
    /// An Output node delivered its files.
    #[serde(rename_all = "camelCase")]
    DeliveryReady {
        /// The Output node.
        node_id: String,
        /// What it delivered.
        delivery: Delivery,
    },
    /// The run ended.
    #[serde(rename_all = "camelCase")]
    RunFinished {
        /// The run's id.
        run_id: String,
        /// How it ended.
        status: RunStatus,
        /// Its length, in milliseconds.
        ms: f64,
    },
}

/// Receives events while a run goes on. Called from worker threads, so it must be cheap and must
/// not block for long. It needs to live only as long as the run: the worker threads end before
/// [`Engine::run`](crate::Engine::run) returns, so a sink may borrow from its caller.
pub type EventSink<'a> = dyn Fn(&RunEvent) + Send + Sync + 'a;

/// An event sink that ignores every event.
pub fn ignore_events(_event: &RunEvent) {}

/// An event sink that sends every event into a channel, for consumers on another thread. Events
/// sent after the receiver is gone are dropped.
pub fn channel_sink(sender: Sender<RunEvent>) -> impl Fn(&RunEvent) + Send + Sync {
    let sender = Mutex::new(sender);
    move |event: &RunEvent| {
        if let Ok(sender) = sender.lock() {
            // A closed channel means nobody listens any more, which is not the run's problem.
            let _ = sender.send(event.clone());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::mpsc;

    #[test]
    fn events_serialise_like_the_browser() {
        let event = RunEvent::NodeItem {
            node_id: "resize".to_owned(),
            source: Some(0),
            status: ItemStatus::Processed,
            bytes_in: Some(10),
            bytes_out: None,
            ms: 1.5,
            error: None,
            code: None,
        };
        assert_eq!(
            serde_json::to_value(&event).unwrap(),
            json!({ "type": "node-item", "nodeId": "resize", "source": 0, "status": "processed", "bytesIn": 10, "ms": 1.5 })
        );
        let finished = RunEvent::RunFinished {
            run_id: "r".to_owned(),
            status: RunStatus::TimedOut,
            ms: 0.0,
        };
        assert_eq!(
            serde_json::to_value(&finished).unwrap(),
            json!({ "type": "run-finished", "runId": "r", "status": "timed-out", "ms": 0.0 })
        );
    }

    #[test]
    fn channel_sinks_forward_events() {
        let (sender, receiver) = mpsc::channel();
        let sink = channel_sink(sender);
        sink(&RunEvent::ItemFinished { index: 3 });
        assert_eq!(
            receiver.recv().unwrap(),
            RunEvent::ItemFinished { index: 3 }
        );
        drop(receiver);
        sink(&RunEvent::ItemFinished { index: 4 });
    }
}
