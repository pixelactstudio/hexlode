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
            Command::Inspect(args) => args.json,
            Command::Watch(args) => args.json,
            // stdout carries the protocol, so failures are printed on stderr only.
            Command::Mcp(_) => false,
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
    /// Reads an image and prints its format, size, transparency, orientation and metadata.
    Inspect(InspectArgs),
    /// Watches a folder and runs a pipeline on each new or changed image once it stops changing.
    Watch(WatchArgs),
    /// Serves the node catalogue, checks and runs to agents as a Model Context Protocol server
    /// on stdin and stdout.
    Mcp(McpArgs),
}

/// Where the custom nodes a pipeline needs come from.
#[derive(Debug, Default, Args)]
pub struct CustomNodeArgs {
    /// A custom node module (.wasm) the pipeline needs. Repeat to give several. Each is matched
    /// to the pipeline's `requires.customNodes` by the SHA-256 of its bytes.
    #[arg(long = "custom-node", value_name = "FILE")]
    pub custom_nodes: Vec<PathBuf>,

    /// A Hub to download the custom nodes no --custom-node gives, such as
    /// `https://api.hexlode.app`: https only, or http on this machine. Each module must hash to
    /// the SHA-256 the pipeline lists, and is cached by it.
    #[arg(long, value_name = "URL", env = "HEXLODE_HUB_URL")]
    pub hub: Option<String>,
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

    // Custom node modules.
    #[command(flatten)]
    pub custom: CustomNodeArgs,
}

/// Arguments of `hexlode validate`.
#[derive(Debug, Args)]
pub struct ValidateArgs {
    /// A .hexlode file, or a pipeline link (the full URL, or the part from `#`).
    pub pipeline: String,

    /// Also fail, with exit code 3, when this build cannot run every node of the pipeline, or a
    /// custom node's module was not given.
    #[arg(long)]
    pub native: bool,

    // Custom node modules, whose manifests check the custom nodes' settings.
    #[command(flatten)]
    pub custom: CustomNodeArgs,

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

/// Arguments of `hexlode inspect`.
#[derive(Debug, Args)]
pub struct InspectArgs {
    /// The image file.
    pub file: PathBuf,

    /// Print the result as JSON on stdout.
    #[arg(long)]
    pub json: bool,
}

/// Arguments of `hexlode watch`.
#[derive(Debug, Args)]
pub struct WatchArgs {
    /// A .hexlode file, or a pipeline link (the full URL, or the part from `#`).
    pub pipeline: String,

    /// The folder to watch. Each file keeps its path inside it as its item name, so outputs
    /// mirror its layout.
    pub folder: PathBuf,

    /// The folder to deliver into. It is created when missing. It may sit inside the watched
    /// folder only when `--exclude` names it or a folder around it.
    #[arg(short, long, value_name = "DIR")]
    pub output: PathBuf,

    /// Watch the folders inside the folder too.
    #[arg(short, long)]
    pub recursive: bool,

    /// A folder inside the watched folder whose files are never run. Repeat to exclude several.
    #[arg(long, value_name = "DIR")]
    pub exclude: Vec<PathBuf>,

    /// Take only files whose path inside the folder matches this pattern, such as `*.png`.
    /// Case-insensitive; repeat to take several. Without it, the folder gives its JPEG, PNG,
    /// WebP, AVIF, JPEG XL, QOI and HEIC files.
    #[arg(long = "glob", value_name = "PATTERN")]
    pub globs: Vec<String>,

    /// Also run the files already in the folder when watching starts, except those the state
    /// file lists as done.
    #[arg(long)]
    pub existing: bool,

    /// A JSON file that remembers which files were run, by path, size and modified time, so a
    /// later session skips them. It is created when missing.
    #[arg(long, value_name = "FILE")]
    pub state: Option<PathBuf>,

    /// How long, in milliseconds, a file's size and modified time must stay the same before it
    /// is run.
    #[arg(long, value_name = "MS", default_value_t = 1000, value_parser = clap::value_parser!(u64).range(100..=600_000))]
    pub settle: u64,

    /// The most files one run takes. Files that arrive together are run together.
    #[arg(long, value_name = "FILES", default_value_t = 32, value_parser = clap::value_parser!(u16).range(1..=1000))]
    pub batch: u16,

    /// Worker threads. 0 uses one per core.
    #[arg(short, long, default_value_t = 0, value_parser = clap::value_parser!(u16).range(0..=1024))]
    pub jobs: u16,

    /// The memory, in MB, each run may plan to hold at once.
    #[arg(long, value_name = "MB", value_parser = clap::value_parser!(u64).range(16..=1_048_576))]
    pub memory: Option<u64>,

    /// Stop each run after this many seconds.
    #[arg(long, value_name = "SECONDS", value_parser = clap::value_parser!(u64).range(1..=604_800))]
    pub timeout: Option<u64>,

    /// Replace files that already exist in the output folder, such as the outputs of a file
    /// that changed. Without it they are kept and the new files are refused.
    #[arg(long)]
    pub overwrite: bool,

    /// Print one JSON object per line on stdout: when watching starts, for each file, for files
    /// the output folder refused, and when watching stops.
    #[arg(long)]
    pub json: bool,

    /// Write nothing on stderr but errors.
    #[arg(short, long)]
    pub quiet: bool,

    // Custom node modules.
    #[command(flatten)]
    pub custom: CustomNodeArgs,
}

/// Arguments of `hexlode mcp`.
#[derive(Debug, Args)]
pub struct McpArgs {
    /// A folder whose files the tools may read and write. Repeat to allow several. Running a
    /// pipeline and inspecting an image need at least one; paths outside every allowed folder,
    /// and links that lead out of them, are refused.
    #[arg(long = "allow", value_name = "DIR")]
    pub allow: Vec<PathBuf>,

    /// The longest one tool call may take, in seconds.
    #[arg(long, value_name = "SECONDS", default_value_t = 600, value_parser = clap::value_parser!(u64).range(1..=86_400))]
    pub timeout: u64,

    /// A Hub the tools may download custom nodes from, such as `https://api.hexlode.app`:
    /// https only, or http on this machine. Without it the server downloads nothing, and custom
    /// nodes come only from the `customNodes` files a call names.
    #[arg(long, value_name = "URL")]
    pub hub: Option<String>,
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
            "hexlode",
            "run",
            "p.hexlode",
            "a.jpg",
            "photos",
            "-o",
            "out",
            "--glob",
            "*.png",
            "--jobs",
            "4",
            "--json",
        ])
        .unwrap();
        let Command::Run(args) = &cli.command else {
            panic!("expected run");
        };
        assert_eq!(
            args.inputs,
            [PathBuf::from("a.jpg"), PathBuf::from("photos")]
        );
        assert_eq!(args.output, PathBuf::from("out"));
        assert_eq!(args.globs, ["*.png"]);
        assert_eq!(args.jobs, 4);
        assert!(cli.json());
    }

    #[test]
    fn run_needs_inputs_and_bounded_numbers() {
        assert!(Cli::try_parse_from(["hexlode", "run", "p.hexlode", "-o", "out"]).is_err());
        let too_many_jobs = [
            "hexlode",
            "run",
            "p.hexlode",
            "a.jpg",
            "-o",
            "out",
            "-j",
            "5000",
        ];
        assert!(Cli::try_parse_from(too_many_jobs).is_err());
        let tiny_memory = [
            "hexlode",
            "run",
            "p.hexlode",
            "a.jpg",
            "-o",
            "out",
            "--memory",
            "1",
        ];
        assert!(Cli::try_parse_from(tiny_memory).is_err());
        let both = [
            "hexlode",
            "run",
            "p.hexlode",
            "a.jpg",
            "-o",
            "out",
            "--events",
            "-q",
        ];
        assert!(Cli::try_parse_from(both).is_err());
    }

    #[test]
    fn watch_takes_a_pipeline_a_folder_and_an_output() {
        let cli = Cli::try_parse_from([
            "hexlode",
            "watch",
            "p.hexlode",
            "inbox",
            "-o",
            "inbox/done",
            "--exclude",
            "inbox/done",
            "-r",
            "--state",
            "state.json",
            "--settle",
            "250",
            "--json",
        ])
        .unwrap();
        let Command::Watch(args) = &cli.command else {
            panic!("expected watch");
        };
        assert_eq!(args.folder, PathBuf::from("inbox"));
        assert_eq!(args.exclude, [PathBuf::from("inbox/done")]);
        assert!(args.recursive);
        assert_eq!(args.state, Some(PathBuf::from("state.json")));
        assert_eq!((args.settle, args.batch), (250, 32));
        assert!(cli.json());
        let too_quick = [
            "hexlode",
            "watch",
            "p.hexlode",
            "in",
            "-o",
            "out",
            "--settle",
            "10",
        ];
        assert!(Cli::try_parse_from(too_quick).is_err());
        assert!(Cli::try_parse_from(["hexlode", "watch", "p.hexlode", "in"]).is_err());
    }

    #[test]
    fn custom_node_modules_and_a_hub_can_be_given() {
        let cli = Cli::try_parse_from([
            "hexlode",
            "run",
            "p.hexlode",
            "a.jpg",
            "-o",
            "out",
            "--custom-node",
            "glow.wasm",
            "--custom-node",
            "blur.wasm",
            "--hub",
            "https://api.hexlode.app",
        ])
        .unwrap();
        let Command::Run(args) = &cli.command else {
            panic!("expected run");
        };
        assert_eq!(
            args.custom.custom_nodes,
            [PathBuf::from("glow.wasm"), PathBuf::from("blur.wasm")]
        );
        assert_eq!(args.custom.hub.as_deref(), Some("https://api.hexlode.app"));
        let cli = Cli::try_parse_from([
            "hexlode",
            "validate",
            "p.hexlode",
            "--custom-node",
            "a.wasm",
        ])
        .unwrap();
        let Command::Validate(args) = &cli.command else {
            panic!("expected validate");
        };
        assert_eq!(args.custom.custom_nodes, [PathBuf::from("a.wasm")]);
        let cli =
            Cli::try_parse_from(["hexlode", "mcp", "--hub", "http://localhost:3001"]).unwrap();
        let Command::Mcp(args) = &cli.command else {
            panic!("expected mcp");
        };
        assert_eq!(args.hub.as_deref(), Some("http://localhost:3001"));
    }

    #[test]
    fn mcp_takes_allowed_folders_and_never_prints_json_failures() {
        let cli = Cli::try_parse_from(["hexlode", "mcp", "--allow", "a", "--allow", "b"]).unwrap();
        let Command::Mcp(args) = &cli.command else {
            panic!("expected mcp");
        };
        assert_eq!(args.allow, [PathBuf::from("a"), PathBuf::from("b")]);
        assert_eq!(args.timeout, 600);
        assert!(!cli.json());
        assert!(Cli::try_parse_from(["hexlode", "mcp"]).is_ok());
    }
}
