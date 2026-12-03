//! Closed JSON Schema Draft-07 subset validator for Stage 4 workflow child
//! `Finish` outputs (`docs/antigravity-stage4-run-workflow-design.md` §4).
//!
//! Rejects unsupported keywords fail-closed at admission so scripts never get
//! silent false-positive validation.

use std::collections::HashSet;

use serde_json::Value;

use crate::store::workflows::WORKFLOW_FINISH_JSON_MAX_BYTES;

pub const MAX_SCHEMA_BYTES: usize = 32 * 1024;
pub const MAX_SCHEMA_DEPTH: usize = 16;

const ALLOWED_KEYWORDS: &[&str] = &[
    "type",
    "enum",
    "const",
    "required",
    "properties",
    "additionalProperties",
    "items",
    "minItems",
    "maxItems",
    "minLength",
    "maxLength",
    "minimum",
    "maximum",
    "exclusiveMinimum",
    "exclusiveMaximum",
    "anyOf",
    "oneOf",
    "allOf",
    "nullable",
    "title",
    "description",
    "default",
];

/// Validate that `schema` is a well-formed schema within the closed Stage 4
/// Draft-07 subset, size (`<= 32 KiB`), and nesting depth (`<= 16`).
pub fn validate_schema(schema: &Value) -> Result<String, String> {
    if schema.is_null() {
        return Err("schema cannot be null; omit schema for free-form output".to_owned());
    }
    let compact = serde_json::to_string(schema).map_err(|e| format!("invalid schema JSON: {e}"))?;
    if compact.len() > MAX_SCHEMA_BYTES {
        return Err(format!(
            "schema exceeds maximum size of {MAX_SCHEMA_BYTES} bytes"
        ));
    }
    check_schema_node(schema, 0, "$")?;
    Ok(compact)
}

fn check_schema_node(node: &Value, depth: usize, path: &str) -> Result<(), String> {
    if depth > MAX_SCHEMA_DEPTH {
        return Err(format!(
            "schema exceeds maximum depth {MAX_SCHEMA_DEPTH} at {path}"
        ));
    }
    let Some(obj) = node.as_object() else {
        return Err(format!("schema at {path} must be a JSON object"));
    };
    for key in obj.keys() {
        if !ALLOWED_KEYWORDS.contains(&key.as_str()) {
            return Err(format!(
                "unsupported JSON Schema keyword {key:?} at {path} (closed Draft-07 subset)"
            ));
        }
    }
    if let Some(ty) = obj.get("type") {
        match ty {
            Value::String(s) => check_type_name(s, path)?,
            Value::Array(arr) if !arr.is_empty() => {
                for item in arr {
                    let Some(s) = item.as_str() else {
                        return Err(format!("type array entries must be strings at {path}"));
                    };
                    check_type_name(s, path)?;
                }
            }
            _ => return Err(format!("invalid 'type' keyword at {path}")),
        }
    }
    if let Some(en) = obj.get("enum")
        && en.as_array().is_none_or(Vec::is_empty)
    {
        return Err(format!("'enum' must be a non-empty array at {path}"));
    }
    if let Some(req) = obj.get("required") {
        let Some(arr) = req.as_array() else {
            return Err(format!("'required' must be an array of strings at {path}"));
        };
        if !arr.iter().all(Value::is_string) {
            return Err(format!("'required' entries must be strings at {path}"));
        }
    }
    if let Some(props) = obj.get("properties") {
        let Some(map) = props.as_object() else {
            return Err(format!("'properties' must be an object at {path}"));
        };
        for (k, v) in map {
            check_schema_node(v, depth + 1, &format!("{path}.properties.{k}"))?;
        }
    }
    if let Some(addl) = obj.get("additionalProperties") {
        match addl {
            Value::Bool(_) => {}
            Value::Object(_) => {
                check_schema_node(addl, depth + 1, &format!("{path}.additionalProperties"))?;
            }
            _ => {
                return Err(format!(
                    "'additionalProperties' must be a boolean or schema object at {path}"
                ));
            }
        }
    }
    if let Some(items) = obj.get("items") {
        if !items.is_object() {
            return Err(format!(
                "'items' must be a single schema object (tuple schemas unsupported) at {path}"
            ));
        }
        check_schema_node(items, depth + 1, &format!("{path}.items"))?;
    }
    for num_kw in ["minItems", "maxItems", "minLength", "maxLength"] {
        if let Some(v) = obj.get(num_kw)
            && v.as_u64().is_none()
        {
            return Err(format!(
                "{num_kw:?} must be a non-negative integer at {path}"
            ));
        }
    }
    for bound_kw in ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum"] {
        if let Some(v) = obj.get(bound_kw)
            && v.as_f64().is_none()
        {
            return Err(format!("{bound_kw:?} must be a number at {path}"));
        }
    }
    if let Some(nullable) = obj.get("nullable")
        && !nullable.is_boolean()
    {
        return Err(format!("'nullable' must be a boolean at {path}"));
    }
    for comb in ["anyOf", "oneOf", "allOf"] {
        if let Some(v) = obj.get(comb) {
            let Some(arr) = v.as_array().filter(|a| !a.is_empty()) else {
                return Err(format!("{comb:?} must be a non-empty array at {path}"));
            };
            for (i, sub) in arr.iter().enumerate() {
                check_schema_node(sub, depth + 1, &format!("{path}.{comb}[{i}]"))?;
            }
        }
    }
    Ok(())
}

fn check_type_name(s: &str, path: &str) -> Result<(), String> {
    match s {
        "null" | "boolean" | "integer" | "number" | "string" | "array" | "object" => Ok(()),
        other => Err(format!("unsupported JSON Schema type {other:?} at {path}")),
    }
}

/// Validate a Finish `instance` against an optional schema and enforce the
/// canonical compact JSON budget (`<= 240 KiB`). Returns the canonical compact
/// JSON string on success.
pub fn validate_finish_value(instance: &Value, schema: Option<&Value>) -> Result<String, String> {
    let compact = serde_json::to_string(instance)
        .map_err(|e| format!("failed to serialize Finish value: {e}"))?;
    if compact.len() > WORKFLOW_FINISH_JSON_MAX_BYTES {
        return Err(format!(
            "Finish payload canonical JSON is {} bytes, exceeding maximum of {WORKFLOW_FINISH_JSON_MAX_BYTES} bytes",
            compact.len()
        ));
    }
    if let Some(schema) = schema {
        validate_instance(instance, schema, 0, "$")?;
    }
    Ok(compact)
}

fn matches_type(instance: &Value, ty: &str) -> bool {
    match ty {
        "null" => instance.is_null(),
        "boolean" => instance.is_boolean(),
        "integer" => {
            instance.as_i64().is_some()
                || instance.as_u64().is_some()
                || instance
                    .as_f64()
                    .is_some_and(|f| f.is_finite() && f.fract() == 0.0)
        }
        "number" => instance.is_number(),
        "string" => instance.is_string(),
        "array" => instance.is_array(),
        "object" => instance.is_object(),
        _ => false,
    }
}

fn validate_string_bounds(
    s: &str,
    obj: &serde_json::Map<String, Value>,
    path: &str,
) -> Result<(), String> {
    let char_len = s.chars().count() as u64;
    if let Some(min_l) = obj.get("minLength").and_then(Value::as_u64)
        && char_len < min_l
    {
        return Err(format!(
            "string at {path} length {char_len} < minLength {min_l}"
        ));
    }
    if let Some(max_l) = obj.get("maxLength").and_then(Value::as_u64)
        && char_len > max_l
    {
        return Err(format!(
            "string at {path} length {char_len} > maxLength {max_l}"
        ));
    }
    Ok(())
}

fn validate_number_bounds(
    num: f64,
    obj: &serde_json::Map<String, Value>,
    path: &str,
) -> Result<(), String> {
    if let Some(min) = obj.get("minimum").and_then(Value::as_f64)
        && num < min
    {
        return Err(format!("number at {path} ({num}) < minimum {min}"));
    }
    if let Some(max) = obj.get("maximum").and_then(Value::as_f64)
        && num > max
    {
        return Err(format!("number at {path} ({num}) > maximum {max}"));
    }
    if let Some(emin) = obj.get("exclusiveMinimum").and_then(Value::as_f64)
        && num <= emin
    {
        return Err(format!(
            "number at {path} ({num}) <= exclusiveMinimum {emin}"
        ));
    }
    if let Some(emax) = obj.get("exclusiveMaximum").and_then(Value::as_f64)
        && num >= emax
    {
        return Err(format!(
            "number at {path} ({num}) >= exclusiveMaximum {emax}"
        ));
    }
    Ok(())
}

fn validate_instance(
    instance: &Value,
    schema: &Value,
    depth: usize,
    path: &str,
) -> Result<(), String> {
    if depth > MAX_SCHEMA_DEPTH + 4 {
        return Err(format!("validation depth exceeded at {path}"));
    }
    let Some(obj) = schema.as_object() else {
        return Err(format!("invalid schema object at {path}"));
    };
    let nullable = obj
        .get("nullable")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if instance.is_null() && nullable {
        return Ok(());
    }

    if let Some(ty) = obj.get("type") {
        let ok = match ty {
            Value::String(s) => matches_type(instance, s),
            Value::Array(arr) => arr
                .iter()
                .filter_map(Value::as_str)
                .any(|s| matches_type(instance, s)),
            _ => false,
        };
        if !ok {
            return Err(format!("value at {path} does not match expected type {ty}"));
        }
    }

    if let Some(c) = obj.get("const")
        && instance != c
    {
        return Err(format!("value at {path} does not match const {c}"));
    }

    if let Some(en) = obj.get("enum").and_then(Value::as_array)
        && !en.iter().any(|allowed| allowed == instance)
    {
        return Err(format!("value at {path} is not in enum"));
    }

    if let Some(s) = instance.as_str() {
        validate_string_bounds(s, obj, path)?;
    }
    if let Some(num) = instance.as_f64() {
        validate_number_bounds(num, obj, path)?;
    }

    if let Some(arr) = instance.as_array() {
        let len = arr.len() as u64;
        if let Some(min_i) = obj.get("minItems").and_then(Value::as_u64)
            && len < min_i
        {
            return Err(format!("array at {path} len {len} < minItems {min_i}"));
        }
        if let Some(max_i) = obj.get("maxItems").and_then(Value::as_u64)
            && len > max_i
        {
            return Err(format!("array at {path} len {len} > maxItems {max_i}"));
        }
        if let Some(item_schema) = obj.get("items") {
            for (idx, elem) in arr.iter().enumerate() {
                validate_instance(elem, item_schema, depth + 1, &format!("{path}[{idx}]"))?;
            }
        }
    }

    if let Some(map) = instance.as_object() {
        if let Some(req) = obj.get("required").and_then(Value::as_array) {
            for r in req.iter().filter_map(Value::as_str) {
                if !map.contains_key(r) {
                    return Err(format!("missing required property {r:?} at {path}"));
                }
            }
        }
        let props = obj.get("properties").and_then(Value::as_object);
        let prop_keys: HashSet<&str> = props
            .map(|p| p.keys().map(String::as_str).collect())
            .unwrap_or_default();
        if let Some(props_map) = props {
            for (k, subschema) in props_map {
                if let Some(val) = map.get(k) {
                    validate_instance(val, subschema, depth + 1, &format!("{path}.{k}"))?;
                }
            }
        }
        if let Some(addl) = obj.get("additionalProperties") {
            for (k, val) in map {
                if prop_keys.contains(k.as_str()) {
                    continue;
                }
                match addl {
                    Value::Bool(false) => {
                        return Err(format!(
                            "additional property {k:?} is not allowed at {path}"
                        ));
                    }
                    Value::Bool(true) => {}
                    sub => validate_instance(val, sub, depth + 1, &format!("{path}.{k}"))?,
                }
            }
        }
    }

    if let Some(all_of) = obj.get("allOf").and_then(Value::as_array) {
        for sub in all_of {
            validate_instance(instance, sub, depth + 1, path)?;
        }
    }
    if let Some(any_of) = obj.get("anyOf").and_then(Value::as_array) {
        let matched = any_of
            .iter()
            .any(|sub| validate_instance(instance, sub, depth + 1, path).is_ok());
        if !matched {
            return Err(format!("value at {path} did not match anyOf"));
        }
    }
    if let Some(one_of) = obj.get("oneOf").and_then(Value::as_array) {
        let count = one_of
            .iter()
            .filter(|sub| validate_instance(instance, sub, depth + 1, path).is_ok())
            .count();
        if count != 1 {
            return Err(format!(
                "value at {path} matched {count} oneOf schemas (expected 1)"
            ));
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn closed_schema_rejects_unsupported_keywords_and_validates_instances() {
        assert!(validate_schema(&json!({"$ref": "#/defs/x"})).is_err());
        assert!(validate_schema(&json!({"type": "string", "pattern": "^a"})).is_err());
        assert!(validate_schema(&json!({"type": "array", "items": [{"type": "string"}]})).is_err());

        let schema = json!({
            "type": "object",
            "required": ["summary", "count"],
            "additionalProperties": false,
            "properties": {
                "summary": {"type": "string", "minLength": 1},
                "count": {"type": "integer", "minimum": 0},
                "tags": {"type": "array", "items": {"type": "string"}, "maxItems": 3},
                "note": {"type": "string", "nullable": true}
            }
        });
        assert!(validate_schema(&schema).is_ok());
        assert!(
            validate_finish_value(
                &json!({"summary": "ok", "count": 2, "tags": ["a"], "note": null}),
                Some(&schema)
            )
            .is_ok()
        );
        assert!(
            validate_finish_value(
                &json!({"summary": "ok", "count": 2, "extra": true}),
                Some(&schema)
            )
            .is_err()
        );
        assert!(validate_finish_value(&json!({"summary": "ok"}), Some(&schema)).is_err());
    }

    #[test]
    fn finish_value_enforces_canonical_240kib_budget() {
        let big = json!({"data": "x".repeat(WORKFLOW_FINISH_JSON_MAX_BYTES + 16)});
        assert!(validate_finish_value(&big, None).is_err());
    }
}
