//! Runs a pipeline over source items (`runner.ts` and `flow.ts`).
//!
//! Sources stream through a bounded pool of worker threads. Each source is carried depth first
//! through every branch, so its pixels stay on the thread that decoded them. Combining nodes run
//! once every source is done, in topological order, and each Output node delivers as soon as
//! nothing more can reach it.

use std::cell::OnceCell;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use hexlode_format::{CustomNodeRef, ValidPipeline};
use rayon::prelude::*;
use serde::Serialize;

use crate::control::{RunControl, Stop};
use crate::custom::{MAX_MEMORY_BYTES, missing_custom_nodes, missing_message, uses_custom_nodes};
use crate::error::{NodeError, codes};
use crate::events::{EventSink, ItemStatus, RunEvent, RunStatus};
use crate::item::{Item, ItemMeta};
use crate::limits::{ItemLimits, MEMORY_PER_DECODED_BYTE, RunLimits, WORKER_STACK_BYTES};
use crate::node::{NodeContext, NodeInput, NodeResult};
use crate::output::{Delivery, OutputStore};
use crate::plan::{FlowPlan, plan};
use crate::registry::Registry;
use crate::source::SourceItem;
use crate::spill::Spill;

/// Orders after combining nodes start here, so they never look like source indices
/// (`COMBINING_ORDER`).
const COMBINING_ORDER: u64 = 1_000_000_000_000_000;

/// How a run uses the machine.
#[derive(Debug, Clone)]
pub struct RunOptions {
    /// Worker threads. 0 uses one per available core.
    pub jobs: usize,
    /// Bytes the run may plan to hold at once. Bounds how many sources run in parallel, and how
    /// many items may wait at combining nodes.
    pub memory_budget: Option<u64>,
    /// Limits on each item.
    pub item_limits: ItemLimits,
    /// Limits on the run.
    pub run_limits: RunLimits,
    /// Set to stop the run. Items in progress finish their current node.
    pub cancel: Arc<AtomicBool>,
}

impl Default for RunOptions {
    fn default() -> Self {
        Self {
            jobs: 0,
            memory_budget: None,
            item_limits: ItemLimits::default(),
            run_limits: RunLimits::default(),
            cancel: Arc::new(AtomicBool::new(false)),
        }
    }
}

/// Why a run could not start.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum RunError {
    /// More sources than the run limits allow.
    #[error("A run takes at most {max} files; this one has {count}.")]
    TooManySources {
        /// The number of sources.
        count: usize,
        /// The limit.
        max: usize,
    },
    /// The worker threads could not start.
    #[error("The worker threads could not start: {0}")]
    Threads(String),
    /// Custom nodes the pipeline uses that the registry has no module for, each once, in node
    /// order (`custom_node_missing`).
    #[error("{}", missing_message(.0))]
    MissingCustomNodes(Vec<CustomNodeRef>),
}

/// What happened at one node.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeCounts {
    /// The node.
    pub node_id: String,
    /// Items it processed.
    pub processed: usize,
    /// Items that skipped it.
    pub skipped: usize,
    /// Items that failed at it.
    pub failed: usize,
}

/// An item that failed at a node.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemFailure {
    /// The node.
    pub node_id: String,
    /// The source item, absent after combining nodes.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<usize>,
    /// The source item's name.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// A stable code.
    pub code: String,
    /// What went wrong.
    pub message: String,
}

/// A warning a node raised about an item.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemWarning {
    /// The node.
    pub node_id: String,
    /// The source item, absent after combining nodes.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<usize>,
    /// The source item's name.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// A stable code, such as `metadata_dropped`.
    pub code: String,
    /// The warning.
    pub message: String,
}

/// The outcome of a run.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunReport {
    /// The run's id.
    pub run_id: String,
    /// How it ended.
    pub status: RunStatus,
    /// Why it failed, when it did.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// Its length, in milliseconds.
    pub ms: f64,
    /// The number of source items.
    pub sources: usize,
    /// What happened at each node, in pipeline order.
    pub nodes: Vec<NodeCounts>,
    /// Every failed item.
    pub failures: Vec<ItemFailure>,
    /// Every warning.
    pub warnings: Vec<ItemWarning>,
    /// What each Output node delivered.
    pub deliveries: Vec<Delivery>,
}

/// Runs pipelines with a set of node implementations.
pub struct Engine {
    registry: Registry,
}

impl Engine {
    /// An engine with the given node implementations.
    pub fn new(registry: Registry) -> Self {
        Self { registry }
    }

    /// An engine with the built-in nodes.
    pub fn builtin() -> Self {
        Self::new(Registry::builtin())
    }

    /// The node implementations.
    pub fn registry(&self) -> &Registry {
        &self.registry
    }

    /// Runs a pipeline over sources, saving into `output` and reporting progress to `events`.
    pub fn run(
        &self,
        pipeline: &ValidPipeline,
        sources: &[SourceItem],
        output: &dyn OutputStore,
        options: &RunOptions,
        events: &EventSink<'_>,
    ) -> Result<RunReport, RunError> {
        let limits = &options.run_limits;
        if sources.len() > limits.max_sources {
            return Err(RunError::TooManySources {
                count: sources.len(),
                max: limits.max_sources,
            });
        }
        let missing = missing_custom_nodes(pipeline, &self.registry);
        if !missing.is_empty() {
            return Err(RunError::MissingCustomNodes(missing));
        }
        let started = Instant::now();
        // A custom node's module may grow its memory to the limit while it runs on a worker.
        let guest_memory = if uses_custom_nodes(pipeline) {
            MAX_MEMORY_BYTES as u64
        } else {
            0
        };
        let concurrency = concurrency(options, sources, guest_memory);
        let pool = rayon::ThreadPoolBuilder::new()
            .num_threads(concurrency)
            .stack_size(WORKER_STACK_BYTES)
            .thread_name(|index| format!("hexlode-worker-{index}"))
            .build()
            .map_err(|error| RunError::Threads(error.to_string()))?;
        let plan = plan(pipeline, &self.registry);
        let flow = Flow {
            plan: &plan,
            control: RunControl::new(
                options.cancel.clone(),
                limits
                    .timeout
                    .and_then(|timeout| started.checked_add(timeout)),
            ),
            limits: options.item_limits,
            spill: Spill::new(options.memory_budget),
            output,
            events,
            collector: Collector::new(&plan, sources),
        };
        let run_id = run_id();
        flow.emit(&RunEvent::RunStarted {
            run_id: run_id.clone(),
            item_count: sources.len(),
        });
        let (deliveries, delivery_error) = pool.install(|| flow.run_all(sources));
        let status = match (flow.control.stop(), &delivery_error) {
            (_, Some(_)) => RunStatus::Failed,
            (Some(Stop::Cancelled), None) => RunStatus::Cancelled,
            (Some(Stop::TimedOut), None) => RunStatus::TimedOut,
            (None, None) => RunStatus::Complete,
        };
        let ms = elapsed_ms(started);
        flow.emit(&RunEvent::RunFinished {
            run_id: run_id.clone(),
            status,
            ms,
        });
        let (nodes, failures, warnings) = flow.collector.finish(&plan);
        Ok(RunReport {
            run_id,
            status,
            error: delivery_error,
            ms,
            sources: sources.len(),
            nodes,
            failures,
            warnings,
            deliveries,
        })
    }
}

/// Worker threads: the jobs asked for, fewer when the memory budget cannot hold that many of the
/// largest image at once (`WORKER_MEMORY_PER_DECODED_BYTE`) plus `guest_memory` each, and never
/// more than the sources.
fn concurrency(options: &RunOptions, sources: &[SourceItem], guest_memory: u64) -> usize {
    let jobs = if options.jobs == 0 {
        std::thread::available_parallelism().map_or(1, std::num::NonZeroUsize::get)
    } else {
        options.jobs
    };
    let largest = sources
        .iter()
        .map(SourceItem::decoded_bytes)
        .max()
        .unwrap_or(0);
    let per_source = largest
        .saturating_mul(MEMORY_PER_DECODED_BYTE)
        .saturating_add(guest_memory)
        .max(1);
    let by_memory = options.memory_budget.map_or(usize::MAX, |budget| {
        usize::try_from(budget / per_source).unwrap_or(usize::MAX)
    });
    jobs.min(by_memory).min(sources.len()).max(1)
}

fn run_id() -> String {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_nanos());
    format!("{stamp:x}-{:x}", std::process::id())
}

fn elapsed_ms(started: Instant) -> f64 {
    started.elapsed().as_secs_f64() * 1000.0
}

/// The source index of an item, from its order. Items made by combining nodes have none.
fn source_of(order: &[u64]) -> Option<usize> {
    order
        .first()
        .filter(|&&first| first < COMBINING_ORDER)
        .and_then(|&first| usize::try_from(first).ok())
}

fn sum_sizes<'a>(metas: impl Iterator<Item = &'a ItemMeta>) -> Option<u64> {
    metas.map(|meta| meta.size).sum()
}

/// An item travelling through the flow, loaded on first use and shared by every branch.
struct ItemRef<'a> {
    meta: ItemMeta,
    order: Vec<u64>,
    item: OnceCell<Result<Item, NodeError>>,
    load: Option<&'a (dyn Fn() -> Result<Item, NodeError> + Sync)>,
}

impl<'a> ItemRef<'a> {
    fn ready(item: Item, order: Vec<u64>) -> Self {
        Self {
            meta: item.meta.clone(),
            order,
            item: OnceCell::from(Ok(item)),
            load: None,
        }
    }

    fn lazy(
        meta: ItemMeta,
        order: Vec<u64>,
        load: &'a (dyn Fn() -> Result<Item, NodeError> + Sync),
    ) -> Self {
        Self {
            meta,
            order,
            item: OnceCell::new(),
            load: Some(load),
        }
    }

    fn get(&self) -> Result<Item, NodeError> {
        self.item
            .get_or_init(|| match self.load {
                Some(load) => load(),
                None => Err(NodeError::new(codes::DAMAGED, "The item is missing.")),
            })
            .clone()
    }
}

/// Collects counts, failures and warnings from the events of a run.
struct Collector {
    names: Vec<String>,
    state: Mutex<CollectorState>,
}

#[derive(Default)]
struct CollectorState {
    counts: HashMap<String, NodeCounts>,
    failures: Vec<ItemFailure>,
    warnings: Vec<ItemWarning>,
}

impl Collector {
    fn new(plan: &FlowPlan, sources: &[SourceItem]) -> Self {
        let counts = plan
            .nodes
            .iter()
            .map(|node| {
                (
                    node.id.clone(),
                    NodeCounts {
                        node_id: node.id.clone(),
                        ..NodeCounts::default()
                    },
                )
            })
            .collect();
        Self {
            names: sources
                .iter()
                .map(|source| source.name().to_owned())
                .collect(),
            state: Mutex::new(CollectorState {
                counts,
                ..CollectorState::default()
            }),
        }
    }

    fn name(&self, source: Option<usize>) -> Option<String> {
        source.and_then(|index| self.names.get(index).cloned())
    }

    fn observe(&self, event: &RunEvent) {
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        match event {
            RunEvent::NodeItem {
                node_id,
                source,
                status,
                error,
                code,
                ..
            } => {
                if let Some(counts) = state.counts.get_mut(node_id) {
                    match status {
                        ItemStatus::Processed | ItemStatus::Cached => counts.processed += 1,
                        ItemStatus::Skipped => counts.skipped += 1,
                        ItemStatus::Failed => counts.failed += 1,
                    }
                }
                if *status == ItemStatus::Failed {
                    state.failures.push(ItemFailure {
                        node_id: node_id.clone(),
                        source: *source,
                        name: self.name(*source),
                        code: code.clone().unwrap_or_default(),
                        message: error.clone().unwrap_or_default(),
                    });
                }
            }
            RunEvent::NodeWarning {
                node_id,
                source,
                warning,
            } => state.warnings.push(ItemWarning {
                node_id: node_id.clone(),
                source: *source,
                name: self.name(*source),
                code: warning.code.clone(),
                message: warning.message.clone(),
            }),
            _ => {}
        }
    }

    fn finish(&self, plan: &FlowPlan) -> (Vec<NodeCounts>, Vec<ItemFailure>, Vec<ItemWarning>) {
        let Ok(mut state) = self.state.lock() else {
            return (Vec::new(), Vec::new(), Vec::new());
        };
        let nodes = plan
            .nodes
            .iter()
            .filter_map(|node| state.counts.remove(&node.id))
            .collect();
        let mut failures = std::mem::take(&mut state.failures);
        let mut warnings = std::mem::take(&mut state.warnings);
        failures.sort_by_key(|failure| failure.source);
        warnings.sort_by_key(|warning| warning.source);
        (nodes, failures, warnings)
    }
}

struct Flow<'a> {
    plan: &'a FlowPlan,
    control: RunControl,
    limits: ItemLimits,
    spill: Spill,
    output: &'a dyn OutputStore,
    events: &'a EventSink<'a>,
    collector: Collector,
}

impl Flow<'_> {
    fn emit(&self, event: &RunEvent) {
        self.collector.observe(event);
        (self.events)(event);
    }

    fn emit_item(
        &self,
        node: usize,
        source: Option<usize>,
        status: ItemStatus,
        bytes: (Option<u64>, Option<u64>),
        ms: f64,
        error: Option<&NodeError>,
    ) {
        self.emit(&RunEvent::NodeItem {
            node_id: self.plan.nodes[node].id.clone(),
            source,
            status,
            bytes_in: bytes.0,
            bytes_out: bytes.1,
            ms,
            error: error.map(|error| error.message.clone()),
            code: error.map(|error| error.code.clone()),
        });
    }

    /// Every source, then every combining node, delivering as soon as each Output node can.
    fn run_all(&self, sources: &[SourceItem]) -> (Vec<Delivery>, Option<String>) {
        sources.par_iter().enumerate().for_each(|(index, source)| {
            if self.control.stopped() {
                return;
            }
            self.run_source(index, source);
            if !self.control.stopped() {
                self.emit(&RunEvent::ItemFinished { index });
            }
        });
        let mut deliveries = Vec::new();
        let mut delivered = HashSet::new();
        let mut finished = HashSet::new();
        let mut error = None;
        if !self.control.stopped() {
            self.deliver_ready(
                false,
                &finished,
                &mut delivered,
                &mut deliveries,
                &mut error,
            );
        }
        for (position, &node) in self.plan.combining.iter().enumerate() {
            if self.control.stopped() {
                break;
            }
            self.run_combining(node, position);
            finished.insert(node);
            self.deliver_ready(
                false,
                &finished,
                &mut delivered,
                &mut deliveries,
                &mut error,
            );
        }
        self.deliver_ready(true, &finished, &mut delivered, &mut deliveries, &mut error);
        (deliveries, error)
    }

    fn deliver_ready(
        &self,
        force: bool,
        finished: &HashSet<usize>,
        delivered: &mut HashSet<usize>,
        deliveries: &mut Vec<Delivery>,
        error: &mut Option<String>,
    ) {
        for (node, waits) in &self.plan.deliveries {
            if delivered.contains(node) {
                continue;
            }
            if !force && !waits.iter().all(|wait| finished.contains(wait)) {
                continue;
            }
            delivered.insert(*node);
            let node_id = &self.plan.nodes[*node].id;
            match self.output.deliver(node_id) {
                Ok(delivery) => {
                    self.emit(&RunEvent::DeliveryReady {
                        node_id: node_id.clone(),
                        delivery: delivery.clone(),
                    });
                    deliveries.push(delivery);
                }
                Err(failure) => {
                    error.get_or_insert(failure.message);
                }
            }
        }
    }

    fn run_source(&self, index: usize, source: &SourceItem) {
        let files = &self.plan.nodes[self.plan.files];
        self.emit_item(
            self.plan.files,
            Some(index),
            ItemStatus::Processed,
            (None, source.meta().size),
            0.0,
            None,
        );
        let load = || source.load(&self.limits);
        let item = ItemRef::lazy(source.meta().clone(), vec![index as u64], &load);
        for (port, _) in &files.outgoing {
            self.forward(self.plan.files, port, &item);
        }
    }

    fn forward(&self, node: usize, port: &str, item: &ItemRef<'_>) {
        for edge in self.plan.nodes[node].edges(port) {
            if self.control.stopped() {
                return;
            }
            self.emit(&RunEvent::ConnectionItem {
                connection_id: edge.id.clone(),
                format: item.meta.format,
                bytes: item.meta.size,
                source_bytes: item.meta.source.size,
            });
            self.visit(edge.target, item);
        }
    }

    fn visit(&self, node: usize, item: &ItemRef<'_>) {
        if self.control.stopped() {
            return;
        }
        let planned = &self.plan.nodes[node];
        let source = source_of(&item.order);
        if !planned.accepts.contains(item.meta.format) {
            self.emit_item(node, source, ItemStatus::Skipped, (None, None), 0.0, None);
            return;
        }
        let loaded = match item.get() {
            Ok(loaded) => loaded,
            Err(error) => {
                self.emit_item(
                    node,
                    source,
                    ItemStatus::Failed,
                    (None, None),
                    0.0,
                    Some(&error),
                );
                return;
            }
        };
        if planned.combining {
            if let Err(error) = self.spill.put(node, item.order.clone(), &loaded) {
                self.emit_item(
                    node,
                    source,
                    ItemStatus::Failed,
                    (None, None),
                    0.0,
                    Some(&error),
                );
            }
            return;
        }
        let bytes_in = loaded.meta.size;
        let started = Instant::now();
        let results = self.run_node(node, NodeInput::Each(loaded), source, &item.order);
        let results = results.and_then(|results| {
            if results
                .iter()
                .any(|result| matches!(result, NodeResult::Passed { .. }))
            {
                return Err(NodeError::new(
                    codes::WRONG_ITEM,
                    "Only combining nodes can pass their inputs on.",
                ));
            }
            Ok(results)
        });
        let results = match results {
            Ok(results) => results,
            Err(error) => {
                let ms = elapsed_ms(started);
                self.emit_item(
                    node,
                    source,
                    ItemStatus::Failed,
                    (bytes_in, None),
                    ms,
                    Some(&error),
                );
                return;
            }
        };
        let bytes_out = sum_sizes(results.iter().filter_map(|result| match result {
            NodeResult::Output { item, .. } => Some(&item.meta),
            NodeResult::Passed { .. } => None,
        }));
        let ms = elapsed_ms(started);
        self.emit_item(
            node,
            source,
            ItemStatus::Processed,
            (bytes_in, bytes_out),
            ms,
            None,
        );
        for (index, result) in results.into_iter().enumerate() {
            if let NodeResult::Output { port, item: made } = result {
                let mut order = item.order.clone();
                order.push(index as u64);
                self.forward(node, &port, &ItemRef::ready(made, order));
            }
        }
    }

    fn run_node(
        &self,
        node: usize,
        input: NodeInput<'_>,
        source: Option<usize>,
        order: &[u64],
    ) -> Result<Vec<NodeResult>, NodeError> {
        let planned = &self.plan.nodes[node];
        let emit = |event: RunEvent| self.emit(&event);
        let context = NodeContext {
            node_id: &planned.id,
            source,
            order,
            limits: &self.limits,
            control: &self.control,
            emit: &emit,
            output: Some(self.output),
        };
        let results = planned.node.run(input, &context)?;
        if results.len() > self.limits.max_outputs {
            return Err(NodeError::new(
                codes::TOO_MANY_OUTPUTS,
                format!(
                    "A node may make at most {} items from one item.",
                    self.limits.max_outputs
                ),
            ));
        }
        Ok(results)
    }

    fn run_combining(&self, node: usize, position: usize) {
        let waiting = self.spill.take(node);
        if waiting.is_empty() {
            return;
        }
        let order = vec![COMBINING_ORDER + position as u64];
        let started = Instant::now();
        let mut items = waiting.iter().map(|entry| entry.item.clone());
        let input = NodeInput::All {
            items: &mut items,
            count: waiting.len(),
        };
        let results = self
            .run_node(node, input, None, &order)
            .and_then(|results| {
                let invalid = results.iter().any(|result| {
                matches!(result, NodeResult::Passed { input, .. } if *input >= waiting.len())
            });
                if invalid {
                    return Err(NodeError::new(
                        codes::WRONG_ITEM,
                        "A node passed on an item it did not receive.",
                    ));
                }
                Ok(results)
            });
        let results = match results {
            Ok(results) => results,
            Err(error) => {
                let ms = elapsed_ms(started);
                self.emit_item(
                    node,
                    None,
                    ItemStatus::Failed,
                    (None, None),
                    ms,
                    Some(&error),
                );
                return;
            }
        };
        let bytes_out = sum_sizes(results.iter().map(|result| match result {
            NodeResult::Output { item, .. } => &item.meta,
            NodeResult::Passed { input, .. } => &waiting[*input].item.meta,
        }));
        let ms = elapsed_ms(started);
        self.emit_item(
            node,
            None,
            ItemStatus::Processed,
            (None, bytes_out),
            ms,
            None,
        );
        for (index, result) in results.into_iter().enumerate() {
            // A passed input keeps its order, so it keeps the source it came from.
            let (port, item) = match result {
                NodeResult::Output { port, item } => {
                    let mut made = order.clone();
                    made.push(index as u64);
                    (port, ItemRef::ready(item, made))
                }
                NodeResult::Passed { port, input } => {
                    let entry = &waiting[input];
                    (
                        port,
                        ItemRef::ready(entry.item.clone(), entry.order.clone()),
                    )
                }
            };
            self.forward(node, &port, &item);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sources_come_from_orders() {
        assert_eq!(source_of(&[3, 0, 1]), Some(3));
        assert_eq!(source_of(&[COMBINING_ORDER, 0]), None);
        assert_eq!(source_of(&[]), None);
    }

    #[test]
    fn sizes_sum_only_when_all_are_known() {
        let meta = |size| ItemMeta {
            size,
            ..crate::source::tests::png_item().meta
        };
        let known = [meta(Some(2)), meta(Some(3))];
        assert_eq!(sum_sizes(known.iter()), Some(5));
        let unknown = [meta(Some(2)), meta(None)];
        assert_eq!(sum_sizes(unknown.iter()), None);
    }

    #[test]
    fn concurrency_follows_jobs_memory_and_sources() {
        let options = RunOptions {
            jobs: 8,
            ..RunOptions::default()
        };
        assert_eq!(concurrency(&options, &[], 0), 1);
        let budgeted = RunOptions {
            jobs: 8,
            memory_budget: Some(1),
            ..RunOptions::default()
        };
        assert_eq!(concurrency(&budgeted, &[], 0), 1);
    }
}
