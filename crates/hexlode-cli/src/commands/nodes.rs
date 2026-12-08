//! `hexlode nodes`: every node type and whether this build runs it.

use hexlode_engine::Registry;
use hexlode_format::CATALOGUE;
use hexlode_format::catalogue::{NodeCategory, NodeMode};
use serde::Serialize;

use crate::cli::NodesArgs;
use crate::exit::{Exit, Failure};
use crate::report::{print_json, print_stdout};

/// One node type.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NodeRow {
    /// The type the pipeline file names.
    #[serde(rename = "type")]
    pub node_type: &'static str,
    /// The name people read.
    pub label: &'static str,
    /// Where it sits in the node library.
    pub category: NodeCategory,
    /// Per item, or combining.
    pub mode: NodeMode,
    /// What it does.
    pub description: &'static str,
    /// Whether this build runs it. The browser runs every node type.
    pub native: bool,
}

/// Every node type of the catalogue, in catalogue order.
pub fn rows(registry: &Registry) -> Vec<NodeRow> {
    CATALOGUE
        .iter()
        .map(|info| NodeRow {
            node_type: info.node_type,
            label: info.label,
            category: info.category,
            mode: info.mode,
            description: info.description,
            native: registry.implements(info.node_type),
        })
        .collect()
}

/// The table people read.
pub fn table(rows: &[NodeRow]) -> String {
    let width = rows
        .iter()
        .map(|row| row.node_type.len())
        .max()
        .unwrap_or(0);
    let label_width = rows
        .iter()
        .map(|row| row.label.chars().count())
        .max()
        .unwrap_or(0);
    let mut lines: Vec<String> = rows
        .iter()
        .map(|row| {
            let runs = if row.native { "native" } else { "browser only" };
            let padding = label_width.saturating_sub(row.label.chars().count());
            format!(
                "{:width$}  {}{}  {runs}",
                row.node_type,
                row.label,
                " ".repeat(padding)
            )
        })
        .collect();
    let native = rows.iter().filter(|row| row.native).count();
    lines.push(String::new());
    lines.push(format!(
        "{native} of {} node types run natively.",
        rows.len()
    ));
    lines.join("\n")
}

/// Prints the node types.
pub fn command(args: &NodesArgs) -> Result<Exit, Failure> {
    let rows = rows(&Registry::builtin());
    if args.json {
        print_json(&rows)?;
    } else {
        print_stdout(&table(&rows))?;
    }
    Ok(Exit::Ok)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_catalogue_node_is_listed_with_its_support() {
        let rows = rows(&Registry::builtin());
        assert_eq!(rows.len(), CATALOGUE.len());
        let native = |node_type: &str| {
            rows.iter()
                .find(|row| row.node_type == node_type)
                .unwrap()
                .native
        };
        assert!(native("resize"));
        assert!(native("output"));
        assert!(native("palette"));
        let none = super::rows(&Registry::empty());
        assert!(none.iter().all(|row| !row.native));
    }

    #[test]
    fn the_table_lines_up_and_counts() {
        // A build that runs only Files and Resize.
        let mut registry = Registry::empty();
        for node_type in ["files", "resize"] {
            registry.register(node_type, |_| None);
        }
        let rows = rows(&registry);
        let table = table(&rows);
        let files = table
            .lines()
            .find(|line| line.starts_with("files "))
            .unwrap();
        let resize = table
            .lines()
            .find(|line| line.starts_with("resize "))
            .unwrap();
        assert_eq!(files.find("Files"), resize.find("Resize"));
        assert!(table.ends_with("2 of 33 node types run natively."));
    }
}
