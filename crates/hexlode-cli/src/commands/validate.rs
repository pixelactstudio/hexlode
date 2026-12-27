//! `hexlode validate`: checks a pipeline file or link without running it.

use hexlode_engine::Registry;
use hexlode_engine::compat::{ConnectionCheck, UnsupportedSetting, analyse, unsupported_settings};
use hexlode_format::{IgnoredSetting, ValidPipeline, ignored_settings, node_info};
use serde::Serialize;

use crate::cli::ValidateArgs;
use crate::exit::{Exit, Failure};
use crate::pipeline_source::read_pipeline;
use crate::report::{print_json, print_stdout};

/// A connection that not every item can travel.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ConnectionNote {
    /// The connection.
    pub id: String,
    /// What the target does with what arrives.
    pub check: ConnectionCheck,
}

/// A node type this build cannot run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct MissingNode {
    /// The node type.
    #[serde(rename = "type")]
    pub node_type: String,
    /// Its name.
    pub label: String,
}

/// What `hexlode validate` found in a pipeline that was not refused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Validation {
    /// Always true: a refused pipeline is a failure.
    pub valid: bool,
    /// The pipeline's name.
    pub name: String,
    /// The number of nodes.
    pub nodes: usize,
    /// The number of connections.
    pub connections: usize,
    /// Node types this build cannot run. The browser runs them.
    pub not_native: Vec<MissingNode>,
    /// Settings this build cannot carry out. The browser runs them.
    pub unsupported_settings: Vec<UnsupportedSetting>,
    /// Connections whose target accepts only some, or none, of what can arrive.
    pub connection_notes: Vec<ConnectionNote>,
    /// Settings the nodes do not have, such as a mistyped one.
    pub ignored_settings: Vec<IgnoredSetting>,
}

/// Checks a pipeline that was read: which nodes this build runs, and which connections narrow.
pub fn check(pipeline: &ValidPipeline, registry: &Registry) -> Validation {
    let analysis = analyse(pipeline);
    let connection_notes = pipeline
        .file
        .pipeline
        .connections
        .iter()
        .zip(analysis.connections)
        .filter(|(_, check)| *check != ConnectionCheck::Ok)
        .map(|(connection, check)| ConnectionNote {
            id: connection.id.clone(),
            check,
        })
        .collect();
    Validation {
        valid: true,
        name: pipeline.file.name.clone(),
        nodes: pipeline.file.pipeline.nodes.len(),
        connections: pipeline.file.pipeline.connections.len(),
        not_native: missing_nodes(pipeline, registry),
        unsupported_settings: unsupported_settings(pipeline),
        connection_notes,
        ignored_settings: ignored_settings(pipeline),
    }
}

/// The node types of a pipeline this build cannot run, with their names.
pub fn missing_nodes(pipeline: &ValidPipeline, registry: &Registry) -> Vec<MissingNode> {
    registry
        .missing(pipeline)
        .into_iter()
        .map(|node_type| MissingNode {
            label: node_info(&node_type)
                .map_or_else(|| node_type.clone(), |info| info.label.to_owned()),
            node_type,
        })
        .collect()
}

/// The failure for a pipeline with node types this build cannot run.
pub fn not_native(missing: &[MissingNode]) -> Failure {
    let names: Vec<String> = missing
        .iter()
        .map(|node| format!("{} ({})", node.label, node.node_type))
        .collect();
    Failure::new(
        Exit::Pipeline,
        "not_implemented",
        format!(
            "This build cannot run {}. Run the pipeline in the browser instead.",
            names.join(", ")
        ),
    )
}

/// The failure for a pipeline with settings this build cannot carry out.
fn unsupported(found: &[UnsupportedSetting]) -> Failure {
    let problems: Vec<String> = found.iter().map(setting_line).collect();
    Failure::new(Exit::Pipeline, "not_implemented", problems.join("\n"))
}

fn setting_line(found: &UnsupportedSetting) -> String {
    format!("{} ({}): {}", found.label, found.node, found.message)
}

/// Refuses a pipeline this build cannot run as written: node types it lacks, then settings it
/// cannot carry out. Call it before any file is touched.
pub fn require_native(pipeline: &ValidPipeline, registry: &Registry) -> Result<(), Failure> {
    let missing = missing_nodes(pipeline, registry);
    if !missing.is_empty() {
        return Err(not_native(&missing));
    }
    let found = unsupported_settings(pipeline);
    if !found.is_empty() {
        return Err(unsupported(&found));
    }
    Ok(())
}

/// The lines people read.
pub fn lines(validation: &Validation) -> Vec<String> {
    let mut lines = vec![format!(
        "{} is valid: {} nodes, {} connections.",
        validation.name, validation.nodes, validation.connections
    )];
    if !validation.not_native.is_empty() {
        let names: Vec<&str> = validation
            .not_native
            .iter()
            .map(|node| node.label.as_str())
            .collect();
        lines.push(format!(
            "Not native yet, so it runs only in the browser: {}.",
            names.join(", ")
        ));
    }
    lines.extend(validation.unsupported_settings.iter().map(setting_line));
    for note in &validation.connection_notes {
        let text = match &note.check {
            ConnectionCheck::Ok => continue,
            ConnectionCheck::Narrows { message, .. } | ConnectionCheck::Refused { message } => {
                message
            }
        };
        lines.push(format!("Connection {}: {text}", note.id));
    }
    for setting in &validation.ignored_settings {
        lines.push(format!(
            "{}: {} has no such setting, so it is ignored.",
            setting.path, setting.label
        ));
    }
    lines
}

/// Checks the pipeline and prints what it found.
pub fn command(args: &ValidateArgs) -> Result<Exit, Failure> {
    let pipeline = read_pipeline(&args.pipeline)?;
    let registry = Registry::builtin();
    let validation = check(&pipeline, &registry);
    if args.native {
        require_native(&pipeline, &registry)?;
    }
    if args.json {
        print_json(&validation)?;
    } else {
        print_stdout(&lines(&validation).join("\n"))?;
    }
    Ok(Exit::Ok)
}

#[cfg(test)]
mod tests {
    use hexlode_format::PipelineFile;

    use super::*;

    fn pipeline() -> ValidPipeline {
        PipelineFile::import(
            r#"{
                "format": "hexlode-pipeline", "version": 2, "name": "Palettes",
                "pipeline": {
                    "nodes": [
                        { "id": "files", "type": "files", "settings": {}, "position": { "x": 0, "y": 0 } },
                        { "id": "jpeg", "type": "convert", "settings": { "format": "jpeg" }, "position": { "x": 0, "y": 0 } },
                        { "id": "png", "type": "optimize-png", "settings": {}, "position": { "x": 0, "y": 0 } },
                        { "id": "palette", "type": "palette", "settings": {}, "position": { "x": 0, "y": 0 } }
                    ],
                    "connections": [
                        { "id": "to-jpeg", "source": "files", "sourcePort": "out", "target": "jpeg" },
                        { "id": "to-png", "source": "jpeg", "sourcePort": "out", "target": "png" },
                        { "id": "to-palette", "source": "files", "sourcePort": "out", "target": "palette" }
                    ]
                }
            }"#,
        )
        .unwrap()
    }

    /// A build that runs only Files and Convert.
    fn registry() -> Registry {
        let mut registry = Registry::empty();
        for node_type in ["files", "convert"] {
            registry.register(node_type, |_| None);
        }
        registry
    }

    #[test]
    fn checks_list_missing_nodes_and_refused_connections() {
        let validation = check(&pipeline(), &registry());
        assert_eq!((validation.nodes, validation.connections), (4, 3));
        let missing: Vec<&str> = validation
            .not_native
            .iter()
            .map(|node| node.node_type.as_str())
            .collect();
        assert_eq!(missing, ["optimize-png", "palette"]);
        let notes: Vec<&str> = validation
            .connection_notes
            .iter()
            .map(|note| note.id.as_str())
            .collect();
        assert_eq!(notes, ["to-png"]);
        assert!(matches!(
            validation.connection_notes[0].check,
            ConnectionCheck::Refused { .. }
        ));
        let lines = lines(&validation);
        assert_eq!(lines[0], "Palettes is valid: 4 nodes, 3 connections.");
        assert_eq!(
            lines[1],
            "Not native yet, so it runs only in the browser: Optimize PNG, Palette."
        );
        assert!(lines[2].starts_with("Connection to-png: "));
    }

    #[test]
    fn settings_this_build_cannot_carry_out_are_listed_and_refused() {
        let mut file = pipeline().file;
        file.pipeline.nodes[1].settings = serde_json::from_value(serde_json::json!({
            "format": "avif",
            "avif": { "lossless": true },
        }))
        .unwrap();
        let pipeline = hexlode_format::validate(file).unwrap();
        let line = "Convert (jpeg): The native engine cannot write lossless AVIF. Turn Lossless \
                    off, or use lossless WebP, JPEG XL or PNG.";
        let registry = Registry::builtin();
        assert!(lines(&check(&pipeline, &registry)).contains(&line.to_owned()));
        let failure = require_native(&pipeline, &registry).unwrap_err();
        assert_eq!(
            (
                failure.exit,
                failure.code.as_str(),
                failure.message.as_str()
            ),
            (Exit::Pipeline, "not_implemented", line)
        );
    }

    #[test]
    fn mistyped_settings_are_listed() {
        let mut file = pipeline().file;
        let settings = &mut file.pipeline.nodes[1].settings;
        settings.insert("fromat".to_owned(), "png".into());
        let validation = check(&hexlode_format::validate(file).unwrap(), &registry());
        assert_eq!(
            lines(&validation).last().unwrap(),
            "pipeline.nodes[1].settings.fromat: Convert has no such setting, so it is ignored."
        );
    }

    #[test]
    fn the_not_native_failure_names_each_node() {
        let validation = check(&pipeline(), &registry());
        let failure = not_native(&validation.not_native);
        assert_eq!(failure.exit, Exit::Pipeline);
        assert_eq!(
            failure.message,
            "This build cannot run Optimize PNG (optimize-png), Palette (palette). Run the pipeline in the browser instead."
        );
    }
}
