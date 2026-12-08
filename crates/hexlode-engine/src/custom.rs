//! Custom nodes: sandboxed WebAssembly modules a pipeline names as `custom:<sha256>` and lists
//! under `requires.customNodes` (ADR 0023). They run through `hexlode-wasm-host` the way
//! `nodes/custom-node.ts` runs them in the browser: one image in, its pixels turned upright, one
//! image out of port `out`, settings checked against the module's manifest. The result replaces
//! the pixels, so the item's encoded size becomes unknown.
//!
//! # Running a pipeline with custom nodes
//!
//! 1. Make a [`CustomNodes`] set around a [`Host`], usually [`shared_host`], and [`load`] each
//!    module the caller has under the SHA-256 the pipeline lists. Bytes that hash to anything else
//!    fail with `hash_mismatch`.
//! 2. [`CustomNodes::check`] refuses the pipeline when a custom node it uses has no module, or its
//!    settings do not fit the module's manifest.
//! 3. Run with `Engine::new(custom.registry())`. [`Engine::run`](crate::Engine::run) refuses a
//!    pipeline whose custom nodes are not all in its registry.
//!
//! Compiled modules are shared by every worker thread; each call runs in a fresh instance of its
//! own. A call is bounded by its module's fuel, and the engine checks for cancellation and its
//! time limit before each call.
//!
//! [`load`]: CustomNodes::load

use std::collections::BTreeMap;
use std::sync::{Arc, OnceLock};

use hexlode_format::catalogue::{CUSTOM_NODE, custom_sha256};
use hexlode_format::{CustomNodeRef, NodeSettings, ValidPipeline};
use serde_json::Value;

pub use hexlode_wasm_host::{
    CustomNodeModule, Host, HostError, Limits as ModuleLimits, MAX_MEMORY_BYTES, MAX_MODULE_BYTES,
    sha256_hex,
};

use crate::error::{NodeError, codes};
use crate::image::{image_of, pixels_of, with_upright_pixels};
use crate::imaging::checked_size;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};
use crate::pixels::Pixels;
use crate::registry::Registry;

/// The host every caller in this process shares, with the contract's limits. It is made on first
/// use, so a process that runs no custom node never starts wasmtime.
pub fn shared_host() -> Result<Arc<Host>, HostError> {
    static HOST: OnceLock<Result<Arc<Host>, HostError>> = OnceLock::new();
    HOST.get_or_init(|| Host::new(ModuleLimits::default()).map(Arc::new))
        .clone()
}

/// The custom node modules a run may use, by SHA-256.
#[derive(Debug, Clone)]
pub struct CustomNodes {
    host: Arc<Host>,
    modules: BTreeMap<String, Arc<CustomNodeModule>>,
}

/// Why a pipeline's custom nodes cannot run.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CustomNodeRefusal {
    /// Custom nodes the pipeline uses whose modules were not given, each once, in node order.
    #[error("{}", missing_message(.0))]
    Missing(Vec<CustomNodeRef>),
    /// A custom node's settings do not fit its module's manifest.
    #[error("The settings of node {node_id} do not fit its custom node ({sha256}): {reason}.")]
    Settings {
        /// The pipeline node.
        node_id: String,
        /// Its module's SHA-256.
        sha256: String,
        /// What is wrong with them.
        reason: String,
    },
}

impl CustomNodeRefusal {
    /// A stable code: [`codes::CUSTOM_NODE_MISSING`] or `bad_settings`.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Missing(_) => codes::CUSTOM_NODE_MISSING,
            Self::Settings { .. } => codes::BAD_SETTINGS,
        }
    }
}

pub(crate) fn missing_message(missing: &[CustomNodeRef]) -> String {
    let names: Vec<String> = missing
        .iter()
        .map(|node| format!("{} ({})", node.id, node.sha256))
        .collect();
    let (noun, verb) = if missing.len() == 1 {
        ("custom node", "was")
    } else {
        ("custom nodes", "were")
    };
    format!(
        "This pipeline needs the {noun} {}, which {verb} not given.",
        names.join(", ")
    )
}

impl CustomNodes {
    /// An empty set whose modules load through `host`.
    pub fn new(host: Arc<Host>) -> Self {
        Self {
            host,
            modules: BTreeMap::new(),
        }
    }

    /// The host modules load through.
    pub fn host(&self) -> &Arc<Host> {
        &self.host
    }

    /// Checks, compiles and adds a module fetched under `sha256`, 64 lowercase hexadecimal
    /// digits. Fails with `hash_mismatch` unless the bytes hash to it, and with the host's other
    /// codes when the module is too large, does not compile, imports anything, does not follow the
    /// ABI or has an invalid manifest.
    pub fn load(&mut self, sha256: &str, bytes: &[u8]) -> Result<Arc<CustomNodeModule>, HostError> {
        let module = self.host.load_expecting(bytes, sha256)?;
        self.modules
            .insert(module.sha256().to_owned(), Arc::clone(&module));
        Ok(module)
    }

    /// Adds a module that is already loaded.
    pub fn insert(&mut self, module: Arc<CustomNodeModule>) {
        self.modules.insert(module.sha256().to_owned(), module);
    }

    /// The module with this SHA-256.
    pub fn get(&self, sha256: &str) -> Option<&Arc<CustomNodeModule>> {
        self.modules.get(sha256)
    }

    /// How many modules the set holds.
    pub fn len(&self) -> usize {
        self.modules.len()
    }

    /// Whether the set holds no module.
    pub fn is_empty(&self) -> bool {
        self.modules.is_empty()
    }

    /// Adds a node for each module to `registry`, under its full `custom:<sha256>` type.
    pub fn register(&self, registry: &mut Registry) {
        for module in self.modules.values() {
            let module = Arc::clone(module);
            let node_type = format!("{}:{}", CUSTOM_NODE.node_type, module.sha256());
            registry.register(&node_type, move |settings| match settings {
                NodeSettings::Custom(custom) if custom.sha256() == module.sha256() => {
                    let settings = Value::Object(custom.settings.clone());
                    Some(Box::new(CustomNode::new(Arc::clone(&module), &settings)) as Box<dyn Node>)
                }
                _ => None,
            });
        }
    }

    /// The built-in nodes and these custom nodes.
    pub fn registry(&self) -> Registry {
        let mut registry = Registry::builtin();
        self.register(&mut registry);
        registry
    }

    /// Refuses a pipeline that uses a custom node without its module here, or gives a custom node
    /// settings its manifest refuses.
    pub fn check(&self, pipeline: &ValidPipeline) -> Result<(), CustomNodeRefusal> {
        let missing = missing_modules(pipeline, |sha256| self.modules.contains_key(sha256));
        if !missing.is_empty() {
            return Err(CustomNodeRefusal::Missing(missing));
        }
        self.check_settings(pipeline)
    }

    /// Refuses a pipeline that gives a custom node settings its manifest refuses. Custom nodes
    /// without their module here are left out.
    pub fn check_settings(&self, pipeline: &ValidPipeline) -> Result<(), CustomNodeRefusal> {
        for (node, settings) in pipeline.pipeline().nodes.iter().zip(&pipeline.settings) {
            let NodeSettings::Custom(custom) = settings else {
                continue;
            };
            let Some(module) = self.modules.get(custom.sha256()) else {
                continue;
            };
            let given = Value::Object(custom.settings.clone());
            if let Err(error) = module.manifest().settings.validate(&given) {
                return Err(CustomNodeRefusal::Settings {
                    node_id: node.id.clone(),
                    sha256: custom.sha256().to_owned(),
                    reason: reason_of(&error),
                });
            }
        }
        Ok(())
    }
}

/// The custom nodes a pipeline uses whose `custom:<sha256>` type `registry` does not implement,
/// each once, in node order, with the id the pipeline's `requires` gives them.
pub fn missing_custom_nodes(pipeline: &ValidPipeline, registry: &Registry) -> Vec<CustomNodeRef> {
    missing_modules(pipeline, |sha256| {
        registry.implements(&format!("{}:{sha256}", CUSTOM_NODE.node_type))
    })
}

/// The custom nodes a pipeline uses, each once, in node order, with the id the pipeline's
/// `requires` gives them. Modules a pipeline lists but no node uses are left out.
pub fn used_custom_nodes(pipeline: &ValidPipeline) -> Vec<CustomNodeRef> {
    missing_modules(pipeline, |_| false)
}

/// Whether a pipeline uses any custom node.
pub(crate) fn uses_custom_nodes(pipeline: &ValidPipeline) -> bool {
    pipeline
        .settings
        .iter()
        .any(|settings| matches!(settings, NodeSettings::Custom(_)))
}

fn missing_modules(pipeline: &ValidPipeline, has: impl Fn(&str) -> bool) -> Vec<CustomNodeRef> {
    let required = pipeline
        .file
        .requires
        .as_ref()
        .map(|requires| requires.custom_nodes.as_slice())
        .unwrap_or_default();
    let mut missing: Vec<CustomNodeRef> = Vec::new();
    for node in &pipeline.pipeline().nodes {
        let Some(sha256) = custom_sha256(&node.node_type) else {
            continue;
        };
        if has(sha256) || missing.iter().any(|known| known.sha256 == sha256) {
            continue;
        }
        // A valid pipeline lists every custom node it uses; the hash stands in for a missing id.
        let id = required
            .iter()
            .find(|custom| custom.sha256 == sha256)
            .map_or_else(|| sha256.to_owned(), |custom| custom.id.clone());
        missing.push(CustomNodeRef {
            id,
            sha256: sha256.to_owned(),
        });
    }
    missing
}

/// The host's message as a clause: its own words, which never carry text from the module.
fn reason_of(error: &HostError) -> String {
    match error {
        HostError::BadSettings { reason } => (*reason).to_owned(),
        other => other.to_string(),
    }
}

/// A sentence for people from a host error.
fn sentence(error: &HostError) -> String {
    let text = error.to_string();
    let mut characters = text.chars();
    match characters.next() {
        Some(first) => format!(
            "The custom node failed: {}{}.",
            first.to_lowercase(),
            characters.as_str()
        ),
        None => "The custom node failed.".to_owned(),
    }
}

/// One pipeline node of a custom type.
struct CustomNode {
    module: Arc<CustomNodeModule>,
    /// The settings as JSON, or why the manifest refuses them.
    settings: Result<Vec<u8>, HostError>,
}

impl CustomNode {
    fn new(module: Arc<CustomNodeModule>, settings: &Value) -> Self {
        let settings = module.manifest().settings.validate(settings).and_then(|_| {
            serde_json::to_vec(settings).map_err(|_| HostError::BadSettings {
                reason: "they cannot be written",
            })
        });
        Self { module, settings }
    }
}

impl Node for CustomNode {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let label = CUSTOM_NODE.label;
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item(label));
        };
        let settings = self
            .settings
            .as_ref()
            .map_err(|error| NodeError::new(error.code(), sentence(error)))?;
        let image = image_of(&item, label)?;
        let upright = pixels_of(image, context)?
            .as_ref()
            .clone()
            .apply_orientation(item.meta.orientation());
        // A call is bounded by its fuel, not by the run's clock, so the run's limit is checked
        // before it starts.
        if context.is_cancelled() {
            return Err(NodeError::new(
                codes::CANCELLED,
                "The run stopped before the custom node ran.",
            ));
        }
        let result = self
            .module
            .process(settings, upright.width, upright.height, &upright.data)
            .map_err(|error| NodeError::new(error.code(), sentence(&error)))?;
        drop(upright);
        checked_size(
            context.limits(),
            u64::from(result.width),
            u64::from(result.height),
        )?;
        let pixels = Pixels::new(result.width, result.height, result.rgba).ok_or_else(|| {
            NodeError::new(
                codes::BAD_OUTPUT,
                "The custom node returned pixels that do not match their size.",
            )
        })?;
        Ok(vec![NodeResult::out(with_upright_pixels(
            &item, image, pixels,
        ))])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_modules_are_named_by_id_and_hash() {
        let one = CustomNodeRefusal::Missing(vec![CustomNodeRef {
            id: "@someone/glow@1.0.0".to_owned(),
            sha256: "ab".repeat(32),
        }]);
        assert_eq!(
            one.to_string(),
            format!(
                "This pipeline needs the custom node @someone/glow@1.0.0 ({}), which was not given.",
                "ab".repeat(32)
            )
        );
        assert_eq!(one.code(), "custom_node_missing");
    }

    #[test]
    fn host_errors_read_as_sentences() {
        assert_eq!(
            sentence(&HostError::Timeout),
            "The custom node failed: the module ran out of time."
        );
        assert_eq!(
            sentence(&HostError::GuestError { code: 3 }),
            "The custom node failed: the module failed with error code 3."
        );
    }
}
