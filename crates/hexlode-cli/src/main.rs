//! The `hexlode` binary.

#![forbid(unsafe_code)]

use std::process::ExitCode;

use clap::Parser;
use hexlode_cli::cli::Cli;
use hexlode_cli::{commands, report};

fn main() -> ExitCode {
    let cli = Cli::parse();
    match commands::dispatch(&cli) {
        Ok(exit) => exit.into(),
        Err(failure) => {
            report::print_failure(&failure, cli.json());
            failure.exit.into()
        }
    }
}
