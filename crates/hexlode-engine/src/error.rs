//! Errors of one item at one node, and of a whole run.

use serde::Serialize;

/// Stable codes of item errors. Callers match on these, never on messages.
pub mod codes {
    /// The node type has no native implementation yet.
    pub const NOT_IMPLEMENTED: &str = "not_implemented";
    /// The file's format cannot be read or written by this build.
    pub const UNSUPPORTED_FORMAT: &str = "unsupported_format";
    /// The file is larger than the input limit.
    pub const FILE_TOO_LARGE: &str = "file_too_large";
    /// The image's size is zero or larger than the decode limits.
    pub const INVALID_DIMENSIONS: &str = "invalid_dimensions";
    /// The file is damaged or cut short.
    pub const DAMAGED: &str = "damaged";
    /// An encoder or decoder failed for a reason unrelated to the input.
    pub const CODEC_FAILED: &str = "codec_failed";
    /// The file could not be read.
    pub const READ_FAILED: &str = "read_failed";
    /// Output storage refused a file.
    pub const OUTPUT_FAILED: &str = "output_failed";
    /// Waiting items would pass the run's memory budget.
    pub const MEMORY_BUDGET: &str = "memory_budget";
    /// A node produced more items than the per-item limit allows.
    pub const TOO_MANY_OUTPUTS: &str = "too_many_outputs";
    /// The node received an item it cannot handle.
    pub const WRONG_ITEM: &str = "wrong_item";
    /// The run stopped, by cancellation or its time limit, before the node could start.
    pub const CANCELLED: &str = "cancelled";

    // Custom nodes (`crate::custom`). An item that fails inside a custom node carries the code
    // of `hexlode-wasm-host`, as the browser reports it: `trap`, `timeout`, `out_of_memory`,
    // `bad_output`, `guest_error`, `bad_settings` or `bad_input`. Loading a module fails with
    // `module_too_large`, `invalid_module`, `hash_mismatch`, `has_imports`, `missing_export`,
    // `bad_signature`, `abi_version` or `bad_manifest`.

    /// A pipeline uses a custom node whose module was not given.
    pub const CUSTOM_NODE_MISSING: &str = "custom_node_missing";
    /// A custom node's settings do not fit its module's manifest.
    pub const BAD_SETTINGS: &str = "bad_settings";
    /// A custom node returned an output the host cannot accept.
    pub const BAD_OUTPUT: &str = "bad_output";
    /// A custom node module is not WebAssembly the host can run.
    pub const INVALID_MODULE: &str = "invalid_module";
    /// A custom node module's bytes do not hash to the SHA-256 they were fetched under.
    pub const HASH_MISMATCH: &str = "hash_mismatch";
}

/// Why a node could not process an item. The item fails at that node; the run goes on.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error, Serialize)]
#[error("{message}")]
pub struct NodeError {
    /// One of [`codes`], or a node's own code.
    pub code: String,
    /// What went wrong, in words for people.
    pub message: String,
}

impl NodeError {
    /// An error with a code and a message.
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }

    /// The error of a node type without a native implementation.
    pub fn not_implemented(label: &str, node_type: &str) -> Self {
        Self::new(
            codes::NOT_IMPLEMENTED,
            format!("{label} ({node_type}) is not available in the native engine yet."),
        )
    }

    pub(crate) fn wrong_item(label: &str) -> Self {
        Self::new(
            codes::WRONG_ITEM,
            format!("{label} received an item it cannot handle."),
        )
    }
}
