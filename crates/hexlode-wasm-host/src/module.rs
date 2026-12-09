//! One compiled custom node: checking it when it loads and running it on an image.

use wasmtime::{
    Engine, ExternType, Instance, Memory, Module, ResourceLimiter, Store, Trap, TypedFunc, ValType,
};

use crate::abi::{
    ABI_VERSION, EXPORT_ABI_VERSION, EXPORT_ALLOC, EXPORT_FREE, EXPORT_MANIFEST, EXPORT_MEMORY,
    EXPORT_PROCESS, OUTPUT_HEADER_BYTES, Region, unpack,
};
use crate::digest::sha256_hex;
use crate::error::HostError;
use crate::limits::{Limits, MAX_MEMORY_BYTES, MAX_TABLE_ELEMENTS};
use crate::manifest::Manifest;

/// The size of a WebAssembly page, the only page size the host accepts.
const PAGE_BYTES: u64 = 64 * 1024;
/// Tables a module may have. Modules from Rust and C have one.
const MAX_TABLES: usize = 4;

/// RGBA8 pixels with straight alpha, row by row from the top left.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Image {
    /// Width in pixels.
    pub width: u32,
    /// Height in pixels.
    pub height: u32,
    /// `width * height * 4` bytes.
    pub rgba: Vec<u8>,
}

/// A custom node that compiled, exports the ABI, and returned a valid manifest.
///
/// Every [`process`](Self::process) call runs in a fresh store and instance, so no state carries
/// over between calls, and calls on different threads do not share anything mutable.
#[derive(Debug)]
pub struct CustomNodeModule {
    module: Module,
    limits: Limits,
    sha256: String,
    manifest: Manifest,
}

/// The value types the ABI uses.
#[derive(Debug, Clone, Copy)]
enum Num {
    I32,
    I64,
}

/// The kind and signature each export must have.
enum Expected {
    Memory,
    Func(&'static [Num], &'static [Num]),
}

const REQUIRED_EXPORTS: [(&str, Expected); 6] = [
    (EXPORT_MEMORY, Expected::Memory),
    (EXPORT_ABI_VERSION, Expected::Func(&[], &[Num::I32])),
    (EXPORT_ALLOC, Expected::Func(&[Num::I32], &[Num::I32])),
    (EXPORT_FREE, Expected::Func(&[Num::I32, Num::I32], &[])),
    (EXPORT_MANIFEST, Expected::Func(&[], &[Num::I64])),
    (
        EXPORT_PROCESS,
        Expected::Func(
            &[Num::I32, Num::I32, Num::I32, Num::I32, Num::I32, Num::I32],
            &[Num::I64],
        ),
    ),
];

impl CustomNodeModule {
    /// Loads a module with an engine of its own. A [`Host`](crate::Host) shares one engine and
    /// caches modules, so prefer [`Host::load`](crate::Host::load) when loading more than one.
    pub fn load(bytes: &[u8], limits: &Limits) -> Result<Self, HostError> {
        check_module_size(bytes, limits)?;
        let engine = crate::host::new_engine()?;
        Self::compile(&engine, bytes, sha256_hex(bytes), *limits)
    }

    /// Compiles and checks a module whose size was already checked.
    pub(crate) fn compile(
        engine: &Engine,
        bytes: &[u8],
        sha256: String,
        limits: Limits,
    ) -> Result<Self, HostError> {
        let module = Module::from_binary(engine, bytes).map_err(|_| HostError::InvalidModule)?;
        check_imports(&module)?;
        check_exports(&module, &limits)?;
        let manifest = read_manifest(&module, &limits)?;
        Ok(Self {
            module,
            limits,
            sha256,
            manifest,
        })
    }

    /// The SHA-256 of the module's bytes, 64 lowercase hexadecimal digits.
    pub fn sha256(&self) -> &str {
        &self.sha256
    }

    /// The manifest the module returned when it loaded.
    pub fn manifest(&self) -> &Manifest {
        &self.manifest
    }

    /// The limits the module runs under.
    pub fn limits(&self) -> &Limits {
        &self.limits
    }

    /// Runs the node on one image.
    ///
    /// `settings_json` is a JSON object, or `null`, within the settings size limit. It is checked
    /// against the settings the manifest describes, and the module receives it with every default
    /// filled in and whole numbers written without a fraction. `rgba` must hold
    /// `width * height * 4` bytes, and the size must be within the image limits. The output is
    /// checked the same way before it is returned.
    pub fn process(
        &self,
        settings_json: &[u8],
        width: u32,
        height: u32,
        rgba: &[u8],
    ) -> Result<Image, HostError> {
        let limits = &self.limits;
        let settings_json = self.settings_for_module(settings_json)?;
        if !limits.allows_size(width, height) {
            return Err(HostError::BadInput {
                reason: "the image size is outside the limits",
            });
        }
        let pixels = u64::from(width) * u64::from(height);
        if u64::try_from(rgba.len()).ok() != pixels.checked_mul(4) {
            return Err(HostError::BadInput {
                reason: "the pixels do not match the image size",
            });
        }

        let mut run = Run::start(&self.module, limits, limits.process_fuel)?;
        let settings = run.copy_in(&settings_json)?;
        let image = run.copy_in(rgba)?;
        let process: TypedFunc<(u32, u32, u32, u32, u32, u32), i64> = run.func(EXPORT_PROCESS)?;
        let result = process
            .call(
                &mut run.store,
                (
                    settings.ptr,
                    settings.len,
                    width,
                    height,
                    image.ptr,
                    image.len,
                ),
            )
            .map_err(|error| run.failure(&error))?;

        let region = match unpack(result) {
            Ok(region) => region,
            Err(code) => return Err(run.or_out_of_memory(HostError::GuestError { code })),
        };
        let output = run.read(region).ok_or_else(|| {
            run.or_out_of_memory(HostError::BadOutput {
                reason: "the output is outside the module's memory",
            })
        })?;
        decode_output(output, limits)
    }

    /// Checks settings against the manifest and writes them as the module receives them.
    fn settings_for_module(&self, settings_json: &[u8]) -> Result<Vec<u8>, HostError> {
        let bad = |reason| HostError::BadSettings { reason };
        if settings_json.len() > self.limits.max_settings_bytes {
            return Err(bad("they are larger than the limit"));
        }
        let given: serde_json::Value =
            serde_json::from_slice(settings_json).map_err(|_| bad("they are not UTF-8 JSON"))?;
        let settings = self.manifest.settings.validate(&given)?;
        let bytes = serde_json::to_vec(&settings).map_err(|_| bad("they cannot be written"))?;
        // Defaults can make the settings longer than the ones given.
        if bytes.len() > self.limits.max_settings_bytes {
            return Err(bad("they are larger than the limit"));
        }
        Ok(bytes)
    }
}

/// Checks the module's size before anything else reads it.
pub(crate) fn check_module_size(bytes: &[u8], limits: &Limits) -> Result<(), HostError> {
    if bytes.len() > limits.max_module_bytes {
        return Err(HostError::ModuleTooLarge {
            size: bytes.len(),
            limit: limits.max_module_bytes,
        });
    }
    Ok(())
}

fn check_imports(module: &Module) -> Result<(), HostError> {
    let count = module.imports().len();
    if count > 0 {
        return Err(HostError::HasImports { count });
    }
    Ok(())
}

/// Checks the exports in the browser host's order, so both report the same code for the same
/// module: every export's presence and kind first, then the function signatures and the memory's
/// type, then the memory's initial size, then its declared maximum.
fn check_exports(module: &Module, limits: &Limits) -> Result<(), HostError> {
    let exports: Vec<(&'static str, ExternType, Expected)> = REQUIRED_EXPORTS
        .into_iter()
        .map(|(name, expected)| {
            let export = module
                .exports()
                .find(|export| export.name() == name)
                .ok_or(HostError::MissingExport { name })?;
            let kind_matches = matches!(
                (export.ty(), &expected),
                (ExternType::Memory(_), Expected::Memory)
                    | (ExternType::Func(_), Expected::Func(..))
            );
            if !kind_matches {
                return Err(HostError::BadSignature { name });
            }
            Ok((name, export.ty(), expected))
        })
        .collect::<Result<_, _>>()?;

    for (name, ty, expected) in &exports {
        let name = *name;
        match (ty, expected) {
            (ExternType::Func(func), Expected::Func(params, results)) => {
                if !types_match(func.params(), params) || !types_match(func.results(), results) {
                    return Err(HostError::BadSignature { name });
                }
            }
            // One 32-bit, unshared memory with standard pages.
            (ExternType::Memory(memory), Expected::Memory) => {
                if memory.is_64() || memory.is_shared() || memory.page_size() != PAGE_BYTES {
                    return Err(HostError::BadSignature { name });
                }
            }
            _ => return Err(HostError::BadSignature { name }),
        }
    }

    let limit = u64::try_from(limits.max_memory_bytes).unwrap_or(u64::MAX);
    // The maximum is held to the contract's limit, as the browser host holds it, whatever lower
    // limit growth is capped at here.
    let ceiling = u64::try_from(MAX_MEMORY_BYTES).unwrap_or(u64::MAX);
    for (_, ty, _) in &exports {
        if let ExternType::Memory(memory) = ty {
            let initial = memory.minimum().checked_mul(PAGE_BYTES);
            if initial.is_none_or(|initial| initial > limit) {
                return Err(HostError::OutOfMemory {
                    limit: limits.max_memory_bytes,
                });
            }
            let maximum = memory
                .maximum()
                .and_then(|pages| pages.checked_mul(PAGE_BYTES));
            if maximum.is_none_or(|maximum| maximum > ceiling) {
                return Err(HostError::UnboundedMemory {
                    limit: MAX_MEMORY_BYTES,
                });
            }
        }
    }
    Ok(())
}

fn types_match(actual: impl ExactSizeIterator<Item = ValType>, expected: &[Num]) -> bool {
    actual.len() == expected.len()
        && actual
            .zip(expected)
            .all(|(actual, expected)| match expected {
                Num::I32 => matches!(actual, ValType::I32),
                Num::I64 => matches!(actual, ValType::I64),
            })
}

/// Instantiates the module once to check its ABI version and read its manifest.
fn read_manifest(module: &Module, limits: &Limits) -> Result<Manifest, HostError> {
    let mut run = Run::start(module, limits, limits.inspect_fuel)?;

    let abi_version: TypedFunc<(), i32> = run.func(EXPORT_ABI_VERSION)?;
    let found = abi_version
        .call(&mut run.store, ())
        .map_err(|error| run.failure(&error))?;
    if found != ABI_VERSION {
        return Err(HostError::AbiVersion { found });
    }

    let manifest: TypedFunc<(), i64> = run.func(EXPORT_MANIFEST)?;
    let packed = manifest
        .call(&mut run.store, ())
        .map_err(|error| run.failure(&error))?;
    let bad = |reason| HostError::BadManifest { reason };
    let region = unpack(packed).map_err(|_| bad("hexlode_manifest returned an error code"))?;
    let len = usize::try_from(region.len).unwrap_or(usize::MAX);
    if len == 0 || len > limits.max_manifest_bytes {
        return Err(bad("it must be between 1 byte and the size limit"));
    }
    let bytes = run
        .read(region)
        .ok_or_else(|| bad("it is outside the module's memory"))?;
    Manifest::parse(bytes, limits.max_manifest_bytes)
}

/// Reads an output: an 8-byte header with the width and height, then exactly the pixels.
fn decode_output(output: &[u8], limits: &Limits) -> Result<Image, HostError> {
    let bad = |reason| HostError::BadOutput { reason };
    let Some((header, rgba)) = output.split_first_chunk::<OUTPUT_HEADER_BYTES>() else {
        return Err(bad("the output is shorter than its header"));
    };
    let width = u32::from_le_bytes([header[0], header[1], header[2], header[3]]);
    let height = u32::from_le_bytes([header[4], header[5], header[6], header[7]]);
    if !limits.allows_size(width, height) {
        return Err(bad("the output size is outside the limits"));
    }
    let expected = (u64::from(width) * u64::from(height)).checked_mul(4);
    if u64::try_from(rgba.len()).ok() != expected {
        return Err(bad("the output header does not match the output length"));
    }
    Ok(Image {
        width,
        height,
        rgba: rgba.to_vec(),
    })
}

/// Grants memory and table growth up to the limits, and remembers whether it refused any.
struct Limiter {
    max_memory_bytes: usize,
    refused: bool,
}

impl ResourceLimiter for Limiter {
    fn memory_growing(
        &mut self,
        _current: usize,
        desired: usize,
        _maximum: Option<usize>,
    ) -> wasmtime::Result<bool> {
        let allowed = desired <= self.max_memory_bytes;
        self.refused |= !allowed;
        Ok(allowed)
    }

    fn table_growing(
        &mut self,
        _current: usize,
        desired: usize,
        _maximum: Option<usize>,
    ) -> wasmtime::Result<bool> {
        let allowed = desired <= MAX_TABLE_ELEMENTS;
        self.refused |= !allowed;
        Ok(allowed)
    }

    fn instances(&self) -> usize {
        1
    }

    fn tables(&self) -> usize {
        MAX_TABLES
    }

    fn memories(&self) -> usize {
        1
    }
}

/// One instance of a module in a store of its own, with fuel and memory limits.
struct Run {
    store: Store<Limiter>,
    instance: Instance,
    memory: Memory,
    max_memory_bytes: usize,
}

impl Run {
    fn start(module: &Module, limits: &Limits, fuel: u64) -> Result<Self, HostError> {
        let limiter = Limiter {
            max_memory_bytes: limits.max_memory_bytes,
            refused: false,
        };
        let mut store = Store::new(module.engine(), limiter);
        store.limiter(|limiter| limiter);
        store.set_fuel(fuel).map_err(|_| HostError::Engine)?;
        // Instantiating runs the module's start function, if it has one, under the same fuel.
        let instance = match Instance::new(&mut store, module, &[]) {
            Ok(instance) => instance,
            Err(error) => return Err(classify(&error, &store, limits.max_memory_bytes)),
        };
        let memory =
            instance
                .get_memory(&mut store, EXPORT_MEMORY)
                .ok_or(HostError::MissingExport {
                    name: EXPORT_MEMORY,
                })?;
        Ok(Self {
            store,
            instance,
            memory,
            max_memory_bytes: limits.max_memory_bytes,
        })
    }

    fn func<Params, Results>(
        &mut self,
        name: &'static str,
    ) -> Result<TypedFunc<Params, Results>, HostError>
    where
        Params: wasmtime::WasmParams,
        Results: wasmtime::WasmResults,
    {
        self.instance
            .get_typed_func(&mut self.store, name)
            .map_err(|_| HostError::BadSignature { name })
    }

    /// Allocates guest memory with `hexlode_alloc` and copies `bytes` into it.
    fn copy_in(&mut self, bytes: &[u8]) -> Result<Region, HostError> {
        let len = u32::try_from(bytes.len()).map_err(|_| HostError::BadInput {
            reason: "the input is larger than a module's memory",
        })?;
        let alloc: TypedFunc<u32, u32> = self.func(EXPORT_ALLOC)?;
        let ptr = alloc
            .call(&mut self.store, len)
            .map_err(|error| self.failure(&error))?;
        if ptr == 0 {
            // A null pointer is the module saying it could not allocate.
            return Err(self.out_of_memory());
        }
        // Memory outside the module's own is memory it could not allocate, as the browser host
        // reports it.
        let start = usize::try_from(ptr).map_err(|_| self.out_of_memory())?;
        if self.memory.write(&mut self.store, start, bytes).is_err() {
            return Err(self.out_of_memory());
        }
        Ok(Region { ptr, len })
    }

    fn out_of_memory(&self) -> HostError {
        HostError::OutOfMemory {
            limit: self.max_memory_bytes,
        }
    }

    /// The guest bytes of a region, when the whole region is inside the module's memory.
    fn read(&self, region: Region) -> Option<&[u8]> {
        let start = usize::try_from(region.ptr).ok()?;
        let end = start.checked_add(usize::try_from(region.len).ok()?)?;
        self.memory.data(&self.store).get(start..end)
    }

    fn failure(&self, error: &wasmtime::Error) -> HostError {
        classify(error, &self.store, self.max_memory_bytes)
    }

    /// A refused memory or table growth explains whatever failure followed it.
    fn or_out_of_memory(&self, error: HostError) -> HostError {
        if self.store.data().refused {
            self.out_of_memory()
        } else {
            error
        }
    }
}

/// Turns a wasmtime error into a host error: fuel first, then refused growth, then the trap.
fn classify(error: &wasmtime::Error, store: &Store<Limiter>, max_memory_bytes: usize) -> HostError {
    let trap = error.downcast_ref::<Trap>().copied();
    if trap == Some(Trap::OutOfFuel) {
        return HostError::Timeout;
    }
    if store.data().refused || error.is::<wasmtime::OutOfMemory>() {
        return HostError::OutOfMemory {
            limit: max_memory_bytes,
        };
    }
    let reason = if let Some(trap) = trap {
        trap.to_string()
    } else {
        String::from("the module failed to run")
    };
    HostError::Trap { reason }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn header(width: u32, height: u32) -> Vec<u8> {
        let mut bytes = width.to_le_bytes().to_vec();
        bytes.extend_from_slice(&height.to_le_bytes());
        bytes
    }

    #[test]
    fn decodes_an_output_whose_header_matches_its_length() {
        let mut output = header(2, 1);
        output.extend_from_slice(&[1, 2, 3, 4, 5, 6, 7, 8]);
        let image = decode_output(&output, &Limits::default()).expect("valid output");
        assert_eq!((image.width, image.height), (2, 1));
        assert_eq!(image.rgba, vec![1, 2, 3, 4, 5, 6, 7, 8]);
    }

    #[test]
    fn rejects_outputs_that_lie_about_their_size() {
        let limits = Limits::default();
        let code = |output: &[u8]| decode_output(output, &limits).map_err(|error| error.code());

        assert_eq!(code(&[0; 7]), Err("bad_output"));
        let mut short = header(2, 2);
        short.extend_from_slice(&[0; 15]);
        assert_eq!(code(&short), Err("bad_output"));
        let mut long = header(1, 1);
        long.extend_from_slice(&[0; 5]);
        assert_eq!(code(&long), Err("bad_output"));
        assert_eq!(code(&header(0, 0)), Err("bad_output"));
        let mut huge = header(u32::MAX, u32::MAX);
        huge.extend_from_slice(&[0; 4]);
        assert_eq!(code(&huge), Err("bad_output"));
    }
}
