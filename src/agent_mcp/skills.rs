use super::{Action, exchange, wiring};
use crate::cowboy_skills_catalog::{SKILLS, Skill, TTL_MS, by_id};
use serde_json::{Value, json};

type RpcResult<T> = Result<T, (i64, String)>;

pub(super) fn uri(params: &Value) -> RpcResult<&str> {
    params["uri"]
        .as_str()
        .ok_or((-32602, "invalid params: uri required".into()))
}

fn immutable(uri: &str, enabled: bool) -> Option<&'static Skill> {
    enabled
        .then(|| SKILLS.iter().find(|skill| skill.uri() == uri))
        .flatten()
}

pub(super) fn discover(method: &str, params: &Value, enabled: bool) -> RpcResult<Value> {
    let skills = if enabled { SKILLS } else { &[] };
    match method {
        "skills/list" => Ok(json!({
            "skills": skills.iter().map(Skill::metadata).collect::<Vec<_>>(),
            "ttlMs": TTL_MS, "cacheScope": "private"
        })),
        "skills/get" => {
            let skill =
                immutable(uri(params)?, enabled).ok_or((-32002, "skill not found".into()))?;
            Ok(json!({"skill": skill.metadata(), "ttlMs": TTL_MS, "cacheScope": "private"}))
        }
        "prompts/list" => Ok(json!({
            "prompts": skills.iter().map(Skill::prompt_meta).collect::<Vec<_>>()
        })),
        "prompts/get" => {
            let skill = params["name"]
                .as_str()
                .and_then(by_id)
                .filter(|_| enabled)
                .ok_or((-32602, "invalid params: unknown prompt".into()))?;
            skill
                .prompt(&params["arguments"])
                .map_err(|_| (-32602, "invalid params: prompt arguments".into()))
        }
        _ => unreachable!(),
    }
}

fn not_found() -> (i64, String) {
    (-32002, "resource not found".into())
}

pub(super) async fn read(uri: &str, enabled: bool) -> RpcResult<Value> {
    if let Some(skill) = immutable(uri, enabled) {
        return Ok(json!({"contents": [skill.markdown_resource()]}));
    }
    if !enabled
        || uri
            .strip_prefix("cowboy://skills/")
            .and_then(|rest| rest.strip_suffix("/config"))
            .and_then(by_id)
            .is_none()
    {
        return Err(not_found());
    }
    let context = wiring().map_err(|_| not_found())?;
    let action = Action::AgentRead {
        code: format!("return await cowboy.skills.read({});", json!(uri)),
        language: Some("js".into()),
        format: None,
        timeout_ms: None,
    };
    let timeout = action.wait_ms();
    let reply = exchange(context, action, timeout).await;
    config_result(uri, &reply)
}

fn config_result(uri: &str, reply: &Value) -> RpcResult<Value> {
    let resource = &reply["value"];
    if reply["state"] != "ok" || resource["uri"].as_str() != Some(uri) {
        return Err(not_found());
    }
    let mime_type = resource["mimeType"].as_str().ok_or_else(not_found)?;
    let text = resource["text"].as_str().ok_or_else(not_found)?;
    Ok(
        json!({"contents":[{"uri": uri, "mimeType":mime_type, "text":text}],
        "ttlMs":0, "cacheScope":"private"}),
    )
}

#[cfg(test)]
mod tests;
