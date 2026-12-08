//! Holds items waiting at combining nodes until everything upstream is done (`SpillStore`).
//! Items wait in memory, within the run's memory budget.

use std::collections::HashMap;
use std::sync::Mutex;

use crate::error::{NodeError, codes};
use crate::item::Item;

/// An item waiting at a combining node, with its place in the run.
pub(crate) struct Waiting {
    pub order: Vec<u64>,
    pub item: Item,
}

#[derive(Default)]
struct State {
    waiting: HashMap<usize, Vec<Waiting>>,
    bytes: u64,
}

pub(crate) struct Spill {
    budget: Option<u64>,
    state: Mutex<State>,
}

fn unavailable() -> NodeError {
    NodeError::new(codes::MEMORY_BUDGET, "Waiting items are unavailable.")
}

impl Spill {
    pub(crate) fn new(budget: Option<u64>) -> Self {
        Self {
            budget,
            state: Mutex::new(State::default()),
        }
    }

    /// Keeps an item for a combining node, without pixels its file can rebuild.
    pub(crate) fn put(&self, node: usize, order: Vec<u64>, item: &Item) -> Result<(), NodeError> {
        let item = item.storable();
        let bytes = item.memory_bytes() as u64;
        let mut state = self.state.lock().map_err(|_| unavailable())?;
        let total = state.bytes.saturating_add(bytes);
        if self.budget.is_some_and(|budget| total > budget) {
            return Err(NodeError::new(
                codes::MEMORY_BUDGET,
                "The items waiting for this node do not fit in the run's memory budget.",
            ));
        }
        state.bytes = total;
        state
            .waiting
            .entry(node)
            .or_default()
            .push(Waiting { order, item });
        Ok(())
    }

    /// Every item waiting at a node, in item order, freeing their budget.
    pub(crate) fn take(&self, node: usize) -> Vec<Waiting> {
        let Ok(mut state) = self.state.lock() else {
            return Vec::new();
        };
        let mut waiting = state.waiting.remove(&node).unwrap_or_default();
        let freed: u64 = waiting
            .iter()
            .map(|entry| entry.item.memory_bytes() as u64)
            .sum();
        state.bytes = state.bytes.saturating_sub(freed);
        waiting.sort_by(|a, b| a.order.cmp(&b.order));
        waiting
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::source::tests::encoded_item;

    #[test]
    fn items_come_back_in_order_within_the_budget() {
        let spill = Spill::new(Some(10));
        spill
            .put(3, vec![1], &encoded_item("b.png", b"1234"))
            .unwrap();
        spill
            .put(3, vec![0, 2], &encoded_item("a.png", b"1234"))
            .unwrap();
        let error = spill
            .put(3, vec![2], &encoded_item("c.png", b"1234"))
            .unwrap_err();
        assert_eq!(error.code, codes::MEMORY_BUDGET);
        let waiting = spill.take(3);
        let names: Vec<_> = waiting
            .iter()
            .map(|entry| entry.item.meta.name.as_str())
            .collect();
        assert_eq!(names, ["a.png", "b.png"]);
        spill
            .put(3, vec![2], &encoded_item("c.png", b"1234"))
            .unwrap();
        assert!(spill.take(4).is_empty());
    }
}
