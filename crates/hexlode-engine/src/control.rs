//! Stopping a run: a cancel flag the caller sets, and a deadline.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

/// Why a run stopped early.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Stop {
    Cancelled,
    TimedOut,
}

/// The cancel flag and deadline of one run, checked between items and between nodes.
#[derive(Debug)]
pub(crate) struct RunControl {
    cancel: Arc<AtomicBool>,
    deadline: Option<Instant>,
    timed_out: AtomicBool,
}

impl RunControl {
    pub(crate) fn new(cancel: Arc<AtomicBool>, deadline: Option<Instant>) -> Self {
        Self {
            cancel,
            deadline,
            timed_out: AtomicBool::new(false),
        }
    }

    /// Why the run should stop, if it should.
    pub(crate) fn stop(&self) -> Option<Stop> {
        if self.timed_out.load(Ordering::Relaxed) {
            return Some(Stop::TimedOut);
        }
        if self.cancel.load(Ordering::Relaxed) {
            return Some(Stop::Cancelled);
        }
        if self
            .deadline
            .is_some_and(|deadline| Instant::now() >= deadline)
        {
            self.timed_out.store(true, Ordering::Relaxed);
            return Some(Stop::TimedOut);
        }
        None
    }

    pub(crate) fn stopped(&self) -> bool {
        self.stop().is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn cancelling_and_deadlines_stop_runs() {
        let cancel = Arc::new(AtomicBool::new(false));
        let control = RunControl::new(cancel.clone(), None);
        assert_eq!(control.stop(), None);
        cancel.store(true, Ordering::Relaxed);
        assert_eq!(control.stop(), Some(Stop::Cancelled));
        let late = RunControl::new(Arc::new(AtomicBool::new(false)), Some(Instant::now()));
        assert_eq!(late.stop(), Some(Stop::TimedOut));
        assert!(late.stopped());
        let later = RunControl::new(
            Arc::new(AtomicBool::new(false)),
            Some(Instant::now() + Duration::from_secs(3600)),
        );
        assert_eq!(later.stop(), None);
    }
}
