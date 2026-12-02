//! Tier-aware and owner-turn-scoped review round budgets.
//!
//! Routine reviews (both plan/design and implementation) are single-round: fix
//! valid findings, verify with tests/gates, and finish instead of running
//! fix-confirmation loops. Only truly critical work (`risk:'high'` with a
//! concrete reason) may iterate up to 3 completed rounds while critical/high
//! findings remain. Counting by `owner_turn` means a new human message asking
//! for another review starts a fresh turn budget automatically.

use crate::managed_calls::{Purpose, service::ReviewRoundCounts};

/// Routine reviews take at most 1 completed round per task/child in one turn.
pub const MAX_ROUTINE_REVIEW_ROUNDS: u64 = 1;
/// High-risk (critical) reviews take at most 3 completed rounds per task/child.
pub const MAX_HIGH_REVIEW_ROUNDS: u64 = 3;
/// Safety ceiling on routine reviews of one purpose within one owner turn
/// (prevents unbound and task-renaming loops while allowing two distinct targets).
pub const MAX_ROUTINE_REVIEWS_PER_TURN: u64 = 2;
/// Safety ceiling on all reviews of one purpose within one owner turn.
pub const MAX_TOTAL_REVIEWS_PER_TURN: u64 = 6;

fn purpose_kind(purpose: Purpose) -> &'static str {
    match purpose {
        Purpose::DesignReview => "plan/design",
        _ => "code",
    }
}

/// Enforce tier-aware and owner-turn review round budgets before model selection.
/// Returns a fixed-style actionable refusal hint when a budget is reached.
pub fn check_rounds(
    purpose: Purpose,
    high_risk: bool,
    has_task: bool,
    is_continue: bool,
    counts: ReviewRoundCounts,
) -> Result<(), String> {
    let kind = purpose_kind(purpose);
    if (has_task || is_continue) && counts.last_structured_clean {
        return Err(format!(
            "the latest completed {kind} review for this task/child in this turn reported no critical or high findings; fix any worthwhile medium/low items, verify with tests/gates, and finish instead of running another round (a new user message starts a fresh turn budget)"
        ));
    }
    if is_continue {
        if counts.child_total >= MAX_HIGH_REVIEW_ROUNDS {
            return Err(format!(
                "this review child already completed {} rounds (max {MAX_HIGH_REVIEW_ROUNDS}); stop looping and rethink or redesign the mechanism, or check with the user instead of running another round",
                counts.child_total
            ));
        }
        if !high_risk && counts.child_in_turn >= MAX_ROUTINE_REVIEW_ROUNDS {
            return Err(format!(
                "routine reviews are limited to {MAX_ROUTINE_REVIEW_ROUNDS} round per task/child in a turn (already used {}); fix valid findings, verify with tests/gates, and finish instead of running fix-confirmation loops. Only truly critical work (risk:'high' with a concrete reason) may iterate up to {MAX_HIGH_REVIEW_ROUNDS} rounds while critical/high findings remain, or wait for a new user message asking for another review",
                counts.child_in_turn
            ));
        }
    }
    let task_limit = if high_risk {
        MAX_HIGH_REVIEW_ROUNDS
    } else {
        MAX_ROUTINE_REVIEW_ROUNDS
    };
    if has_task && counts.task_in_turn >= task_limit {
        return Err(if high_risk {
            format!(
                "this task already used {} {kind} review rounds in this owner turn (max {MAX_HIGH_REVIEW_ROUNDS} for high-risk work); stop looping and rethink or redesign the mechanism, or check with the user instead of running more rounds",
                counts.task_in_turn
            )
        } else {
            format!(
                "routine {kind} reviews are limited to {MAX_ROUTINE_REVIEW_ROUNDS} round per task in a turn (already used {}); fix valid findings, verify with tests/gates, and finish instead of running fix-confirmation loops. Only truly critical work (risk:'high' with a concrete reason) may iterate up to {MAX_HIGH_REVIEW_ROUNDS} rounds while critical/high findings remain, or wait for a new user message asking for another review",
                counts.task_in_turn
            )
        });
    }
    if !high_risk && counts.routine_in_turn >= MAX_ROUTINE_REVIEWS_PER_TURN {
        return Err(format!(
            "this owner turn already used {} routine {kind} reviews (max {MAX_ROUTINE_REVIEWS_PER_TURN}); stop reviewing and verify with tests/gates instead of looping, or wait for a new user message",
            counts.routine_in_turn
        ));
    }
    if counts.total_in_turn >= MAX_TOTAL_REVIEWS_PER_TURN {
        return Err(format!(
            "this owner turn already used {} {kind} reviews (max {MAX_TOTAL_REVIEWS_PER_TURN}); stop reviewing and report to the user (a new user message starts a fresh budget)",
            counts.total_in_turn
        ));
    }
    Ok(())
}

/// Primary round count reported in `cowboy.review.routed` logs.
pub fn logged_rounds(has_task: bool, is_continue: bool, counts: ReviewRoundCounts) -> u64 {
    let mut r = counts.total_in_turn;
    if has_task {
        r = r.max(counts.task_in_turn);
    }
    if is_continue {
        r = r.max(counts.child_total).max(counts.child_in_turn);
    }
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn routine_reviews_stop_after_one_round_per_task_or_child_in_same_turn() {
        let first = ReviewRoundCounts::default();
        assert!(check_rounds(Purpose::Review, false, true, false, first).is_ok());
        assert!(check_rounds(Purpose::DesignReview, false, true, false, first).is_ok());

        // Fresh routine round 2 on the same task is refused.
        let after_one_task = ReviewRoundCounts {
            task_in_turn: 1,
            routine_in_turn: 1,
            total_in_turn: 1,
            ..Default::default()
        };
        let err = check_rounds(Purpose::Review, false, true, false, after_one_task).unwrap_err();
        assert!(err.contains("limited to 1 round"));

        // Continued routine round 2 on the same child in the same turn is refused.
        let after_one_child = ReviewRoundCounts {
            child_total: 1,
            child_in_turn: 1,
            routine_in_turn: 1,
            total_in_turn: 1,
            ..Default::default()
        };
        assert!(check_rounds(Purpose::Review, false, false, true, after_one_child).is_err());

        // A new owner turn resets `*_in_turn` to 0 so an explicit user follow-up succeeds.
        let new_turn = ReviewRoundCounts {
            child_total: 1,
            ..Default::default()
        };
        assert!(check_rounds(Purpose::Review, false, true, true, new_turn).is_ok());
        assert!(check_rounds(Purpose::Review, false, true, false, new_turn).is_ok());
    }

    #[test]
    fn high_risk_reviews_allow_up_to_three_rounds_then_stop() {
        for done in 0..MAX_HIGH_REVIEW_ROUNDS {
            let counts = ReviewRoundCounts {
                child_total: done,
                child_in_turn: done,
                task_in_turn: done,
                routine_in_turn: 0,
                total_in_turn: done,
                last_structured_clean: false,
            };
            assert!(check_rounds(Purpose::Review, true, true, false, counts).is_ok());
            assert!(check_rounds(Purpose::Review, true, true, true, counts).is_ok());
            assert!(check_rounds(Purpose::DesignReview, true, true, false, counts).is_ok());
        }
        let exhausted = ReviewRoundCounts {
            child_total: MAX_HIGH_REVIEW_ROUNDS,
            child_in_turn: MAX_HIGH_REVIEW_ROUNDS,
            task_in_turn: MAX_HIGH_REVIEW_ROUNDS,
            routine_in_turn: 0,
            total_in_turn: MAX_HIGH_REVIEW_ROUNDS,
            last_structured_clean: false,
        };
        assert!(check_rounds(Purpose::Review, true, true, false, exhausted).is_err());
        assert!(check_rounds(Purpose::Review, true, false, true, exhausted).is_err());

        // Even under high risk, stop same-turn follow-ups once the latest completed
        // structured review reported zero critical/high findings.
        let clean_high = ReviewRoundCounts {
            child_total: 1,
            child_in_turn: 1,
            task_in_turn: 1,
            routine_in_turn: 0,
            total_in_turn: 1,
            last_structured_clean: true,
        };
        let err = check_rounds(Purpose::Review, true, true, false, clean_high).unwrap_err();
        assert!(err.contains("no critical or high findings"));
        assert!(check_rounds(Purpose::Review, true, false, true, clean_high).is_err());
        // An unrelated unbound review in the same turn is not blocked by another task's clean flag.
        assert!(check_rounds(Purpose::Review, true, false, false, clean_high).is_ok());
    }

    #[test]
    fn per_turn_ceilings_stop_unbound_and_task_renaming_loops() {
        // Two distinct routine targets in one turn are allowed; a third is refused.
        let one_routine = ReviewRoundCounts {
            routine_in_turn: 1,
            total_in_turn: 1,
            ..Default::default()
        };
        assert!(check_rounds(Purpose::Review, false, true, false, one_routine).is_ok());
        let two_routine = ReviewRoundCounts {
            routine_in_turn: MAX_ROUTINE_REVIEWS_PER_TURN,
            total_in_turn: MAX_ROUTINE_REVIEWS_PER_TURN,
            ..Default::default()
        };
        assert!(check_rounds(Purpose::Review, false, true, false, two_routine).is_err());
        assert!(check_rounds(Purpose::Review, false, false, false, two_routine).is_err());

        // Task renaming cannot run past MAX_TOTAL_REVIEWS_PER_TURN even under high risk.
        let five_total = ReviewRoundCounts {
            total_in_turn: MAX_TOTAL_REVIEWS_PER_TURN - 1,
            ..Default::default()
        };
        assert!(check_rounds(Purpose::Review, true, true, false, five_total).is_ok());
        let six_total = ReviewRoundCounts {
            total_in_turn: MAX_TOTAL_REVIEWS_PER_TURN,
            ..Default::default()
        };
        assert!(check_rounds(Purpose::Review, true, true, false, six_total).is_err());
    }
}
