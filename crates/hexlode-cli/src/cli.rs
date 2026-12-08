//! The command line.

use std::path::PathBuf;

use clap::{Args, Parser, Subcommand};

/// Runs Hexlode pipelines on local image files.
#[derive(Debug, Parser)]
#[command(name = "hexlode", version, propagate_version = true)]
pub struct Cli {
    /// What to do.
    #[command(subcommand)]
    pub command: Command,
}

impl Cli {
    /// Whether the command prints JSON on stdout, so failures are printed as JSON too.
    pub fn json(&self) -> bool {
        match &self.command {
            Command::Run(args) => args.json,
            Command::Validate(args) => args.json,
            Command::Nodes(args) => args.json,
        }
    }
}

/// The subcommands.
#[derive(Debug, Subcommand)]
pub enum Command {
    /// Runs a pipeline over images and writes what its Output nodes deliver into a folder.
    Run(RunArgs),
    /// Checks a pipeline file or link without running it.
    Validate(ValidateArgs),
    /// Lists every node type and whether this build runs it.
    Nodes(NodesArgs),
}

/// Arguments of `hexlode run`.
#[derive(Debug, Args)]
pub struct RunArgs {
    /// A .hexlode file, or a pipeline link (the full URL, or the part from `#`).
    pub pipeline: String,

    /// Image files and folders. Folders are read recursively, in name order; hidden files and
    /// symbolic links inside them are left out.
    #[arg(required = true)]
    pub inputs: Vec<PathBuf>,

    /// The folder to deliver into. It is created when missing, and nothing is written outside it.
    #[arg(short, long, value_name = "DIR")]
    pub output: PathBuf,

    /// Take only files in folders whose path inside the folder matches this pattern, such as
    /// `*.png` or `2024/**/*.jpg`. Case-insensitive; repeat to take several. Without it,
    /// folders give their JPEG, PNG, WebP, AVIF, JPEG XL, QOI and HEIC files. Files named
    /// directly are always taken.
    #[arg(long = "glob", value_name = "PATTERN")]
    pub globs: Vec<String>,

    /// Worker threads. 0 uses one per core.
    #[arg(short, long, default_value_t = 0, value_parser = clap::value_parser!(u16).range(0..=1024))]
    pub jobs: u16,

    /// The memory, in MB, the run may plan to hold at once. Fewer images run in parallel
    /// when it cannot hold one per worker.
    #[arg(long, value_name = "MB", value_parser = clap::value_parser!(u64).range(16..=1_048_576))]
    pub memory: Option<u64>,

    /// Stop the run after this many seconds.
    #[arg(long, value_name = "SECONDS", value_parser = clap::value_parser!(u64).range(1..=604_800))]
    pub timeout: Option<u64>,

    /// Replace files that already exist in the output folder. Without it they are kept and the
    /// new files are refused.
    #[arg(long)]
    pub overwrite: bool,

    /// Print the run report as JSON on stdout when the run ends.
    #[arg(long)]
    pub json: bool,

    /// Write every run event as a line of JSON on stderr, instead of progress for people.
    #[arg(long, conflicts_with = "quiet")]
    pub events: bool,

    /// Write nothing on stderr but errors.
    #[arg(short, long)]
    pub quiet: bool,
}

/// Arguments of `hexlode validate`.
#[derive(Debug, Args)]
pub struct ValidateArgs {
    /// A .hexlode file, or a pipeline link (the full URL, or the part from `#`).
    pub pipeline: String,

    /// Also fail, with exit code 3, when this build cannot run every node of the pipeline.
    #[arg(long)]
    pub native: bool,

    /// Print the result as JSON on stdout.
    #[arg(long)]
    pub json: bool,
}

/// Arguments of `hexlode nodes`.
#[derive(Debug, Args)]
pub struct NodesArgs {
    /// Print the node types as JSON on stdout.
    #[arg(long)]
    pub json: bool,
}

#[cfg(test)]
mod tests {
    use clap::CommandFactory;

    use super::*;

    #[test]
    fn the_command_line_is_consistent() {
        Cli::command().debug_assert();
    }

    #[test]
    fn run_takes_a_pipeline_inputs_and_an_output() {
        let cli = Cli::try_parse_from([
            "hexlode", "run", "p.hexlode", "a.jpg", "photos", "-o", "out", "--glob", "*.png",
            "--jobs", "4", "--json",
        ])
        .unwrap();
        let Command::Run(args) = &cli.command else {
            panic!("expected run");
        };
        assert_eq!(args.inputs, [PathBuf::from("a.jpg"), PathBuf::from("photos")]);
        assert_eq!(args.output, PathBuf::from("out"));
        assert_eq!(args.globs, ["*.png"]);
        assert_eq!(args.jobs, 4);
        assert!(cli.json());
    }

    #[test]
    fn run_needs_inputs_and_bounded_numbers() {
        assert!(Cli::try_parse_from(["hexlode", "run", "p.hexlode", "-o", "out"]).is_err());
        let too_many_jobs = ["hexlode", "run", "p.hexlode", "a.jpg", "-o", "out", "-j", "5000"];
        assert!(Cli::try_parse_from(too_many_jobs).is_err());
        let tiny_memory = ["hexlode", "run", "p.hexlode", "a.jpg", "-o", "out", "--memory", "1"];
        assert!(Cli::try_parse_from(tiny_memory).is_err());
        let both = ["hexlode", "run", "p.hexlode", "a.jpg", "-o", "out", "--events", "-q"];
        assert!(Cli::try_parse_from(both).is_err());
    }
}
