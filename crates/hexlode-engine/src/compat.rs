//! What can travel along each connection, and whether the target accepts it
//! (`compatibility.ts`), and which settings a native build cannot carry out.

use std::collections::HashMap;

use hexlode_format::catalogue::output::ConvertFormat;
use hexlode_format::items::Conjunction;
use hexlode_format::{ItemKind, ItemTypeSet, NodeSettings, ValidPipeline};
use serde::Serialize;

use crate::text;

/// Why lossless AVIF fails natively, and what to do about it.
pub(crate) const LOSSLESS_AVIF: &str = "The native engine cannot write lossless AVIF. Turn \
    Lossless off, or use lossless WebP, JPEG XL or PNG.";

/// A node the native engine has, with settings it cannot carry out. The browser runs them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct UnsupportedSetting {
    /// The node's id.
    pub node: String,
    /// The node's name, such as `Convert`.
    pub label: String,
    /// What cannot be done, and what to do instead.
    pub message: String,
}

fn refusal(settings: &NodeSettings) -> Option<String> {
    match settings {
        // With Original, only AVIF images meet the setting, so they fail one by one instead.
        NodeSettings::Convert(convert)
            if convert.format == ConvertFormat::Avif && convert.avif.lossless =>
        {
            Some(LOSSLESS_AVIF.to_owned())
        }
        // At no opacity the node draws nothing.
        NodeSettings::TextWatermark(mark) if mark.opacity != 0.0 => {
            text::refusal(mark.text.trim(), mark.font)
        }
        _ => None,
    }
}

/// The nodes whose settings ask for something a native build cannot do, in node order. The
/// settings alone decide it, so a pipeline can be refused before any file is touched.
pub fn unsupported_settings(pipeline: &ValidPipeline) -> Vec<UnsupportedSetting> {
    pipeline
        .pipeline()
        .nodes
        .iter()
        .zip(&pipeline.settings)
        .filter_map(|(node, settings)| {
            Some(UnsupportedSetting {
                node: node.id.clone(),
                label: settings.info().label.to_owned(),
                message: refusal(settings)?,
            })
        })
        .collect()
}

/// The check of one connection.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum ConnectionCheck {
    /// Everything that can arrive is accepted.
    Ok,
    /// Only some item types are accepted; the others skip this branch.
    Narrows {
        /// A short label, such as `PNG only`.
        label: String,
        /// The explanation.
        message: String,
    },
    /// Nothing that can arrive is accepted.
    Refused {
        /// The explanation.
        message: String,
    },
}

/// What can enter and leave each node of a pipeline.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PipelineAnalysis {
    /// What can enter each node, before its accepts narrow it, by node index.
    pub inputs: Vec<ItemTypeSet>,
    /// What can leave each port, keyed by node index and port id.
    pub outputs: HashMap<(usize, String), ItemTypeSet>,
    /// The check of each connection, by connection index.
    pub connections: Vec<ConnectionCheck>,
}

fn accepts_of(settings: &NodeSettings) -> ItemTypeSet {
    if settings.info().has_input {
        settings.accepts()
    } else {
        ItemTypeSet::EMPTY
    }
}

/// Judges a connection from what leaves the source port and what the target accepts (`judge`).
pub fn judge(produced: ItemTypeSet, target: &NodeSettings) -> ConnectionCheck {
    let accepts = accepts_of(target);
    let label = target.info().label;
    let entering = produced.intersect(accepts);
    if entering.is_empty() {
        let needs = format!("{label} needs {}.", accepts.describe(Conjunction::Or));
        let produces_images = !produced.intersect(ItemTypeSet::ALL_IMAGES).is_empty();
        let suggestion = match accepts.first_of_kind(ItemKind::Image) {
            Some(format) if produces_images => {
                format!(" Add Convert to {} before it.", format.label())
            }
            _ => String::new(),
        };
        return ConnectionCheck::Refused {
            message: format!("{needs}{suggestion}"),
        };
    }
    if produced.is_subset(accepts) {
        return ConnectionCheck::Ok;
    }
    ConnectionCheck::Narrows {
        label: entering.narrowing_label(),
        message: format!(
            "Only {} enter {label}. Other items skip this branch.",
            entering.describe(Conjunction::And)
        ),
    }
}

/// Analyses a pipeline in topological order (`analysePipeline`).
pub fn analyse(pipeline: &ValidPipeline) -> PipelineAnalysis {
    let graph = pipeline.pipeline();
    let index_of: HashMap<&str, usize> = graph
        .nodes
        .iter()
        .enumerate()
        .map(|(index, node)| (node.id.as_str(), index))
        .collect();
    let mut inputs = vec![ItemTypeSet::EMPTY; graph.nodes.len()];
    let mut outputs: HashMap<(usize, String), ItemTypeSet> = HashMap::new();
    let mut connections = vec![ConnectionCheck::Ok; graph.connections.len()];
    for &node in &pipeline.order {
        let settings = &pipeline.settings[node];
        let id = graph.nodes[node].id.as_str();
        let mut input = ItemTypeSet::EMPTY;
        for (index, connection) in graph.connections.iter().enumerate() {
            if connection.target != id {
                continue;
            }
            let produced = index_of
                .get(connection.source.as_str())
                .and_then(|&source| outputs.get(&(source, connection.source_port.clone())))
                .copied()
                .unwrap_or(ItemTypeSet::EMPTY);
            input = input.union(produced);
            connections[index] = judge(produced, settings);
        }
        inputs[node] = input;
        let entering = input.intersect(accepts_of(settings));
        for port in settings.ports() {
            let produced = settings.produces(entering, &port.id);
            outputs.insert((node, port.id), produced);
        }
    }
    PipelineAnalysis {
        inputs,
        outputs,
        connections,
    }
}

/// Item types the Files node takes: everything at least one of its branches accepts
/// (`filesAccepts`). Other files can only skip every branch.
pub fn files_accepts(pipeline: &ValidPipeline) -> ItemTypeSet {
    let graph = pipeline.pipeline();
    let Some(files) = pipeline
        .settings
        .iter()
        .position(|settings| !settings.info().has_input)
    else {
        return ItemTypeSet::EMPTY;
    };
    let files_id = graph.nodes[files].id.as_str();
    let mut accepted = ItemTypeSet::EMPTY;
    for connection in &graph.connections {
        if connection.source != files_id {
            continue;
        }
        let Some(target) = graph
            .nodes
            .iter()
            .position(|node| node.id == connection.target)
        else {
            continue;
        };
        let produced =
            pipeline.settings[files].produces(ItemTypeSet::EMPTY, &connection.source_port);
        accepted = accepted.union(produced.intersect(accepts_of(&pipeline.settings[target])));
    }
    accepted
}

#[cfg(test)]
mod tests {
    use super::*;
    use hexlode_format::{ItemFormat, PipelineFile};
    use serde_json::json;

    fn pipeline(nodes: serde_json::Value, connections: serde_json::Value) -> ValidPipeline {
        let mut file = json!({ "format": "hexlode-pipeline", "version": 2, "name": "Test" });
        file["pipeline"] = json!({});
        file["pipeline"]["nodes"] = nodes;
        file["pipeline"]["connections"] = connections;
        PipelineFile::import(&file.to_string()).unwrap()
    }

    fn node(id: &str, node_type: &str, settings: serde_json::Value) -> serde_json::Value {
        let mut node = json!({ "id": id, "type": node_type, "position": { "x": 0, "y": 0 } });
        node["settings"] = settings;
        node
    }

    fn link(id: &str, source: &str, port: &str, target: &str) -> serde_json::Value {
        json!({ "id": id, "source": source, "sourcePort": port, "target": target })
    }

    #[test]
    fn narrowing_connections_explain_themselves() {
        let valid = pipeline(
            json!([
                node("f", "files", json!({})),
                node("o", "optimize-png", json!({}))
            ]),
            json!([link("c", "f", "out", "o")]),
        );
        let analysis = analyse(&valid);
        assert_eq!(
            analysis.connections[0],
            ConnectionCheck::Narrows {
                label: "PNG only".to_owned(),
                message: "Only PNG images enter Optimize PNG. Other items skip this branch."
                    .to_owned(),
            }
        );
        assert_eq!(files_accepts(&valid), ItemTypeSet::single(ItemFormat::Png));
    }

    #[test]
    fn refused_connections_suggest_a_convert() {
        let valid = pipeline(
            json!([
                node("f", "files", json!({})),
                node("c", "convert", json!({ "format": "jpeg" })),
                node("o", "optimize-png", json!({})),
            ]),
            json!([link("1", "f", "out", "c"), link("2", "c", "out", "o")]),
        );
        let analysis = analyse(&valid);
        assert_eq!(analysis.connections[0], ConnectionCheck::Ok);
        assert_eq!(
            analysis.connections[1],
            ConnectionCheck::Refused {
                message: "Optimize PNG needs PNG images. Add Convert to PNG before it.".to_owned(),
            }
        );
        assert_eq!(analysis.inputs[2], ItemTypeSet::single(ItemFormat::Jpeg));
    }

    #[test]
    fn lossless_avif_is_known_from_the_settings() {
        let avif = json!({ "lossless": true });
        let valid = pipeline(
            json!([
                node("f", "files", json!({})),
                node("a", "convert", json!({ "format": "avif", "avif": avif })),
                node("lossy", "convert", json!({ "format": "avif" })),
                // Switched to WebP, so the AVIF setting is left over and unused.
                node("w", "convert", json!({ "format": "webp", "avif": avif })),
                node(
                    "kept",
                    "convert",
                    json!({ "format": "original", "avif": avif })
                ),
            ]),
            json!([]),
        );
        let found = unsupported_settings(&valid);
        assert_eq!(
            found,
            [UnsupportedSetting {
                node: "a".to_owned(),
                label: "Convert".to_owned(),
                message: "The native engine cannot write lossless AVIF. Turn Lossless off, or \
                          use lossless WebP, JPEG XL or PNG."
                    .to_owned(),
            }]
        );
    }

    #[test]
    fn text_the_bundled_fonts_cannot_draw_is_known_from_the_settings() {
        let valid = pipeline(
            json!([
                node("f", "files", json!({})),
                node("a", "text-watermark", json!({ "text": "Studio 漢" })),
                node("greek", "text-watermark", json!({ "text": "Αθήνα" })),
                node(
                    "off",
                    "text-watermark",
                    json!({ "text": "漢", "opacity": 0 })
                ),
            ]),
            json!([]),
        );
        let found = unsupported_settings(&valid);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].node, "a");
        assert_eq!(found[0].label, "Text watermark");
        assert!(found[0].message.contains("“漢”"), "{}", found[0].message);
    }

    #[test]
    fn filter_ports_carry_what_their_rules_match() {
        let valid = pipeline(
            json!([
                node("f", "files", json!({})),
                node(
                    "filter",
                    "filter",
                    json!({ "rules": [{ "id": "png", "field": "format", "formats": ["png"] }] })
                ),
                node("o", "output", json!({})),
            ]),
            json!([
                link("1", "f", "out", "filter"),
                link("2", "filter", "else", "o")
            ]),
        );
        let analysis = analyse(&valid);
        let png = analysis.outputs[&(1, "png".to_owned())];
        let other = analysis.outputs[&(1, "else".to_owned())];
        assert_eq!(png, ItemTypeSet::single(ItemFormat::Png));
        assert!(!other.contains(ItemFormat::Png));
        assert!(other.contains(ItemFormat::Jpeg));
    }
}
