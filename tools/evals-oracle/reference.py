"""Independent NumPy/SciPy reference for the Evals engine."""

import argparse
import hashlib
import json
import math
from pathlib import Path

import numpy as np
from scipy import optimize, special, stats

from cases import cases

ENGINE_VERSION = "1"
Z_95 = stats.norm.ppf(0.975)
DRAWS = 1000
BUCKETS = 65


def unavailable(reason):
    return {"estimate": None, "ci": None, "reason": reason}


def estimate(point, ci):
    return {
        "estimate": float(point),
        "ci": None if ci is None else list(map(float, ci)),
        "reason": "insufficient_units" if ci is None else None,
    }


def key(cluster):
    return (cluster["key"]["session_id"], cluster["key"]["session_created_at_ms"])


def normal_interval(center, se):
    return center + Z_95 * se * np.array([-1.0, 1.0])


def cluster_se(influences):
    size = len(influences)
    return np.linalg.norm(influences) * math.sqrt(size / (size - 1)) if size > 1 else None


def ratio_estimate(clusters, kind="ratio"):
    keys = sorted({key(cluster) for cluster in clusters})
    index = {identifier: i for i, identifier in enumerate(keys)}
    values = np.zeros((len(keys), 2))
    for cluster in clusters:
        values[index[key(cluster)]] += [cluster["numerator"], cluster["denominator"]]
    if kind == "mean":
        values[:, 1] = 1.0
    numerator, denominator = values.sum(axis=0)
    if denominator == 0:
        return {"summary": unavailable("no_exposure"), "standard_error": None, "influences": []}
    point = numerator / denominator
    if kind == "proportion" and not 0 <= point <= 1:
        return {"summary": unavailable("invalid_input"), "standard_error": None, "influences": []}
    psi = (values[:, 0] - point * values[:, 1]) / denominator
    se = cluster_se(psi)
    interval = None
    if se is not None:
        if kind != "proportion":
            interval = normal_interval(point, se)
        elif 0 < point < 1:
            interval = special.expit(normal_interval(special.logit(point), se / (point * (1 - point))))
    summary = estimate(point, interval)
    if kind == "proportion" and point in (0, 1):
        summary["reason"] = "boundary"
    influences = [
        {"key": {"session_id": identifier[0], "session_created_at_ms": identifier[1]}, "value": value}
        for identifier, value in zip(keys, psi, strict=True)
    ]
    return {"summary": summary, "standard_error": se, "influences": influences}


def difference(a, b, a_kind="ratio", b_kind="ratio"):
    left, right = ratio_estimate(a, a_kind), ratio_estimate(b, b_kind)
    a_point, b_point = left["summary"]["estimate"], right["summary"]["estimate"]
    if a_point is None or b_point is None:
        missing = left if a_point is None else right
        null = unavailable(missing["summary"]["reason"])
        return {"absolute": null, "relative": null}
    a_inf, b_inf = ({key(row): row["value"] for row in side["influences"]} for side in (left, right))
    keys = sorted(a_inf.keys() | b_inf.keys())
    a_psi, b_psi = (np.array([side.get(k, 0.0) for k in keys]) for side in (a_inf, b_inf))
    point = b_point - a_point
    se = cluster_se(b_psi - a_psi)
    absolute = estimate(point, None if se is None else normal_interval(point, se))
    if min(a_point, b_point) <= 0:
        relative = unavailable("nonpositive_baseline")
    else:
        se = cluster_se(b_psi / b_point - a_psi / a_point)
        log_change = math.log(b_point / a_point)
        ci = None if se is None else np.expm1(normal_interval(log_change, se))
        relative = estimate(b_point / a_point - 1, ci)
    return {"absolute": absolute, "relative": relative}


def splitmix(seed):
    state = int.from_bytes(hashlib.sha256(seed.encode("utf-8")).digest()[:8], "little")
    mod = 1 << 64
    while True:
        state = (state + 0x9E3779B97F4A7C15) % mod
        z = ((state ^ (state >> 30)) * 0xBF58476D1CE4E5B9) % mod
        z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) % mod
        yield z ^ (z >> 31)


def quantile(counts, q):
    occupied = np.flatnonzero(counts)
    if occupied.size == 0:
        return None
    cumulative = np.cumsum(counts[occupied])
    rank = q * int(cumulative[-1])
    slot = np.searchsorted(cumulative, rank, side="left")
    bucket = int(occupied[slot])
    if bucket == 0:
        return 0.0
    previous = int(cumulative[slot - 1]) if slot else 0
    fraction = (rank - previous) / int(counts[bucket])
    lower, upper = float(2 ** (bucket - 1)), float(2**bucket - 1)
    value = lower * math.exp2(fraction * math.log2(upper / lower))
    return min(upper, max(lower, value))


def dense_buckets(histogram):
    counts = np.zeros(BUCKETS, dtype=np.int64)
    for bucket, count in histogram.items():
        counts[int(bucket)] = count
    return counts


def histogram_quantile(histogram, q):
    if not 0 <= q <= 1 or any(not 0 <= int(b) < BUCKETS for b in histogram):
        return {"estimate": None, "resolution": "log2", "reason": "invalid_input"}
    point = quantile(dense_buckets(histogram), q)
    return {"estimate": point, "resolution": "log2", "reason": "no_exposure" if point is None else None}


def group_histograms(clusters):
    result = {}
    for cluster in clusters:
        counts = dense_buckets(cluster["histogram"])
        if np.any(counts):
            identifier = key(cluster)
            result[identifier] = result.get(identifier, 0) + counts
    return result


def bootstrap_weights(n, seed):
    stream = splitmix(seed)
    draws = np.fromiter((next(stream) % n for _ in range(DRAWS * n)), dtype=int).reshape(DRAWS, n)
    return np.stack([np.bincount(draw, minlength=n) for draw in draws])


def bootstrap_interval(draws):
    return np.quantile(draws, [0.025, 0.975], method="inverted_cdf") if len(draws) else None


def quantile_estimate(clusters, q, seed):
    grouped = group_histograms(clusters)
    if not grouped:
        return {**unavailable("no_exposure"), "resolution": "log2"}
    counts = np.stack([grouped[k] for k in sorted(grouped)])
    point = quantile(counts.sum(axis=0), q)
    interval = None
    if len(counts) > 1:
        interval = bootstrap_interval([quantile(row, q) for row in bootstrap_weights(len(counts), seed) @ counts])
    return {**estimate(point, interval), "resolution": "log2"}


def quantile_difference(a, b, q, seed):
    grouped = group_histograms(a), group_histograms(b)
    keys = sorted(grouped[0].keys() | grouped[1].keys())
    if not all(grouped):
        null = unavailable("no_exposure")
        return {"absolute": null, "relative": null}
    zeros = np.zeros(BUCKETS, dtype=np.int64)
    a_counts, b_counts = (np.stack([side.get(k, zeros) for k in keys]) for side in grouped)
    a_point, b_point = (quantile(side.sum(axis=0), q) for side in (a_counts, b_counts))
    absolute, relative = [], []
    if len(keys) > 1:
        weights = bootstrap_weights(len(keys), seed)
        for left, right in zip(weights @ a_counts, weights @ b_counts, strict=True):
            x, y = quantile(left, q), quantile(right, q)
            if x is not None and y is not None:
                absolute.append(y - x)
                if min(x, y) > 0:
                    relative.append(y / x - 1)
    return {
        "absolute": estimate(b_point - a_point, bootstrap_interval(absolute)),
        "relative": estimate(b_point / a_point - 1, bootstrap_interval(relative))
        if min(a_point, b_point) > 0 else unavailable("nonpositive_baseline"),
    }


def binomial_design_effect(events, trials, clustered_variance):
    variance = stats.binom.var(trials, events / trials) / trials**2 if trials > 0 else 0
    return {"deff": float(max(1, clustered_variance / variance)) if variance > 0 else 1.0}


def unsupported():
    return {"prior": None, "shrunk": None, "reason": "eb_unsupported"}


def eb_beta_binomial(strata):
    cells = np.array(strata, dtype=float).reshape(-1, 3)
    valid = cells[:, 1] > 0
    k, n, deff = cells[valid].T
    if len(n) < 3:
        return unsupported()
    deff = np.where((k == 0) | (k == n), 1.0, np.maximum(deff, 1.0))
    k, n = k / deff, n / deff
    p = np.sum(k) / np.sum(n)
    if not 0 < p < 1:
        return unsupported()
    binomial_limit = np.sum(special.xlogy(k, p) + special.xlog1py(n - k, -p))

    def objective(log_shapes):
        a, b = np.exp(log_shapes)
        ll = np.sum(special.betaln(a + k, b + n - k) - special.betaln(a, b))
        common = special.digamma(a + b + n) - special.digamma(a + b)
        score = [
            a * np.sum(special.digamma(a + k) - special.digamma(a) - common),
            b * np.sum(special.digamma(b + n - k) - special.digamma(b) - common),
        ]
        return -ll, -np.array(score)

    bounds = [(-14, 16)] * 2
    fits = [
        optimize.minimize(
            objective, np.log([p * concentration, (1 - p) * concentration]),
            jac=True, bounds=bounds, method="L-BFGS-B", options={"ftol": 1e-14, "gtol": 1e-10},
        )
        for concentration in (1.0, 10.0, 100.0)
    ]
    fit = min(fits, key=lambda result: result.fun)
    if not fit.success or np.any((fit.x < -13.99) | (fit.x > 15.99)):
        return unsupported()
    polished = optimize.least_squares(
        lambda params: objective(params)[1], fit.x,
        bounds=([-14, -14], [16, 16]), gtol=1e-14, ftol=1e-14, xtol=1e-14,
    )
    a, b = np.exp(polished.x)
    if (
        np.linalg.norm(polished.fun) > 1e-7
        or a + b > 1e7
        or -objective(polished.x)[0] <= binomial_limit + 1e-10
    ):
        return unsupported()
    shrunk = [None] * len(strata)
    for i, posterior in zip(np.flatnonzero(valid), (k + a) / (n + a + b), strict=True):
        shrunk[i] = float(posterior)
    return {"prior": {"alpha": float(a), "beta": float(b)}, "shrunk": shrunk, "reason": None}


def eb_normal(strata):
    valid = [i for i, row in enumerate(strata) if row[1] is not None]
    if len(valid) < 3:
        return unsupported()
    values, se = np.array([strata[i] for i in valid]).T
    variances = se**2
    exact = se == 0
    # The zero-variance cases are the limits of the inverse-variance formula.
    if exact.sum() > 1:
        tau = np.var(values[exact], ddof=1)
    elif exact.any():
        weights = 1 / variances[~exact]
        q = np.sum(weights * (values[~exact] - values[exact][0])**2)
        tau = max(0, (q - len(valid) + 1) / (2 * weights.sum()))
    else:
        weights = 1 / variances
        q = np.sum(weights * (values - np.average(values, weights=weights))**2)
        c = weights.sum() - np.sum(weights**2) / weights.sum()
        tau = max(0, (q - len(valid) + 1) / c)
    mean = np.mean(values[exact]) if tau == 0 and exact.any() else np.average(values, weights=1 / (variances + tau))
    shrunk = [None] * len(strata)
    for i, x, v in zip(valid, values, variances, strict=True):
        shrunk[i] = float(x if v == 0 else (tau * x + v * mean) / (v + tau))
    return {"prior": {"mean": float(mean), "tau_squared": float(tau)}, "shrunk": shrunk, "reason": None}


def degenerate():
    return {"control": None, "reason": "degenerate_baseline"}


def laney_p_chart(baseline, points):
    baseline = np.array([row for row in baseline if row[1] > 0], dtype=float)
    if len(baseline) < 2:
        return degenerate()
    y, n = baseline.T
    p = y.sum() / n.sum()
    if p == 0 or p == 1:
        return degenerate()
    z = (y / n - p) / np.sqrt(p * (1 - p) / n)
    sigma_z = np.mean(np.abs(np.diff(z))) / 1.128
    if sigma_z == 0:
        return degenerate()
    limits = [
        np.clip(p + np.array([-3, 3]) * sigma_z * np.sqrt(p * (1 - p) / n), 0, 1).tolist()
        if n > 0 else None
        for _, n in points
    ]
    return {"control": {"center": float(p), "limits": limits}, "reason": None}


def xmr_chart(baseline, points):
    baseline = [point for point in baseline if point is not None]
    if len(baseline) < 2:
        return degenerate()
    mr = np.mean(np.abs(np.diff(baseline)))
    if mr == 0:
        return degenerate()
    center = np.mean(baseline)
    limit = (center + np.array([-2.66, 2.66]) * mr).tolist()
    return {"control": {"center": float(center), "limits": [limit if p is not None else None for p in points]}, "reason": None}


ESTIMATORS = {
    "ratio_estimate": ratio_estimate,
    "proportion_estimate": lambda **data: ratio_estimate(**data, kind="proportion"),
    "mean_per_unit": lambda **data: ratio_estimate(**data, kind="mean"),
    "difference": difference,
    "histogram_quantile": histogram_quantile,
    "quantile_estimate": quantile_estimate,
    "quantile_difference": quantile_difference,
    "binomial_design_effect": binomial_design_effect,
    "eb_beta_binomial": eb_beta_binomial,
    "eb_normal": eb_normal,
    "laney_p_chart": laney_p_chart,
    "xmr_chart": xmr_chart,
}


def compare(expected, actual, tolerance, path):
    if isinstance(expected, dict) and isinstance(actual, dict) and expected.keys() == actual.keys():
        for field, value in expected.items():
            compare(value, actual[field], tolerance, f"{path}.{field}")
    elif isinstance(expected, list) and isinstance(actual, list) and len(expected) == len(actual):
        for i, (left, right) in enumerate(zip(expected, actual, strict=True)):
            compare(left, right, tolerance, f"{path}[{i}]")
    elif type(expected) is int and type(actual) is int:
        if expected != actual:
            raise ValueError(f"{path}: expected {expected}, regenerated {actual}")
    elif type(expected) in (int, float) and type(actual) in (int, float):
        if not abs(expected - actual) <= tolerance * abs(expected):
            raise ValueError(f"{path}: expected {expected}, regenerated {actual} (relative tolerance {tolerance})")
    elif type(expected) is not type(actual) or expected != actual:
        raise ValueError(f"{path}: expected {expected!r}, regenerated {actual!r}")


def check(committed, generated):
    if (
        committed.keys() != generated.keys()
        or committed["engine_version"] != generated["engine_version"]
        or len(committed["vectors"]) != len(generated["vectors"])
    ):
        raise ValueError("engine version or vector count changed")
    for old, new in zip(committed["vectors"], generated["vectors"], strict=True):
        path = new["id"]
        if old.keys() != new.keys() or any(old[field] != new[field] for field in new if field != "expected"):
            raise ValueError(f"{path}: vector metadata changed")
        if old["expected"].keys() != new["expected"].keys() or old["expected"].keys() != new["tolerances"].keys():
            raise ValueError(f"{path}: expected fields or tolerances changed")
        for field, tolerance in new["tolerances"].items():
            compare(old["expected"][field], new["expected"][field], tolerance, f"{path}.{field}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--check", type=Path, help="compare against these committed vectors")
    args = parser.parse_args()
    vectors = []
    for identifier, estimator, inputs, tolerance in cases():
        expected = ESTIMATORS[estimator](**inputs)
        vectors.append({
            "id": identifier,
            "estimator": estimator,
            "input": inputs,
            "tolerances": {field: tolerance for field in expected},
            "expected": expected,
        })
    document = {"engine_version": ENGINE_VERSION, "vectors": vectors}
    args.output.write_text(json.dumps(document, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    if args.check:
        try:
            committed = json.loads(args.check.read_text(encoding="utf-8"))
            generated = json.loads(args.output.read_text(encoding="utf-8"))
            check(committed, generated)
        except ValueError as err:
            parser.exit(1, f"Evals oracle: {err}\n")
    print(f"Evals oracle: {len(vectors)} reference vectors")


if __name__ == "__main__":
    main()
