//! `hexlode mcp`: a Model Context Protocol server on stdin and stdout, so agents can list nodes,
//! check and run pipelines, and inspect images (ADR 0029).
//!
//! The tools in [`tools`] are plain functions. This module serves them with the `rmcp` SDK: each
//! call runs on a blocking thread, holds work slots so runs never overlap, and ends at the
//! server's time limit. A call that ends early, by its time limit or because the client
//! cancelled it, sets its cancel flag, which stops a run in progress cleanly.

pub mod roots;
pub mod tools;

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use rmcp::model::{
    CallToolRequestParams, CallToolResult, Implementation, ListToolsResult, PaginatedRequestParams,
    ServerCapabilities, ServerInfo, Tool, ToolAnnotations,
};
use rmcp::service::{MaybeSendFuture, RequestContext};
use rmcp::{ErrorData, RoleServer, ServerHandler, ServiceExt};
use serde_json::{Map, Value, json};
use tokio::sync::Semaphore;

use crate::cli::McpArgs;
use crate::custom_nodes::Hub;
use crate::exit::{Exit, Failure};
use roots::AllowedRoots;
use tools::{ToolContext, ToolSpec, WORK_SLOTS};

/// How long the server waits for calls still running once the client has gone.
const SHUTDOWN_GRACE: Duration = Duration::from_secs(5);

const INSTRUCTIONS: &str = "Hexlode runs image pipelines (.hexlode files or pipeline links) on \
    local files. Call list_nodes to see the node types, validate_pipeline to check a pipeline, \
    run_pipeline to run one over images into a folder, and inspect_image to read an image's \
    format, size and metadata. Paths must be absolute and inside the folders the server allows. \
    A pipeline with custom nodes needs their .wasm modules in customNodes.";

/// Sets a call's cancel flag when the call ends, however it ends. A run still going after its
/// call timed out, or was cancelled and dropped, then stops at its next node.
struct CancelOnDrop(Arc<AtomicBool>);

impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        self.0.store(true, Ordering::SeqCst);
    }
}

/// The server.
pub struct Server {
    roots: Arc<AllowedRoots>,
    hub: Option<Arc<Hub>>,
    timeout: Duration,
    slots: Arc<Semaphore>,
    tools: Vec<Tool>,
}

fn object(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(map) => map,
        _ => Map::new(),
    }
}

fn tool(spec: ToolSpec) -> Tool {
    let annotations = ToolAnnotations::with_title(spec.title)
        .read_only(spec.read_only)
        .destructive(false)
        .open_world(false);
    Tool::new(
        spec.name,
        spec.description,
        Arc::new(object(spec.input_schema)),
    )
    .with_title(spec.title)
    .with_annotations(annotations)
}

/// The tool result for a tool's outcome. Failures are tool errors the client shows, with the
/// same code and exit class `hexlode` uses.
fn tool_result(outcome: Result<Value, Failure>) -> CallToolResult {
    match outcome {
        Ok(value) => CallToolResult::structured(value),
        Err(failure) => CallToolResult::structured_error(json!({
            "error": {
                "code": failure.code,
                "message": failure.message,
                "exit": failure.exit,
                "exitCode": failure.exit.code(),
            }
        })),
    }
}

impl Server {
    /// A server for these folders, with a time limit per call. Custom nodes are downloaded only
    /// from `hub`, when there is one.
    pub fn new(roots: AllowedRoots, hub: Option<Hub>, timeout: Duration) -> Self {
        Self {
            roots: Arc::new(roots),
            hub: hub.map(Arc::new),
            timeout,
            slots: Arc::new(Semaphore::new(WORK_SLOTS as usize)),
            tools: tools::specs().into_iter().map(tool).collect(),
        }
    }

    /// Runs a tool on a blocking thread within the time limit.
    async fn run(&self, spec: ToolSpec, arguments: Map<String, Value>) -> Result<Value, Failure> {
        let cancel = Arc::new(AtomicBool::new(false));
        let _cancel_on_drop = CancelOnDrop(Arc::clone(&cancel));
        let context = ToolContext {
            roots: Arc::clone(&self.roots),
            cancel,
            timeout: self.timeout,
            hub: self.hub.clone(),
        };
        let slots = Arc::clone(&self.slots);
        let work = async move {
            // The permit moves into the blocking task, so a run that outlives its call still
            // holds its slots until it stops.
            let permit = if spec.slots == 0 {
                None
            } else {
                Some(slots.acquire_many_owned(spec.slots).await.map_err(|_| {
                    Failure::new(
                        Exit::Internal,
                        "server_closed",
                        "The server is shutting down.",
                    )
                })?)
            };
            tokio::task::spawn_blocking(move || {
                let outcome = tools::call(spec.name, &arguments, &context);
                drop(permit);
                outcome
            })
            .await
            .map_err(|error| {
                Failure::new(
                    Exit::Internal,
                    "tool_failed",
                    format!("The tool stopped unexpectedly: {error}"),
                )
            })?
        };
        // A run times out inside the engine at the same limit and reports what it delivered;
        // this bound is for everything else, such as waiting for a slot.
        let limit = self.timeout + SHUTDOWN_GRACE;
        match tokio::time::timeout(limit, work).await {
            Ok(outcome) => outcome,
            Err(_) => Err(Failure::new(
                Exit::Stopped,
                "timed_out",
                format!(
                    "The call took longer than {} seconds.",
                    self.timeout.as_secs()
                ),
            )),
        }
    }
}

impl ServerHandler for Server {
    fn get_info(&self) -> ServerInfo {
        let implementation =
            Implementation::new("hexlode", env!("CARGO_PKG_VERSION")).with_title("Hexlode");
        ServerInfo::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(implementation)
            .with_instructions(INSTRUCTIONS)
    }

    fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> impl Future<Output = Result<ListToolsResult, ErrorData>> + MaybeSendFuture + '_ {
        std::future::ready(Ok(ListToolsResult::with_all_items(self.tools.clone())))
    }

    fn get_tool(&self, name: &str) -> Option<Tool> {
        self.tools.iter().find(|tool| tool.name == name).cloned()
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, ErrorData> {
        let Some(spec) = tools::find(&request.name) else {
            return Err(ErrorData::invalid_params(
                format!("There is no tool named {}.", request.name),
                None,
            ));
        };
        let arguments = request.arguments.unwrap_or_default();
        Ok(tool_result(self.run(spec, arguments).await))
    }
}

/// Serves the tools on stdin and stdout until the client closes stdin.
pub fn command(args: &McpArgs) -> Result<Exit, Failure> {
    let roots = AllowedRoots::new(&args.allow)?;
    let hub = Hub::from_option(args.hub.as_deref())?;
    let server = Server::new(roots, hub, Duration::from_secs(args.timeout));
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .map_err(|error| {
            Failure::new(
                Exit::Internal,
                "mcp_failed",
                format!("The server could not start: {error}"),
            )
        })?;
    let outcome = runtime.block_on(async move {
        let running = server
            .serve(rmcp::transport::stdio())
            .await
            .map_err(|error| {
                Failure::new(
                    Exit::Internal,
                    "mcp_failed",
                    format!("The MCP session could not start: {error}"),
                )
            })?;
        running.waiting().await.map_err(|error| {
            Failure::new(
                Exit::Internal,
                "mcp_failed",
                format!("The MCP session failed: {error}"),
            )
        })?;
        Ok(Exit::Ok)
    });
    // Calls still running were cancelled when the session ended; they get a moment to stop and
    // remove their staging folders.
    runtime.shutdown_timeout(SHUTDOWN_GRACE);
    outcome
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tools_carry_their_schema_title_and_hints() {
        let server = Server::new(AllowedRoots::default(), None, Duration::from_secs(5));
        let names: Vec<&str> = server.tools.iter().map(|tool| tool.name.as_ref()).collect();
        assert_eq!(
            names,
            [
                "list_nodes",
                "validate_pipeline",
                "run_pipeline",
                "inspect_image"
            ]
        );
        let run = server.get_tool("run_pipeline").unwrap();
        assert_eq!(
            run.input_schema["required"],
            json!(["pipeline", "inputs", "output"])
        );
        let hints = run.annotations.unwrap();
        assert_eq!(hints.read_only_hint, Some(false));
        assert_eq!(hints.destructive_hint, Some(false));
        assert!(server.get_tool("nope").is_none());
    }

    #[test]
    fn failures_become_tool_errors_with_their_code() {
        let result = tool_result(Err(Failure::new(Exit::Usage, "path_not_allowed", "No.")));
        assert_eq!(result.is_error, Some(true));
        let content = result.structured_content.unwrap();
        assert_eq!(content["error"]["code"], "path_not_allowed");
        assert_eq!(content["error"]["exitCode"], 2);
        let result = tool_result(Ok(json!({ "valid": true })));
        assert_eq!(result.is_error, Some(false));
    }

    #[test]
    fn calls_run_and_cancel_flags_are_set_when_they_end() {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let server = Server::new(AllowedRoots::default(), None, Duration::from_secs(5));
        let outcome = runtime.block_on(server.run(tools::find("list_nodes").unwrap(), Map::new()));
        assert!(outcome.unwrap()["nodes"].is_array());
        let flag = Arc::new(AtomicBool::new(false));
        drop(CancelOnDrop(Arc::clone(&flag)));
        assert!(flag.load(Ordering::SeqCst));
    }
}
