use serde::Deserialize;
use serde_json::{Value, json};

use super::*;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Vectors {
    engine_version: String,
    vectors: Vec<Vector>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Vector {
    id: String,
    estimator: String,
    input: Value,
    tolerances: std::collections::BTreeMap<String, f64>,
    expected: Value,
}

fn input<T: serde::de::DeserializeOwned>(data: &Value, field: &str) -> T {
    serde_json::from_value(data[field].clone()).unwrap_or_else(|err| panic!("{field}: {err}"))
}

fn ratio_output(result: RatioEstimate) -> Value {
    let influences: Vec<_> = result
        .influences
        .into_iter()
        .map(|(key, value)| json!({"key": key, "value": value}))
        .collect();
    json!({
        "summary": result.summary,
        "standard_error": result.standard_error,
        "influences": influences,
    })
}

fn make_ratio(kind: &str, clusters: &[ClusterSums]) -> RatioEstimate {
    match kind {
        "ratio" => ratio_estimate(clusters),
        "proportion" => proportion_estimate(clusters),
        "mean" => mean_per_unit(clusters),
        _ => panic!("unknown ratio kind {kind}"),
    }
}

fn evaluate(vector: &Vector) -> Value {
    let data = &vector.input;
    match vector.estimator.as_str() {
        "ratio_estimate" => ratio_output(ratio_estimate(&input::<Vec<_>>(data, "clusters"))),
        "proportion_estimate" => {
            ratio_output(proportion_estimate(&input::<Vec<_>>(data, "clusters")))
        }
        "mean_per_unit" => ratio_output(mean_per_unit(&input::<Vec<_>>(data, "clusters"))),
        "difference" => {
            let a = make_ratio(
                data["a_kind"].as_str().unwrap_or("ratio"),
                &input::<Vec<_>>(data, "a"),
            );
            let b = make_ratio(
                data["b_kind"].as_str().unwrap_or("ratio"),
                &input::<Vec<_>>(data, "b"),
            );
            json!(difference(&a, &b))
        }
        "histogram_quantile" => json!(histogram_quantile(
            &input(data, "histogram"),
            input(data, "q")
        )),
        "quantile_estimate" => json!(quantile_estimate(
            &input::<Vec<_>>(data, "clusters"),
            input(data, "q"),
            data["seed"].as_str().unwrap(),
        )),
        "quantile_difference" => json!(quantile_difference(
            &input::<Vec<_>>(data, "a"),
            &input::<Vec<_>>(data, "b"),
            input(data, "q"),
            data["seed"].as_str().unwrap(),
        )),
        "binomial_design_effect" => json!({"deff": binomial_design_effect(
            input(data, "events"), input(data, "trials"), input(data, "clustered_variance"),
        )}),
        "eb_beta_binomial" => json!(eb_beta_binomial(&input::<Vec<_>>(data, "strata"))),
        "eb_normal" => json!(eb_normal(&input::<Vec<_>>(data, "strata"))),
        "laney_p_chart" => json!(laney_p_chart(
            &input::<Vec<_>>(data, "baseline"),
            &input::<Vec<_>>(data, "points"),
        )),
        "xmr_chart" => json!(xmr_chart(
            &input::<Vec<_>>(data, "baseline"),
            &input::<Vec<_>>(data, "points"),
        )),
        other => panic!("unknown oracle estimator {other}"),
    }
}

fn compare(expected: &Value, actual: &Value, tolerance: f64, path: &str) {
    match (expected, actual) {
        (Value::Object(want), Value::Object(got)) => {
            assert!(
                want.len() == got.len() && want.keys().all(|field| got.contains_key(field)),
                "{path}: output fields differ",
            );
            for (field, value) in want {
                compare(value, &got[field], tolerance, &format!("{path}.{field}"));
            }
        }
        (Value::Array(want), Value::Array(got)) => {
            assert_eq!(want.len(), got.len(), "{path}: array length");
            for (i, (want, got)) in want.iter().zip(got).enumerate() {
                compare(want, got, tolerance, &format!("{path}[{i}]"));
            }
        }
        (Value::Number(want), Value::Number(got)) if want.is_f64() || got.is_f64() => {
            let want = want.as_f64().unwrap();
            let got = got.as_f64().unwrap();
            assert!(
                (want - got).abs() <= tolerance * want.abs(),
                "{path}: expected {want:.17}, got {got:.17} (relative tolerance {tolerance})"
            );
        }
        _ => assert_eq!(expected, actual, "{path}"),
    }
}

#[test]
fn oracle_vectors_match_reference() {
    let document: Vectors = serde_json::from_str(include_str!("../oracle/vectors.json")).unwrap();
    assert_eq!(document.engine_version, ENGINE_VERSION);
    assert!(!document.vectors.is_empty());
    for vector in document.vectors {
        let actual = evaluate(&vector);
        let expected = vector.expected.as_object().unwrap();
        let actual = actual.as_object().unwrap();
        assert_eq!(
            expected.len(),
            actual.len(),
            "{}: output field count",
            vector.id
        );
        assert_eq!(
            expected.len(),
            vector.tolerances.len(),
            "{}: tolerance field count",
            vector.id
        );
        for (field, value) in expected {
            let path = format!("{}.{field}", vector.id);
            let output = actual
                .get(field)
                .unwrap_or_else(|| panic!("{path}: missing output"));
            let tolerance = vector
                .tolerances
                .get(field)
                .unwrap_or_else(|| panic!("{path}: missing tolerance"));
            compare(value, output, *tolerance, &path);
        }
    }
}
