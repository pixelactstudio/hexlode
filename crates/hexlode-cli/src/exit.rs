//! Exit codes, one per class of failure, so scripts can tell them apart.

use std::process::ExitCode;

use serde::Serialize;

/// How a command ended. When several classes apply, the highest in this list wins.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Exit {
    /// Everything ran and was delivered. Code 0.
    Ok,
    /// Some items failed at a node; the others were delivered. Code 1.
    ItemsFailed,
    /// The command line is wrong. Code 2, as clap uses for its own errors.
    Usage,
    /// The pipeline was refused, uses node types this build cannot run, or needs a custom node
    /// module that was not given or was refused. Code 3.
    Pipeline,
    /// An input could not be read, or was refused because it is not an image Hexlode takes.
    /// Code 4.
    Input,
    /// The output folder could not be written, or a delivered file was refused there. Code 5.
    Output,
    /// The run was cancelled or ran out of time. Code 6.
    Stopped,
    /// A fault in Hexlode itself. Code 70.
    Internal,
}

impl Exit {
    /// The process exit code.
    pub const fn code(self) -> u8 {
        match self {
            Self::Ok => 0,
            Self::ItemsFailed => 1,
            Self::Usage => 2,
            Self::Pipeline => 3,
            Self::Input => 4,
            Self::Output => 5,
            Self::Stopped => 6,
            Self::Internal => 70,
        }
    }
}

impl From<Exit> for ExitCode {
    fn from(exit: Exit) -> Self {
        Self::from(exit.code())
    }
}

/// A failure that ends a command before it finishes its work.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error, Serialize)]
#[error("{message}")]
pub struct Failure {
    /// The class of failure, which sets the exit code.
    pub exit: Exit,
    /// A stable code, such as `unknown_nodes` or `input_missing`.
    pub code: String,
    /// What went wrong, for people.
    pub message: String,
}

impl Failure {
    /// A failure of this class.
    pub fn new(exit: Exit, code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            exit,
            code: code.into(),
            message: message.into(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_are_stable_and_distinct() {
        let all = [
            Exit::Ok,
            Exit::ItemsFailed,
            Exit::Usage,
            Exit::Pipeline,
            Exit::Input,
            Exit::Output,
            Exit::Stopped,
            Exit::Internal,
        ];
        let codes: Vec<u8> = all.iter().map(|exit| exit.code()).collect();
        assert_eq!(codes, [0, 1, 2, 3, 4, 5, 6, 70]);
    }

    #[test]
    fn the_more_serious_class_wins() {
        assert_eq!(Exit::ItemsFailed.max(Exit::Output), Exit::Output);
        assert_eq!(Exit::Stopped.max(Exit::Input), Exit::Stopped);
    }
}
