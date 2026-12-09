//! The host: one wasmtime engine and a bounded cache of compiled modules.

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex, PoisonError};

use wasmtime::{Config, Engine};

use crate::digest::sha256_hex;
use crate::error::HostError;
use crate::limits::Limits;
use crate::module::{CustomNodeModule, check_module_size};

/// How many compiled modules a host keeps by default. A compiled module of the largest size takes
/// tens of megabytes of machine code.
pub const DEFAULT_CACHE_CAPACITY: usize = 16;

/// Loads custom nodes and keeps the most recently used ones compiled.
///
/// A host is `Send` and `Sync`: share one across threads. Loading compiles outside the cache
/// lock, so two threads loading the same new module may both compile it; one result is kept.
#[derive(Debug)]
pub struct Host {
    engine: Engine,
    limits: Limits,
    capacity: usize,
    cache: Mutex<Cache>,
}

/// Modules by SHA-256, with the least recently used first in `order`.
#[derive(Debug, Default)]
struct Cache {
    modules: HashMap<String, Arc<CustomNodeModule>>,
    order: VecDeque<String>,
}

impl Host {
    /// A host with these limits and a cache of [`DEFAULT_CACHE_CAPACITY`] modules.
    pub fn new(limits: Limits) -> Result<Self, HostError> {
        Self::with_cache_capacity(limits, DEFAULT_CACHE_CAPACITY)
    }

    /// A host with these limits that keeps up to `capacity` compiled modules. With a capacity of
    /// 0 every load compiles the module again.
    pub fn with_cache_capacity(limits: Limits, capacity: usize) -> Result<Self, HostError> {
        Ok(Self {
            engine: new_engine()?,
            limits,
            capacity,
            cache: Mutex::new(Cache::default()),
        })
    }

    /// The limits every module this host loads runs under.
    pub fn limits(&self) -> &Limits {
        &self.limits
    }

    /// Checks, compiles and caches a module, or returns the cached module with the same SHA-256.
    pub fn load(&self, bytes: &[u8]) -> Result<Arc<CustomNodeModule>, HostError> {
        check_module_size(bytes, &self.limits)?;
        self.load_hashed(bytes, sha256_hex(bytes))
    }

    /// Like [`load`](Self::load), for bytes fetched under a SHA-256 such as a Hub address: fails
    /// with [`HostError::HashMismatch`] unless the bytes hash to `sha256`, 64 lowercase
    /// hexadecimal digits.
    pub fn load_expecting(
        &self,
        bytes: &[u8],
        sha256: &str,
    ) -> Result<Arc<CustomNodeModule>, HostError> {
        check_module_size(bytes, &self.limits)?;
        let actual = sha256_hex(bytes);
        if actual != sha256 {
            return Err(HostError::HashMismatch);
        }
        self.load_hashed(bytes, actual)
    }

    fn load_hashed(
        &self,
        bytes: &[u8],
        sha256: String,
    ) -> Result<Arc<CustomNodeModule>, HostError> {
        if let Some(module) = self.cached(&sha256) {
            return Ok(module);
        }
        let module = Arc::new(CustomNodeModule::compile(
            &self.engine,
            bytes,
            sha256,
            self.limits,
        )?);
        Ok(self.remember(module))
    }

    /// The cached module with this SHA-256 (64 lowercase hexadecimal digits), if there is one.
    /// Finding it marks it as recently used.
    pub fn cached(&self, sha256: &str) -> Option<Arc<CustomNodeModule>> {
        let mut cache = self.cache.lock().unwrap_or_else(PoisonError::into_inner);
        let module = Arc::clone(cache.modules.get(sha256)?);
        cache.touch(sha256);
        Some(module)
    }

    /// How many compiled modules the cache holds.
    pub fn cached_count(&self) -> usize {
        self.cache
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .modules
            .len()
    }

    /// Adds a module to the cache, evicting the least recently used beyond the capacity. When
    /// another thread cached the same module first, returns that one.
    fn remember(&self, module: Arc<CustomNodeModule>) -> Arc<CustomNodeModule> {
        if self.capacity == 0 {
            return module;
        }
        let mut cache = self.cache.lock().unwrap_or_else(PoisonError::into_inner);
        let sha256 = module.sha256().to_owned();
        if let Some(existing) = cache.modules.get(&sha256) {
            let existing = Arc::clone(existing);
            cache.touch(&sha256);
            return existing;
        }
        while cache.modules.len() >= self.capacity {
            let Some(oldest) = cache.order.pop_front() else {
                break;
            };
            cache.modules.remove(&oldest);
        }
        cache.order.push_back(sha256.clone());
        cache.modules.insert(sha256, Arc::clone(&module));
        module
    }
}

impl Cache {
    /// Moves a module to the most recently used end.
    fn touch(&mut self, sha256: &str) {
        let Some(index) = self.order.iter().position(|entry| entry == sha256) else {
            return;
        };
        if let Some(entry) = self.order.remove(index) {
            self.order.push_back(entry);
        }
    }
}

/// The engine every custom node compiles for: fuel on, one memory, deterministic results.
pub(crate) fn new_engine() -> Result<Engine, HostError> {
    let mut config = Config::new();
    // Fuel bounds run time by counting operations, so a module stops at the same point on every
    // machine. Bulk memory operations are charged by the byte.
    config.consume_fuel(true);
    // One memory: the memory limit is per memory. A 64-bit memory validates, so the export check
    // refuses it as `bad_signature`, as the browser host does.
    config.wasm_multi_memory(false);
    config.wasm_memory64(true);
    // The same output on every CPU: relaxed SIMD picks its deterministic lowering, and NaNs are
    // canonical.
    config.relaxed_simd_deterministic(true);
    config.cranelift_nan_canonicalization(true);
    Engine::new(&config).map_err(|_| HostError::Engine)
}
