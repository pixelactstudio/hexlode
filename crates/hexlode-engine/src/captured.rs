//! Holds back the events of work a node may throw away. Best format and Compress to size encode
//! several candidates and report only the warnings of the one they keep, as the browser's nodes
//! collect each encode's warnings before choosing.

use std::sync::{Mutex, PoisonError};

use crate::events::RunEvent;
use crate::node::NodeContext;

/// The events raised by one piece of work, kept until the node decides whether to report them.
#[derive(Default)]
pub(crate) struct Captured {
    events: Mutex<Vec<RunEvent>>,
}

impl Captured {
    /// Runs `work` with a context whose warnings and records are kept here instead of reported.
    pub(crate) fn run<T>(
        &self,
        context: &NodeContext<'_>,
        work: impl FnOnce(&NodeContext<'_>) -> T,
    ) -> T {
        let keep = |event: RunEvent| {
            self.events
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .push(event);
        };
        let inner = NodeContext {
            node_id: context.node_id,
            source: context.source,
            order: context.order,
            limits: context.limits,
            control: context.control,
            emit: &keep,
            output: context.output,
        };
        work(&inner)
    }

    /// Reports the kept events through `context`.
    pub(crate) fn report(self, context: &NodeContext<'_>) {
        let events = self
            .events
            .into_inner()
            .unwrap_or_else(PoisonError::into_inner);
        for event in events {
            (context.emit)(event);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::NodeError;
    use crate::node::testing::Harness;
    use crate::node::{Node, NodeInput, NodeResult};
    use crate::source::tests::png_item;

    /// Warns twice, keeping the first warning back and reporting it after the second.
    struct Reorders;

    impl Node for Reorders {
        fn run(
            &self,
            input: NodeInput<'_>,
            context: &NodeContext<'_>,
        ) -> Result<Vec<NodeResult>, NodeError> {
            let NodeInput::Each(item) = input else {
                return Err(NodeError::wrong_item("Reorders"));
            };
            let kept = Captured::default();
            kept.run(context, |inner| inner.warn("first", "kept back"));
            let dropped = Captured::default();
            dropped.run(context, |inner| inner.warn("dropped", "never reported"));
            context.warn("second", "reported at once");
            kept.report(context);
            Ok(vec![NodeResult::out(item)])
        }
    }

    #[test]
    fn kept_events_are_reported_only_when_asked() {
        let harness = Harness::new();
        harness.run(&Reorders, png_item(), None).unwrap();
        assert_eq!(harness.warnings(), ["second", "first"]);
    }
}

#[cfg(test)]
pub(crate) mod testing {
    //! Runs combining nodes outside a pipeline, for unit tests.

    use std::collections::BTreeMap;

    use crate::error::NodeError;
    use crate::events::RunEvent;
    use crate::item::Item;
    use crate::node::testing::Harness;
    use crate::node::{Node, NodeContext, NodeInput, NodeResult};

    /// Runs a combining node on every item.
    pub(crate) fn run_all(
        harness: &Harness,
        node: &dyn Node,
        items: Vec<Item>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let events = harness.events.clone();
        let emit = move |event: RunEvent| events.lock().unwrap().push(event);
        let context = NodeContext {
            node_id: "node",
            source: None,
            order: &[0],
            limits: &harness.limits,
            control: &harness.control,
            emit: &emit,
            output: None,
        };
        let count = items.len();
        let mut iterator = items.into_iter();
        node.run(
            NodeInput::All {
                items: &mut iterator,
                count,
            },
            &context,
        )
    }

    /// The records reported so far, as (name, fields).
    pub(crate) fn records(harness: &Harness) -> Vec<(String, BTreeMap<String, serde_json::Value>)> {
        harness
            .events
            .lock()
            .unwrap()
            .iter()
            .filter_map(|event| match event {
                RunEvent::NodeRecord { record, .. } => {
                    Some((record.name.clone(), record.fields.clone()))
                }
                _ => None,
            })
            .collect()
    }

    /// The items a node returned, by port.
    pub(crate) fn outputs(results: Vec<NodeResult>) -> Vec<(String, Item)> {
        results
            .into_iter()
            .map(|result| match result {
                NodeResult::Output { port, item } => (port, item),
                NodeResult::Passed { .. } | NodeResult::Failed { .. } => panic!("expected an item"),
            })
            .collect()
    }
}
