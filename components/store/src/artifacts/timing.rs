use sqlite_observe::{ArtifactCaller, ArtifactPhase, ArtifactTimings};
use std::sync::{Mutex, MutexGuard};
use std::time::Instant;

pub(super) struct TimedLock<'a> {
    guard: Option<MutexGuard<'static, ()>>,
    timing: Option<(&'a ArtifactTimings, Instant)>,
    caller: ArtifactCaller,
}

pub(super) fn lock<'a>(
    mutex: &'static Mutex<()>,
    timing: Option<&'a ArtifactTimings>,
    phase: ArtifactPhase,
    caller: ArtifactCaller,
) -> TimedLock<'a> {
    let start = timing.map(|_| Instant::now());
    let guard = mutex
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let timing = timing.zip(start).map(|(timing, start)| {
        let acquired = Instant::now();
        timing.record(phase, caller, acquired.duration_since(start));
        (timing, acquired)
    });
    TimedLock {
        guard: Some(guard),
        timing,
        caller,
    }
}

impl Drop for TimedLock<'_> {
    fn drop(&mut self) {
        let elapsed = self
            .timing
            .map(|(timing, acquired)| (timing, acquired.elapsed()));
        drop(self.guard.take());
        if let Some((timing, elapsed)) = elapsed {
            timing.record(ArtifactPhase::LockHeld, self.caller, elapsed);
        }
    }
}

pub(super) fn sync(
    file: &std::fs::File,
    timing: Option<&ArtifactTimings>,
    phase: ArtifactPhase,
    caller: ArtifactCaller,
) -> std::io::Result<()> {
    let Some(timing) = timing else {
        return file.sync_all();
    };
    let start = Instant::now();
    let result = file.sync_all();
    timing.record(phase, caller, start.elapsed());
    result
}
