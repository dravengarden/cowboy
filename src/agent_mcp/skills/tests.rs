use super::*;
use crate::agent_mcp::{Surface, serve_io};

async fn rpc(surface: Surface, method: &str, params: Value) -> Value {
    let request = json!({"jsonrpc":"2.0","id":1,"method":method,"params":params});
    let (mut client, server) = tokio::io::duplex(32768);
    serve_io(
        std::io::Cursor::new(format!("{request}\n").into_bytes()),
        server,
        surface,
    )
    .await
    .unwrap();
    let mut bytes = Vec::new();
    use tokio::io::AsyncReadExt;
    client.read_to_end(&mut bytes).await.unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

#[tokio::test]
async fn exact_rpc_fixtures() {
    let skill = &SKILLS[0];
    let uri = format!("skill://{}/SKILL.md", skill.id);
    let enabled = Surface::from(true);
    let init = rpc(enabled.clone(), "initialize", json!({})).await;
    assert_eq!(init["result"]["capabilities"]["prompts"], json!({}));
    assert_eq!(
        init["result"]["capabilities"]["extensions"],
        json!({"io.modelcontextprotocol/skills":{}})
    );

    let list = rpc(enabled.clone(), "skills/list", json!({})).await;
    let list = &list["result"];
    blitz_protocol::profile::check("skills", "ListSkillsResult", list).unwrap();
    assert_eq!(list["ttlMs"], TTL_MS);
    assert_eq!(list["cacheScope"], "private");
    let entries = list["skills"].as_array().unwrap();
    assert_eq!(entries.len(), SKILLS.len());
    let names: Vec<_> = entries
        .iter()
        .map(|s| s["frontmatter"]["name"].as_str().unwrap())
        .collect();
    assert_eq!(
        names,
        [
            "dispatch-plan",
            "perf",
            "prepare-delegation",
            "review",
            "upgrade"
        ]
    );
    assert_eq!(
        list["_meta"]["cowboy/manifestDigest"],
        snapshot_digest(&list["skills"]).unwrap().as_str()
    );
    for entry in entries {
        let builtin = by_id(entry["frontmatter"]["name"].as_str().unwrap()).unwrap();
        let uri = format!("skill://{}/SKILL.md", builtin.id);
        assert_eq!(entry["uri"], uri);
        assert_eq!(entry["resources"][0]["digest"], builtin.digest());
        assert_eq!(entry["resources"][0]["size"], builtin.skill_md.len());

        let get = rpc(enabled.clone(), "skills/get", json!({"uri":uri})).await;
        let get = &get["result"];
        blitz_protocol::profile::check("skills", "GetSkillResult", get).unwrap();
        assert_eq!(&get["skill"], entry);
        assert_eq!(
            get["_meta"]["cowboy/manifestDigest"],
            snapshot_digest(entry).unwrap().as_str()
        );

        let read = rpc(enabled.clone(), "resources/read", json!({"uri":uri})).await;
        let read = &read["result"];
        blitz_protocol::profile::check("core", "ReadResourceResult", read).unwrap();
        assert_eq!(read["contents"][0]["uri"], uri);
        assert_eq!(read["contents"][0]["text"], builtin.skill_md);
        assert_eq!(read["cacheScope"], "private");
        assert_eq!(read["ttlMs"], TTL_MS);
    }
    let legacy_uri = skill.uri();
    let old_get = rpc(enabled.clone(), "skills/get", json!({"uri":legacy_uri})).await;
    assert_eq!(old_get["result"]["skill"]["uri"], uri);
    let old_read = rpc(enabled.clone(), "resources/read", json!({"uri":legacy_uri})).await;
    assert_eq!(old_read["result"]["contents"][0]["uri"], legacy_uri);
    assert_eq!(old_read["result"]["contents"][0]["text"], skill.skill_md);

    for (method, params, result) in [
        (
            "prompts/list",
            json!({}),
            json!({"prompts":SKILLS.iter().map(Skill::prompt_meta).collect::<Vec<_>>()}),
        ),
        (
            "prompts/get",
            json!({"name":skill.id,"arguments":{"request":"focus on auth"}}),
            skill.prompt(&json!({"request":"focus on auth"})).unwrap(),
        ),
        (
            "resources/list",
            json!({}),
            json!({"resources":[{"uri":"cowboy://sdk/v1","name":"Matrix agent SDK","mimeType":"text/typescript"}]}),
        ),
    ] {
        assert_eq!(
            rpc(enabled.clone(), method, params).await,
            json!({"jsonrpc":"2.0","id":1,"result":result})
        );
    }
    for (method, params, code, message) in [
        (
            "skills/get",
            json!({}),
            -32602,
            "invalid params: uri must be a string; use a URI from skills/list or resources/list",
        ),
        (
            "skills/get",
            json!({"uri":1}),
            -32602,
            "invalid params: uri must be a string; use a URI from skills/list or resources/list",
        ),
        (
            "skills/get",
            json!({"uri":"skill://review@000000000000/SKILL.md"}),
            -32002,
            "skill not found; use skills/list to discover a valid skill://<id>/SKILL.md URI (legacy skill://<id>@<12-hex-digest>/SKILL.md must match exactly)",
        ),
        (
            "resources/read",
            json!({"uri":"skill://review@000000000000/SKILL.md"}),
            -32002,
            "resource not found; use skills/get or skills/list for skill://<id>/SKILL.md, cowboy://skills/<id>/config for live settings, or resources/list for cowboy://sdk/v1; overflow links must still be valid",
        ),
        (
            "resources/read",
            json!({"uri":false}),
            -32602,
            "invalid params: uri must be a string; use a URI from skills/list or resources/list",
        ),
        (
            "prompts/get",
            json!({}),
            -32602,
            "invalid params: unknown prompt; discover a valid name with prompts/list",
        ),
        (
            "prompts/get",
            json!({"name":"unknown"}),
            -32602,
            "invalid params: unknown prompt; discover a valid name with prompts/list",
        ),
        (
            "prompts/get",
            json!({"name":"review","arguments":{"request":1}}),
            -32602,
            "invalid params: prompt arguments; use the argument names and types from prompts/list",
        ),
    ] {
        assert_eq!(
            rpc(enabled.clone(), method, params).await,
            json!({"jsonrpc":"2.0","id":1,"error":{"code":code,"message":message}})
        );
    }
}

#[tokio::test]
async fn disabled_surface() {
    let disabled = Surface::default();
    let init = rpc(disabled.clone(), "initialize", json!({})).await;
    assert!(init["result"]["capabilities"].get("prompts").is_none());
    assert!(init["result"]["capabilities"].get("extensions").is_none());
    for (method, result) in [
        (
            "skills/list",
            json!({"skills":[],"resultType":"complete","ttlMs":300000,"cacheScope":"private",
                "_meta":{"cowboy/manifestDigest":snapshot_digest(&json!([])).unwrap().as_str()}}),
        ),
        ("prompts/list", json!({"prompts":[]})),
    ] {
        assert_eq!(
            rpc(disabled.clone(), method, json!({})).await["result"],
            result
        );
    }
    for (method, params, code) in [
        ("skills/get", json!({"uri":SKILLS[0].uri()}), -32002),
        ("prompts/get", json!({"name":"review"}), -32602),
        ("resources/read", json!({"uri":SKILLS[0].uri()}), -32002),
        (
            "resources/read",
            json!({"uri":"cowboy://skills/review/config"}),
            -32002,
        ),
    ] {
        assert_eq!(
            rpc(disabled.clone(), method, params).await["error"]["code"],
            code
        );
    }
}

#[test]
fn config_response_validation() {
    let uri = "cowboy://skills/review/config";
    let resource = json!({"uri":uri,"mimeType":"application/json","text":"{}"});
    assert_eq!(
        config_result(uri, &json!({"state":"ok","value":resource})).unwrap(),
        json!({"contents":[resource],"ttlMs":0,"cacheScope":"private"})
    );
    for reply in [
        json!({"state":"error","error":{"code":"permission_denied"}}),
        json!({"state":"error","error":{"code":"gateway_unavailable"}}),
        json!({"state":"error","error":{"code":"unknown_method"}}),
        json!({"state":"ok","value":{"uri":uri,"mimeType":1,"text":"{}"}}),
        json!({"state":"ok","value":{"uri":uri,"mimeType":"application/json","text":{}}}),
        json!({"state":"ok","value":{"uri":"wrong","mimeType":"application/json","text":"{}"}}),
    ] {
        assert_eq!(config_result(uri, &reply), Err(not_found()));
    }
}

#[tokio::test]
async fn startup_child() {
    let Ok(mode) = std::env::var("COWBOY_TEST_SKILLS_STARTUP") else {
        return;
    };
    let surface = crate::agent_mcp::available();
    assert!(surface.enabled);
    let reply = rpc(surface.clone(), "skills/list", json!({})).await;
    assert_eq!(
        reply["result"]["skills"].as_array().unwrap().len(),
        SKILLS.len()
    );
    let uri = "cowboy://skills/review/config";
    if mode != "pending" {
        let reply = rpc(surface, "resources/read", json!({"uri":uri})).await;
        if mode == "success" {
            assert_eq!(
                reply,
                json!({"jsonrpc":"2.0","id":1,"result":{
                "contents":[{"uri":uri,"mimeType":"application/json","text":"{}"}],
                "ttlMs":0,"cacheScope":"private"}})
            );
        } else {
            assert_eq!(
                reply,
                json!({"jsonrpc":"2.0","id":1,"error":{
                "code":-32002,"message":"resource not found; use skills/get or skills/list for skill://<id>/SKILL.md, cowboy://skills/<id>/config for live settings, or resources/list for cowboy://sdk/v1; overflow links must still be valid"}})
            );
        }
    }
}

#[test]
fn startup_does_not_wait_for_gateway_or_grant() {
    use std::io::{BufRead, BufReader, Write};
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("context.json");
    let socket = dir.path().join("gateway.sock");
    let listener = std::os::unix::net::UnixListener::bind(&socket).unwrap();
    std::fs::write(
        &path,
        json!({
            "schema":1,"socket":socket,"capability":"a".repeat(64),
            "cowboy_mcp_profile":"v2_compact"
        })
        .to_string(),
    )
    .unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).unwrap();
    listener.set_nonblocking(true).unwrap();
    // A listening gateway that never replies models a pending grant;
    // removing the socket models a Controller/gateway restart.
    for mode in ["pending", "success", "older", "denied", "missing"] {
        if mode == "missing" {
            std::fs::remove_file(&socket).unwrap();
        }
        let mut child = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "agent_mcp::skills::tests::startup_child"])
            .env("COWBOY_TEST_SKILLS_STARTUP", mode)
            .env(crate::execution_protocol::CALL_CONTEXT_ENV, &path)
            .spawn()
            .unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        let mut exchanges = 0;
        loop {
            if let Some(status) = child.try_wait().unwrap() {
                assert!(status.success());
                break;
            }
            if std::time::Instant::now() >= deadline {
                child.kill().unwrap();
                child.wait().unwrap();
                panic!("static discovery waited for a live gateway");
            }
            if !matches!(mode, "pending" | "missing")
                && let Ok((mut stream, _)) = listener.accept()
            {
                stream
                    .set_read_timeout(Some(std::time::Duration::from_secs(1)))
                    .unwrap();
                let mut line = String::new();
                BufReader::new(&stream).read_line(&mut line).unwrap();
                let request: Value = serde_json::from_str(&line).unwrap();
                assert_eq!(request["action"]["kind"], "agent_read");
                assert_eq!(
                    request["action"]["code"],
                    "return await cowboy.skills.read(\"cowboy://skills/review/config\");"
                );
                let reply = match mode {
                    "success" => json!({"schema":1,"state":"ok","value":{
                        "uri":"cowboy://skills/review/config","mimeType":"application/json","text":"{}"}}),
                    "older" => {
                        json!({"schema":1,"state":"error","error":{"code":"unknown_method"}})
                    }
                    _ => json!({"schema":1,"state":"error","error":{"code":"permission_denied"}}),
                };
                writeln!(stream, "{reply}").unwrap();
                exchanges += 1;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert_eq!(
            exchanges,
            usize::from(!matches!(mode, "pending" | "missing"))
        );
    }
}
