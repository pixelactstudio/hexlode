//! Turns run events into progress on stderr.

use std::collections::HashMap;
use std::io::{self, IsTerminal, Write};
use std::sync::Mutex;

use hexlode_engine::{ItemStatus, RunEvent};
use hexlode_format::ValidPipeline;

use crate::report::human_bytes;

/// What progress looks like.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProgressMode {
    /// Lines for people: failures, warnings and deliveries, and a count on terminals.
    People,
    /// Every event as a line of JSON.
    Events,
    /// Nothing.
    Quiet,
}

struct State {
    finished: usize,
    /// A count line without its newline is on screen.
    open: bool,
}

/// Writes progress for one run. Events arrive from worker threads.
pub struct Progress<W: Write + Send> {
    mode: ProgressMode,
    names: Vec<String>,
    labels: HashMap<String, String>,
    count: bool,
    state: Mutex<(State, W)>,
}

impl Progress<io::Stderr> {
    /// Progress on stderr. The count line is shown only on terminals.
    pub fn stderr(mode: ProgressMode, pipeline: &ValidPipeline, names: Vec<String>) -> Self {
        let count = io::stderr().is_terminal();
        Self::new(mode, pipeline, names, count, io::stderr())
    }
}

impl<W: Write + Send> Progress<W> {
    /// Progress written to `out`. `names` are the source items' names, by index.
    pub fn new(
        mode: ProgressMode,
        pipeline: &ValidPipeline,
        names: Vec<String>,
        count: bool,
        out: W,
    ) -> Self {
        let labels = pipeline
            .file
            .pipeline
            .nodes
            .iter()
            .zip(&pipeline.settings)
            .map(|(node, settings)| (node.id.clone(), settings.info().label.to_owned()))
            .collect();
        Self {
            mode,
            names,
            labels,
            count,
            state: Mutex::new((
                State {
                    finished: 0,
                    open: false,
                },
                out,
            )),
        }
    }

    /// Takes one event.
    pub fn observe(&self, event: &RunEvent) {
        match self.mode {
            ProgressMode::Quiet => {}
            ProgressMode::Events => {
                if let Ok(line) = serde_json::to_string(event) {
                    self.write(&line);
                }
            }
            ProgressMode::People => self.observe_for_people(event),
        }
    }

    /// Ends the count line, so later output starts on its own line.
    pub fn finish(&self) {
        let Ok(mut guard) = self.state.lock() else {
            return;
        };
        let (state, out) = &mut *guard;
        if state.open {
            state.open = false;
            // Progress is best effort: a closed stderr must not stop the run.
            let _ = writeln!(out);
        }
    }

    /// The writer, once the run is over.
    pub fn into_inner(self) -> Option<W> {
        self.state.into_inner().ok().map(|(_, out)| out)
    }

    fn label(&self, node_id: &str) -> String {
        self.labels.get(node_id).map_or_else(
            || node_id.to_owned(),
            |label| format!("{label} ({node_id})"),
        )
    }

    fn item(&self, source: Option<usize>) -> &str {
        source
            .and_then(|index| self.names.get(index))
            .map_or("the combined items", String::as_str)
    }

    fn observe_for_people(&self, event: &RunEvent) {
        match event {
            RunEvent::NodeItem {
                node_id,
                source,
                status: ItemStatus::Failed,
                error,
                ..
            } => {
                let reason = error.as_deref().unwrap_or("it could not be processed");
                let line = format!(
                    "failed: {} at {}: {reason}",
                    self.item(*source),
                    self.label(node_id)
                );
                self.write(&line);
            }
            RunEvent::NodeWarning {
                node_id,
                source,
                warning,
            } => {
                let line = format!(
                    "warning: {} at {}: {}",
                    self.item(*source),
                    self.label(node_id),
                    warning.message
                );
                self.write(&line);
            }
            RunEvent::ItemFinished { .. } => self.count_item(),
            RunEvent::DeliveryReady { node_id, delivery } => {
                let place = delivery
                    .folder
                    .as_ref()
                    .map(|folder| format!(" to {}", folder.display()))
                    .unwrap_or_default();
                let files = if delivery.files.len() == 1 {
                    "1 file".to_owned()
                } else {
                    format!("{} files", delivery.files.len())
                };
                let mut lines = vec![format!(
                    "{} delivered {files} ({}){place}",
                    self.label(node_id),
                    human_bytes(delivery.bytes)
                )];
                lines.extend(
                    delivery
                        .refused
                        .iter()
                        .map(|file| format!("refused: {}: {}", file.name, file.reason)),
                );
                self.write(&lines.join("\n"));
            }
            _ => {}
        }
    }

    fn count_item(&self) {
        let Ok(mut guard) = self.state.lock() else {
            return;
        };
        let (state, out) = &mut *guard;
        state.finished += 1;
        if self.count {
            state.open = true;
            let _ = write!(out, "\r{} of {} items", state.finished, self.names.len());
            let _ = out.flush();
        }
    }

    fn write(&self, text: &str) {
        let Ok(mut guard) = self.state.lock() else {
            return;
        };
        let (state, out) = &mut *guard;
        if state.open {
            state.open = false;
            let _ = write!(out, "\r\x1b[K");
        }
        let _ = writeln!(out, "{text}");
    }
}

#[cfg(test)]
mod tests {
    use hexlode_engine::events::NodeWarning;
    use hexlode_engine::{Delivery, RunStatus};
    use hexlode_format::PipelineFile;

    use super::*;

    fn pipeline() -> ValidPipeline {
        PipelineFile::import(
            r#"{
                "format": "hexlode-pipeline", "version": 2, "name": "P",
                "pipeline": {
                    "nodes": [
                        { "id": "files", "type": "files", "settings": {}, "position": { "x": 0, "y": 0 } },
                        { "id": "small", "type": "resize", "settings": {}, "position": { "x": 0, "y": 0 } }
                    ],
                    "connections": [{ "id": "c", "source": "files", "sourcePort": "out", "target": "small" }]
                }
            }"#,
        )
        .unwrap()
    }

    fn failed(source: Option<usize>) -> RunEvent {
        RunEvent::NodeItem {
            node_id: "small".to_owned(),
            source,
            status: ItemStatus::Failed,
            bytes_in: None,
            bytes_out: None,
            ms: 1.0,
            error: Some("This image is damaged.".to_owned()),
            code: Some("damaged".to_owned()),
        }
    }

    fn text(progress: Progress<Vec<u8>>) -> String {
        String::from_utf8(progress.into_inner().unwrap()).unwrap()
    }

    #[test]
    fn people_read_failures_warnings_and_deliveries() {
        let names = vec!["a.jpg".to_owned(), "b.png".to_owned()];
        let progress = Progress::new(ProgressMode::People, &pipeline(), names, false, Vec::new());
        progress.observe(&failed(Some(1)));
        progress.observe(&RunEvent::NodeWarning {
            node_id: "small".to_owned(),
            source: Some(0),
            warning: NodeWarning {
                code: "metadata_dropped".to_owned(),
                message: "EXIF was dropped.".to_owned(),
            },
        });
        progress.observe(&RunEvent::ItemFinished { index: 0 });
        progress.observe(&RunEvent::DeliveryReady {
            node_id: "output".to_owned(),
            delivery: Delivery {
                node_id: "output".to_owned(),
                files: Vec::new(),
                bytes: 2048,
                folder: None,
                refused: Vec::new(),
            },
        });
        assert_eq!(
            text(progress),
            "failed: b.png at Resize (small): This image is damaged.\n\
             warning: a.jpg at Resize (small): EXIF was dropped.\n\
             output delivered 0 files (2.0 KB)\n"
        );
    }

    #[test]
    fn terminals_get_a_count_that_later_lines_replace() {
        let names = vec!["a.jpg".to_owned()];
        let progress = Progress::new(ProgressMode::People, &pipeline(), names, true, Vec::new());
        progress.observe(&RunEvent::ItemFinished { index: 0 });
        progress.observe(&failed(None));
        progress.observe(&RunEvent::ItemFinished { index: 1 });
        progress.finish();
        assert_eq!(
            text(progress),
            "\r1 of 1 items\r\x1b[Kfailed: the combined items at Resize (small): This image is damaged.\n\
             \r2 of 1 items\n"
        );
    }

    #[test]
    fn events_are_json_lines_and_quiet_is_silent() {
        let progress = Progress::new(
            ProgressMode::Events,
            &pipeline(),
            Vec::new(),
            true,
            Vec::new(),
        );
        progress.observe(&RunEvent::RunFinished {
            run_id: "r".to_owned(),
            status: RunStatus::Complete,
            ms: 2.0,
        });
        let line = text(progress);
        let value: serde_json::Value = serde_json::from_str(line.trim_end()).unwrap();
        assert_eq!(value["type"], "run-finished");
        assert_eq!(value["status"], "complete");

        let progress = Progress::new(
            ProgressMode::Quiet,
            &pipeline(),
            Vec::new(),
            true,
            Vec::new(),
        );
        progress.observe(&failed(Some(0)));
        assert!(text(progress).is_empty());
    }
}
