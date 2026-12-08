//! Why a custom node could not be loaded or run. Messages never carry text from the module.

/// A failure to load or run a custom node. [`HostError::code`] is stable; the message is for people.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum HostError {
    /// The module is larger than [`Limits::max_module_bytes`](crate::Limits::max_module_bytes).
    #[error("the module is {size} bytes, over the limit of {limit} bytes")]
    ModuleTooLarge {
        /// The module's size in bytes.
        size: usize,
        /// The limit in bytes.
        limit: usize,
    },
    /// The bytes are not a valid WebAssembly module, or use a feature the host turns off.
    #[error("the bytes are not a WebAssembly module this host can run")]
    InvalidModule,
    /// The module's SHA-256 is not the one it was fetched under.
    #[error("the module's SHA-256 does not match the one expected")]
    HashMismatch,
    /// The module imports something. Custom nodes may not import anything.
    #[error("the module has {count} imports, and custom nodes may not import anything")]
    HasImports {
        /// How many imports the module declares.
        count: usize,
    },
    /// A required export is missing.
    #[error("the module does not export `{name}`")]
    MissingExport {
        /// The missing export.
        name: &'static str,
    },
    /// A required export has the wrong kind or signature.
    #[error("the module's export `{name}` has the wrong type")]
    BadSignature {
        /// The export with the wrong type.
        name: &'static str,
    },
    /// `hexlode_abi_version` returned a version this host does not run.
    #[error("the module implements ABI version {found}, and this host runs version 1")]
    AbiVersion {
        /// The version the module returned.
        found: i32,
    },
    /// The manifest is missing, too large, not JSON, or not shaped as the ABI requires.
    #[error("the module's manifest is invalid: {reason}")]
    BadManifest {
        /// What is wrong with it.
        reason: &'static str,
    },
    /// The settings are too large, not JSON, or do not fit the settings the manifest describes.
    #[error("the settings are invalid: {reason}")]
    BadSettings {
        /// What is wrong with them.
        reason: &'static str,
    },
    /// The input image's size is outside the limits or its pixels do not match its size.
    #[error("the input image is invalid: {reason}")]
    BadInput {
        /// What is wrong with it.
        reason: &'static str,
    },
    /// The module needed more memory or table space than the limits allow.
    #[error("the module needed more than {limit} bytes of memory")]
    OutOfMemory {
        /// The memory limit in bytes.
        limit: usize,
    },
    /// The module's memory declares no maximum, or a maximum above the contract's memory limit.
    /// A declared maximum lets the engine refuse growth itself, as the browser host requires.
    #[error("the module's memory must declare a maximum of at most {limit} bytes")]
    UnboundedMemory {
        /// The contract's memory limit in bytes.
        limit: usize,
    },
    /// The module used up its fuel before it returned.
    #[error("the module ran out of time")]
    Timeout,
    /// The module trapped: it hit `unreachable`, divided by zero, overflowed its stack, or read
    /// outside its memory.
    #[error("the module stopped with a trap: {reason}")]
    Trap {
        /// The trap, as wasmtime describes it.
        reason: String,
    },
    /// The module returned a pointer, length or header the host cannot accept.
    #[error("the module returned an invalid result: {reason}")]
    BadOutput {
        /// What is wrong with it.
        reason: &'static str,
    },
    /// `hexlode_process` returned a negative value: the module's own error code.
    #[error("the module failed with error code {code}")]
    GuestError {
        /// The magnitude of the negative value the module returned.
        code: u64,
    },
    /// The WebAssembly engine could not be configured.
    #[error("the WebAssembly engine could not be started")]
    Engine,
}

impl HostError {
    /// A stable code for the failure, in `snake_case`, that the engine and the API report.
    pub fn code(&self) -> &'static str {
        match self {
            Self::ModuleTooLarge { .. } => "module_too_large",
            Self::InvalidModule => "invalid_module",
            Self::HashMismatch => "hash_mismatch",
            Self::HasImports { .. } => "has_imports",
            Self::MissingExport { .. } => "missing_export",
            Self::BadSignature { .. } => "bad_signature",
            Self::AbiVersion { .. } => "abi_version",
            Self::BadManifest { .. } => "bad_manifest",
            Self::BadSettings { .. } => "bad_settings",
            Self::BadInput { .. } => "bad_input",
            Self::OutOfMemory { .. } | Self::UnboundedMemory { .. } => "out_of_memory",
            Self::Timeout => "timeout",
            Self::Trap { .. } => "trap",
            Self::BadOutput { .. } => "bad_output",
            Self::GuestError { .. } => "guest_error",
            Self::Engine => "engine",
        }
    }
}
