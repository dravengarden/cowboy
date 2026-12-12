"""Analytical and degenerate inputs for the Evals oracle."""

CLOSED_FORM = 1e-9
ITERATIVE = 1e-6
EXACT = 0.0


def session(index, created=1700000000000):
    return {"session_id": f"sess-{index}", "session_created_at_ms": created}


def sums(index, numerator, denominator, created=1700000000000):
    return {"key": session(index, created), "numerator": numerator, "denominator": denominator}


def hist(index, buckets, created=1700000000000):
    return {"key": session(index, created), "histogram": {str(k): v for k, v in buckets.items()}}


def ratio_cases():
    yield "ratio_single", "ratio_estimate", {"clusters": [sums(0, 7, 5)]}, CLOSED_FORM
    yield "ratio_zero_denominator_cluster", "ratio_estimate", {
        "clusters": [sums(0, 18, 5), sums(1, 2, 0)],
    }, CLOSED_FORM
    yield "ratio_no_exposure", "ratio_estimate", {
        "clusters": [sums(0, 4, 0), sums(1, 0, 0)],
    }, CLOSED_FORM
    for size in (30, 500):
        clusters = [sums(i, 1 + (i * 13) % 73, i % 7 + (i * 3) % 101) for i in range(size)]
        yield f"ratio_{size}_clusters", "ratio_estimate", {"clusters": clusters}, CLOSED_FORM
    yield "mean_uses_unit_exposure_and_folds_incarnations", "mean_per_unit", {
        "clusters": [sums(5, 18, 5), sums(1, 0, 0), sums(5, 2, 14), sums(0, 12, 2)],
    }, CLOSED_FORM
    yield "mean_empty", "mean_per_unit", {"clusters": []}, CLOSED_FORM
    yield "proportion_logit_skew", "proportion_estimate", {
        "clusters": [sums(2, 4, 140), sums(3, 0, 50), sums(1, 3, 90), sums(0, 1, 2)],
    }, CLOSED_FORM
    yield "proportion_single", "proportion_estimate", {"clusters": [sums(0, 3, 70)]}, CLOSED_FORM
    yield "proportion_zero", "proportion_estimate", {
        "clusters": [sums(0, 0, 4), sums(1, 0, 20)],
    }, CLOSED_FORM
    yield "proportion_one_single", "proportion_estimate", {
        "clusters": [sums(0, 13, 13)],
    }, CLOSED_FORM


def difference_cases():
    a = [sums(3, 3, 2), sums(1, 10, 23), sums(0, 7, 2), sums(8, 5, 1)]
    b = [sums(5, 8, 9), sums(1, 12, 5), sums(3, 4, 11), sums(0, 13, 3, 1700000000001)]
    yield "difference_overlapping_incarnations", "difference", {"a": a, "b": b}, CLOSED_FORM
    yield "difference_identical_incarnations_cancel", "difference", {"a": a, "b": a[::-1]}, CLOSED_FORM
    yield "difference_single_shared_unit", "difference", {"a": a[:1], "b": b[2:3]}, CLOSED_FORM
    yield "difference_negative_baseline", "difference", {
        "a": [sums(3, -8, 2), sums(1, -3, 2)], "b": b,
    }, CLOSED_FORM
    yield "difference_zero_comparison", "difference", {"a": a, "b": [sums(3, 0, 4)]}, CLOSED_FORM
    yield "difference_missing_baseline", "difference", {"a": [], "b": b}, CLOSED_FORM
    yield "difference_missing_comparison_after_boundary", "difference", {
        "a": [sums(0, 0, 4)], "a_kind": "proportion", "b": [sums(1, 0, 0)],
    }, CLOSED_FORM


def quantile_cases():
    for identifier, bucket_counts, q in (
        ("histogram_empty", {}, 0.95),
        ("histogram_zero_bucket", {"0": 7, "2": 2}, 0.5),
        ("histogram_interpolates_near_tail", {"0": 3, "2": 2, "5": 11, "7": 2}, 0.99),
        ("histogram_bucket_upper_boundary", {"2": 17, "6": 17}, 0.5),
        ("histogram_singleton_bucket", {"1": 17}, 0.95),
    ):
        yield identifier, "histogram_quantile", {"histogram": bucket_counts, "q": q}, CLOSED_FORM

    small = [hist(2, {2: 10, 4: 4, 7: 3}), hist(1, {4: 12, 6: 5, 9: 1}), hist(3, {})]
    large = [hist(i, {i % 5: i % 13, 5 + i % 4: 3, 10 + i % 6: i % 9}) for i in range(30)]
    for identifier, clusters, q in (
        ("quantile_no_exposure", [hist(1, {}), hist(2, {4: 0})], 0.95),
        ("quantile_single_exposed_unit", [small[0], small[2]], 0.5),
        ("quantile_two_units", small, 0.95),
        ("quantile_thirty_units", large[::-1], 0.99),
    ):
        yield identifier, "quantile_estimate", {"clusters": clusters, "q": q, "seed": "evals-π"}, EXACT

    a = [
        hist(2, {0: 5, 3: 2}), hist(3, {3: 19, 6: 1}), hist(1, {1: 7, 4: 7}),
        hist(7, {6: 8}, 1700000000001),
    ]
    b = [hist(1, {4: 5, 6: 1}), hist(3, {3: 31}), hist(7, {3: 3, 5: 13})]
    for identifier, left, right, q in (
        ("quantile_difference_paired_union", a, b, 0.95),
        ("quantile_difference_disjoint_sparse_draws", a[:1], b[:1], 0.5),
        ("quantile_difference_same_single_unit", a[1:2], b[1:2], 0.95),
        ("quantile_difference_identical", a, a[::-1], 0.99),
        ("quantile_difference_nonpositive_baseline", [hist(1, {0: 2}), hist(7, {0: 2})], b, 0.5),
        ("quantile_difference_no_comparison", a, [], 0.95),
    ):
        yield identifier, "quantile_difference", {"a": left, "b": right, "q": q, "seed": "paired windows"}, EXACT


def shrinkage_cases():
    for identifier, events, trials, variance in (
        ("design_effect_clustered", 11, 20, 0.08),
        ("design_effect_floor", 11, 20, 0.001),
        ("design_effect_zero_variance", 20, 20, 0.08),
        ("design_effect_no_exposure", 0, 0, 0.0),
    ):
        yield identifier, "binomial_design_effect", {
            "events": events, "trials": trials, "clustered_variance": variance,
        }, CLOSED_FORM
    beta_large = []
    for i in range(50):
        trials = 25 + (i * 11) % 91
        events = trials * ((i * 17) % 51) // 50
        beta_large.append([events, trials, 0.7 + i % 6 * 0.63])
    for identifier, strata in (
        ("beta_single_stratum", [[4, 17, 1]]),
        ("beta_two_exposed_strata", [[4, 17, 1], [0, 0, 1], [9, 23, 2]]),
        ("beta_infinite_concentration", [[5, 20, 1], [25, 100, 1], [8, 32, 1], [3, 12, 1]]),
        ("beta_unidentifiable_concentration", [[1, 1, 1], [0, 1, 1], [1, 1, 1]]),
        ("beta_zero_variance_cells", [[0, 2, 3], [2, 2, 2], [1, 2, 1], [0, 2, 1], [2, 2, 1]]),
        ("beta_fifty_strata_effective_counts", beta_large),
        ("beta_fractional_effective_counts", [[22, 50, 4.2], [9, 15, 1.6], [6, 23, 1], [0, 0, 1]]),
    ):
        yield identifier, "eb_beta_binomial", {"strata": strata}, ITERATIVE
    normal_large = [[(i * 7) % 32 / 4, 0.2 + i % 4 * 0.15] for i in range(50)]
    for identifier, strata in (
        ("normal_single_stratum", [[1, 1]]),
        ("normal_two_supported_strata", [[1, 1], [4, None], [3, 0.5]]),
        ("normal_fifty_strata", normal_large),
        ("normal_excludes_missing_se", [[8, 2], [3, None], [4, 0.5], [15, 2.5]]),
        ("normal_zero_heterogeneity", [[8, 2], [8.1, 1], [8.2, 2.5]]),
        ("normal_single_exact_stratum", [[2, 0], [4, 1], [9, 0.8], [6, None]]),
        ("normal_multiple_exact_strata", [[4, 0], [1, 0], [3, 1], [6, None]]),
        ("normal_zero_heterogeneity_exact", [[2, 0], [2, 0], [2, 1]]),
    ):
        yield identifier, "eb_normal", {"strata": strata}, CLOSED_FORM


def chart_cases():
    points = [[2, 5], [0, 0], [10, 20], [270, 870]]
    for identifier, baseline in (
        ("laney_p_heterogeneous", [[2, 5], [4, 33], [8, 40], [0, 0], [46, 50], [70, 120]]),
        ("laney_p_constant", [[1, 8], [2, 16], [8, 64]]),
        ("laney_p_all_zero", [[0, 10], [0, 20], [0, 30]]),
        ("laney_p_all_one", [[10, 10], [20, 20], [30, 30]]),
    ):
        yield identifier, "laney_p_chart", {"baseline": baseline, "points": points}, CLOSED_FORM
    for identifier, baseline in (
        ("xmr_varying", [5, None, 16, 35, 28, 45]),
        ("xmr_constant", [3, 3, 3]),
        ("xmr_all_zero", [0, 0, 0]),
        ("xmr_single_day", [1, None]),
    ):
        yield identifier, "xmr_chart", {"baseline": baseline, "points": [4, None, 100]}, CLOSED_FORM


def cases():
    yield from ratio_cases()
    yield from difference_cases()
    yield from quantile_cases()
    yield from shrinkage_cases()
    yield from chart_cases()
