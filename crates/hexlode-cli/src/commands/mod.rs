//! The subcommands. Each module has a `command` function the binary calls, and functions other
//! front ends can call without the command line.

pub mod nodes;
pub mod run;
pub mod validate;

use crate::cli::{Cli, Command};
use crate::exit::{Exit, Failure};

/// Runs the subcommand the command line names.
pub fn dispatch(cli: &Cli) -> Result<Exit, Failure> {
    match &cli.command {
        Command::Run(args) => run::command(args),
        Command::Validate(args) => validate::command(args),
        Command::Nodes(args) => nodes::command(args),
    }
}
