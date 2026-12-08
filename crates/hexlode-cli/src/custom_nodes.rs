//! The custom node modules a pipeline needs (ADR 0023): from `.wasm` files the caller names, and
//! from a Hub when the caller gives one. Every module is matched to the pipeline's
//! `requires.customNodes` by the SHA-256 of its bytes, and refused when the bytes hash to anything
//! else.
//!
//! A Hub serves a module at `GET {hub}/v1/hub/nodes/{sha256}/module`. Downloads go only to
//! `https` addresses, or `http` on this machine, are capped at the module size limit and a time
//! limit, and are cached in the user's cache folder by SHA-256 once their hash is checked.

use std::collections::HashMap;
use std::fmt;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::time::Duration;

use hexlode_engine::Registry;
use hexlode_engine::custom::{
    CustomNodeRefusal, CustomNodes, HostError, MAX_MODULE_BYTES, sha256_hex, shared_host,
    used_custom_nodes,
};
use hexlode_engine::error::codes;
use hexlode_format::{CustomNodeRef, ValidPipeline};
use ureq::Agent;
use ureq::http::{StatusCode, Uri};

use crate::exit::{Exit, Failure};

/// The longest one download may take, connecting included.
pub const HUB_TIMEOUT: Duration = Duration::from_secs(60);
/// The longest connecting to a Hub may take.
pub const HUB_CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// Redirects a download follows. An `https` Hub never redirects to `http`.
const HUB_MAX_REDIRECTS: u32 = 3;
/// Overrides the cache folder: modules are kept in `custom-nodes` inside it.
pub const CACHE_DIR_VARIABLE: &str = "HEXLODE_CACHE_DIR";

/// What `hexlode run`, `validate` and `watch` tell people who did not give a module.
pub const COMMAND_LINE_HINT: &str =
    "Pass its module with --custom-node FILE.wasm, or download it with --hub URL.";

/// A Hub that serves custom node modules by SHA-256.
#[derive(Clone)]
pub struct Hub {
    base: String,
    agent: Agent,
}

impl fmt::Debug for Hub {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("Hub")
            .field("base", &self.base)
            .finish_non_exhaustive()
    }
}

fn invalid_hub(text: &str) -> Failure {
    Failure::new(
        Exit::Usage,
        "invalid_hub_url",
        format!(
            "{text} cannot be used as a Hub. Give an https address, such as https://api.hexlode.app, or http://localhost with a port."
        ),
    )
}

impl Hub {
    /// A Hub at `text`: an `https` address, or an `http` address on this machine (`localhost`,
    /// `127.0.0.1` or `[::1]`), without a query or fragment. A trailing `/` is dropped.
    pub fn parse(text: &str) -> Result<Self, Failure> {
        let base = text.trim().trim_end_matches('/');
        let uri: Uri = base.parse().map_err(|_| invalid_hub(text))?;
        let host = uri.host().unwrap_or_default();
        let https = match uri.scheme_str() {
            Some("https") => true,
            Some("http") if matches!(host, "localhost" | "127.0.0.1" | "[::1]" | "::1") => false,
            _ => return Err(invalid_hub(text)),
        };
        if host.is_empty() || uri.query().is_some() || base.contains('#') {
            return Err(invalid_hub(text));
        }
        let config = Agent::config_builder()
            .https_only(https)
            .max_redirects(HUB_MAX_REDIRECTS)
            .http_status_as_error(false)
            .timeout_global(Some(HUB_TIMEOUT))
            .timeout_connect(Some(HUB_CONNECT_TIMEOUT))
            .user_agent(concat!("hexlode/", env!("CARGO_PKG_VERSION")))
            .build();
        Ok(Self {
            base: base.to_owned(),
            agent: config.into(),
        })
    }

    /// A Hub from an optional command-line value.
    pub fn from_option(text: Option<&str>) -> Result<Option<Self>, Failure> {
        text.map(Self::parse).transpose()
    }

    /// The address it was given, without a trailing `/`.
    pub fn base(&self) -> &str {
        &self.base
    }

    /// Where the Hub serves the module with this SHA-256.
    pub fn module_url(&self, sha256: &str) -> String {
        format!("{}/v1/hub/nodes/{sha256}/module", self.base)
    }

    /// A module from the cache, or else downloaded and then cached. `None` when the Hub does not
    /// have it.
    fn fetch(&self, node: &CustomNodeRef) -> Result<Option<Vec<u8>>, Failure> {
        let cache = cache_folder();
        if let Some(bytes) = cache
            .as_deref()
            .and_then(|folder| read_cached(folder, &node.sha256))
        {
            return Ok(Some(bytes));
        }
        let Some(bytes) = self.download(node)? else {
            return Ok(None);
        };
        if let Some(folder) = cache {
            // The cache only saves a download next time; a run goes on without it.
            let _ = write_cached(&folder, &node.sha256, &bytes);
        }
        Ok(Some(bytes))
    }

    /// Downloads a module and checks its size and SHA-256. `None` when the Hub answers 404.
    fn download(&self, node: &CustomNodeRef) -> Result<Option<Vec<u8>>, Failure> {
        let url = self.module_url(&node.sha256);
        let unreachable = |reason: String| {
            Failure::new(
                Exit::Input,
                "hub_unreachable",
                format!(
                    "The custom node {} could not be downloaded from {}: {reason}.",
                    node.id, self.base
                ),
            )
        };
        let mut response = self
            .agent
            .get(url.as_str())
            .call()
            .map_err(|error| unreachable(error.to_string()))?;
        let status = response.status();
        if status == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if status != StatusCode::OK {
            return Err(unreachable(format!("the Hub answered {status}")));
        }
        let limit = MAX_MODULE_BYTES as u64;
        let bytes = response
            .body_mut()
            .with_config()
            .limit(limit)
            .read_to_vec()
            .map_err(|error| match error {
                ureq::Error::BodyExceedsLimit(_) => too_large(&node.id),
                other => unreachable(other.to_string()),
            })?;
        if sha256_hex(&bytes) != node.sha256 {
            return Err(Failure::new(
                Exit::Pipeline,
                codes::HASH_MISMATCH,
                format!(
                    "{} sent bytes for the custom node {} ({}) that hash to something else, so they were not used.",
                    self.base, node.id, node.sha256
                ),
            ));
        }
        Ok(Some(bytes))
    }
}

fn too_large(name: &str) -> Failure {
    Failure::new(
        Exit::Pipeline,
        "module_too_large",
        format!(
            "The custom node {name} is larger than {} MB.",
            MAX_MODULE_BYTES / 1024 / 1024
        ),
    )
}

/// The folder modules are cached in: `custom-nodes` inside `HEXLODE_CACHE_DIR`, or inside a
/// `hexlode` folder in the user's cache folder.
pub fn cache_folder() -> Option<PathBuf> {
    let variable = |name: &str| {
        std::env::var_os(name)
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
    };
    let root = if let Some(folder) = variable(CACHE_DIR_VARIABLE) {
        folder
    } else if cfg!(windows) {
        variable("LOCALAPPDATA")?.join("hexlode").join("cache")
    } else if cfg!(target_os = "macos") {
        variable("HOME")?
            .join("Library")
            .join("Caches")
            .join("hexlode")
    } else {
        variable("XDG_CACHE_HOME")
            .filter(|folder| folder.is_absolute())
            .or_else(|| variable("HOME").map(|home| home.join(".cache")))?
            .join("hexlode")
    };
    Some(root.join("custom-nodes"))
}

fn cached_path(folder: &Path, sha256: &str) -> PathBuf {
    folder.join(format!("{sha256}.wasm"))
}

/// A cached module whose bytes still hash to its name. A damaged entry is removed.
fn read_cached(folder: &Path, sha256: &str) -> Option<Vec<u8>> {
    let path = cached_path(folder, sha256);
    let bytes = read_limited(&path).ok()??;
    if sha256_hex(&bytes) == sha256 {
        return Some(bytes);
    }
    let _ = fs::remove_file(&path);
    None
}

/// Writes a module into the cache through a temporary file, so a reader never sees half of it.
fn write_cached(folder: &Path, sha256: &str, bytes: &[u8]) -> io::Result<()> {
    fs::create_dir_all(folder)?;
    let partial = folder.join(format!(".{sha256}.{}.partial", std::process::id()));
    fs::write(&partial, bytes)?;
    fs::rename(&partial, cached_path(folder, sha256)).inspect_err(|_| {
        let _ = fs::remove_file(&partial);
    })
}

/// A file's bytes, or `None` when it is larger than a module may be.
fn read_limited(path: &Path) -> io::Result<Option<Vec<u8>>> {
    let file = File::open(path)?;
    let limit = MAX_MODULE_BYTES as u64;
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes)?;
    Ok((bytes.len() as u64 <= limit).then_some(bytes))
}

/// Reads a module file the caller named, within the module size limit.
pub fn read_module(path: &Path) -> Result<Vec<u8>, Failure> {
    match read_limited(path) {
        Ok(Some(bytes)) => Ok(bytes),
        Ok(None) => Err(too_large(&path.display().to_string())),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Err(Failure::new(
            Exit::Input,
            "input_missing",
            format!("{} does not exist.", path.display()),
        )),
        Err(error) => Err(Failure::new(
            Exit::Input,
            "input_unreadable",
            format!("{} could not be read: {error}.", path.display()),
        )),
    }
}

/// The built-in nodes and the custom nodes a pipeline needs, with the ones nobody gave.
pub struct Gathered {
    /// The built-in nodes and every custom node that was given.
    pub registry: Registry,
    /// Custom nodes the pipeline uses whose modules were neither given nor on the Hub.
    pub missing: Vec<CustomNodeRef>,
}

fn refused_module(node: &CustomNodeRef, error: &HostError) -> Failure {
    Failure::new(
        Exit::Pipeline,
        error.code(),
        format!(
            "The custom node {} ({}) cannot run: {error}.",
            node.id, node.sha256
        ),
    )
}

/// Loads the custom nodes a pipeline uses from module files and the Hub, and checks the settings
/// of each against its module's manifest. Every file is read; those the pipeline does not need
/// are left out.
///
/// Fails when a file cannot be read, when a module is refused (its code is the host's, such as
/// `invalid_module` or `hash_mismatch`), or when a node's settings do not fit (`bad_settings`).
/// Modules nobody gave are listed in [`Gathered::missing`].
pub fn gather(
    pipeline: &ValidPipeline,
    files: &[PathBuf],
    hub: Option<&Hub>,
) -> Result<Gathered, Failure> {
    let mut registry = Registry::builtin();
    let mut given: HashMap<String, Vec<u8>> = HashMap::new();
    for path in files {
        let bytes = read_module(path)?;
        given.insert(sha256_hex(&bytes), bytes);
    }
    let used = used_custom_nodes(pipeline);
    if used.is_empty() {
        return Ok(Gathered {
            registry,
            missing: Vec::new(),
        });
    }
    let host = shared_host()
        .map_err(|error| Failure::new(Exit::Internal, error.code(), format!("{error}.")))?;
    let mut custom = CustomNodes::new(host);
    let mut missing = Vec::new();
    for node in used {
        let bytes = match given.remove(&node.sha256) {
            Some(bytes) => bytes,
            None => match hub {
                Some(hub) => match hub.fetch(&node)? {
                    Some(bytes) => bytes,
                    None => {
                        missing.push(node);
                        continue;
                    }
                },
                None => {
                    missing.push(node);
                    continue;
                }
            },
        };
        custom
            .load(&node.sha256, &bytes)
            .map_err(|error| refused_module(&node, &error))?;
    }
    custom
        .check_settings(pipeline)
        .map_err(|refusal| Failure::new(Exit::Pipeline, refusal.code(), refusal.to_string()))?;
    custom.register(&mut registry);
    Ok(Gathered { registry, missing })
}

/// The failure for custom nodes nobody gave, naming each by id and SHA-256, then `hint` when
/// there is one.
pub fn missing_failure(missing: &[CustomNodeRef], hint: &str) -> Failure {
    let refusal = CustomNodeRefusal::Missing(missing.to_vec());
    let message = if hint.is_empty() {
        refusal.to_string()
    } else {
        format!("{refusal} {hint}")
    };
    Failure::new(Exit::Pipeline, refusal.code(), message)
}

/// Like [`gather`], but fails with `custom_node_missing` when a module is missing.
pub fn prepare(
    pipeline: &ValidPipeline,
    files: &[PathBuf],
    hub: Option<&Hub>,
    hint: &str,
) -> Result<Registry, Failure> {
    let gathered = gather(pipeline, files, hub)?;
    if !gathered.missing.is_empty() {
        return Err(missing_failure(&gathered.missing, hint));
    }
    Ok(gathered.registry)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hubs_are_https_or_this_machine() {
        let hub = Hub::parse("https://api.hexlode.app/").unwrap();
        assert_eq!(hub.base(), "https://api.hexlode.app");
        assert_eq!(
            hub.module_url(&"ab".repeat(32)),
            format!(
                "https://api.hexlode.app/v1/hub/nodes/{}/module",
                "ab".repeat(32)
            )
        );
        assert!(Hub::parse("https://example.com/hexlode/api").is_ok());
        for local in [
            "http://localhost:3001",
            "http://127.0.0.1:8787/",
            "http://[::1]:3001",
        ] {
            assert!(Hub::parse(local).is_ok(), "{local}");
        }
        for refused in [
            "http://api.hexlode.app",
            "http://192.168.1.4:3001",
            "ftp://api.hexlode.app",
            "api.hexlode.app",
            "https://api.hexlode.app/?token=1",
            "https://",
            "",
        ] {
            let failure = Hub::parse(refused).unwrap_err();
            assert_eq!(
                (failure.exit, failure.code.as_str()),
                (Exit::Usage, "invalid_hub_url"),
                "{refused}"
            );
        }
    }

    #[test]
    fn the_cache_keeps_modules_whose_bytes_match_their_name() {
        let folder = tempfile::tempdir().unwrap();
        let bytes = b"\0asm module bytes".to_vec();
        let sha256 = sha256_hex(&bytes);
        assert_eq!(read_cached(folder.path(), &sha256), None);
        write_cached(folder.path(), &sha256, &bytes).unwrap();
        assert_eq!(read_cached(folder.path(), &sha256), Some(bytes));
        // An entry whose bytes changed is dropped.
        fs::write(cached_path(folder.path(), &sha256), b"other bytes").unwrap();
        assert_eq!(read_cached(folder.path(), &sha256), None);
        assert!(!cached_path(folder.path(), &sha256).exists());
    }

    #[test]
    fn module_files_are_read_within_the_size_limit() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("big.wasm");
        fs::write(&path, vec![0_u8; MAX_MODULE_BYTES + 1]).unwrap();
        assert_eq!(read_module(&path).unwrap_err().code, "module_too_large");
        fs::write(&path, vec![0_u8; 8]).unwrap();
        assert_eq!(read_module(&path).unwrap().len(), 8);
        let missing = read_module(&folder.path().join("missing.wasm")).unwrap_err();
        assert_eq!(
            (missing.exit, missing.code.as_str()),
            (Exit::Input, "input_missing")
        );
    }
}
