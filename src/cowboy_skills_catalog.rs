//! The immutable built-in MCP Skills catalog. No preferences, I/O or authority
//! in this module: both discovery and the store's encoded-load validation use
//! these exact bytes. Live configuration is a separate resource.
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};

pub const TTL_MS: u64 = 300_000;
pub const MAX_LOAD_BYTES: usize = 14_336;

#[derive(Clone, Copy, Debug)]
pub struct Skill {
    pub id: &'static str,
    pub description: &'static str,
    pub config_group: &'static str,
    pub skill_md: &'static str,
}

pub const SKILLS: &[Skill] = &[
    Skill {
        id: "review",
        description: "Scoped code review, design review, or read-only analysis with Matrix.",
        config_group: "review",
        skill_md: include_str!("cowboy_skills_catalog/review/SKILL.md"),
    },
    Skill {
        id: "prepare-delegation",
        description: "Prepare a decision-complete, orthogonal delegation plan.",
        config_group: "delegation",
        skill_md: include_str!("cowboy_skills_catalog/prepare-delegation/SKILL.md"),
    },
    Skill {
        id: "dispatch-plan",
        description: "Execute an approved plan with durable isolated Matrix delegation.",
        config_group: "delegation",
        skill_md: include_str!("cowboy_skills_catalog/dispatch-plan/SKILL.md"),
    },
    Skill {
        id: "perf",
        description: "Diagnose and fix Matrix performance regressions with measured evidence.",
        config_group: "perf",
        skill_md: include_str!("cowboy_skills_catalog/perf/SKILL.md"),
    },
    Skill {
        id: "upgrade",
        description: "Audit, publish, converge, and roll out Matrix plugins, runtimes, and core components.",
        config_group: "upgrade",
        skill_md: include_str!("cowboy_skills_catalog/upgrade/SKILL.md"),
    },
];

impl Skill {
    pub fn digest(&self) -> String {
        format!("sha256:{:x}", Sha256::digest(self.skill_md.as_bytes()))
    }

    pub fn uri(&self) -> String {
        format!("skill://{}@{}/SKILL.md", self.id, &self.digest()[7..19])
    }

    pub fn slash_command(&self) -> String {
        format!("/matrix:{}", self.id)
    }

    /// SEP-2640 beta descriptor (the same shape on the Machine and Controller).
    pub fn metadata(&self) -> Value {
        json!({
            "uri": self.uri(),
            "frontmatter": {"name": self.id, "description": self.description},
            "resources": [{"uri": self.uri(), "digest": self.digest(), "size": self.skill_md.len()}],
        })
    }

    pub fn markdown_resource(&self) -> Value {
        json!({"uri":self.uri(), "mimeType":"text/markdown", "text":self.skill_md})
    }

    /// Human editor directory includes the immutable body and display metadata.
    pub fn directory_entry(&self) -> Value {
        json!({
            "id":self.id, "description":self.description, "slash_command":self.slash_command(),
            "legacy_slash_commands":[format!("/cowboy:{}", self.id)],
            "config_group":self.config_group, "uri":self.uri(), "digest":self.digest(),
            "skill_md":self.skill_md,
        })
    }

    pub fn prompt_meta(&self) -> Value {
        json!({
            "name":self.id, "description":self.description,
            "arguments":[{"name":"request","description":"Explicit instructions (always override skill defaults)","required":false}],
        })
    }

    pub fn prompt(&self, args: &Value) -> Result<Value, &'static str> {
        let request = match args {
            Value::Null => "",
            Value::Object(map) if map.is_empty() => "",
            Value::Object(map) if map.len() == 1 => map
                .get("request")
                .and_then(Value::as_str)
                .ok_or("invalid_argument")?,
            _ => return Err("invalid_argument"),
        };
        let mut text = format!(
            "Use Matrix MCP skill \"{}\" (call matrix_read({{code:'return await matrix.skills.load(\"{}\")'}}) once and follow its instructions; my explicit requirements below always override defaults).",
            self.id, self.id
        );
        if !request.is_empty() {
            text.push_str("\n\n");
            text.push_str(request);
        }
        let response = json!({"description":self.description,
            "messages":[{"role":"user","content":{"type":"text","text":text}}]});
        fits_load_budget(&response)
            .then_some(response)
            .ok_or("invalid_argument")
    }

    /// The precise JSON response validated on write and returned by skills.load.
    pub fn load(&self, revision: i64, migrated: bool, config: &Value) -> Value {
        json!({
            "id":self.id, "slash_command":self.slash_command(),
            "legacy_slash_commands":[format!("/cowboy:{}", self.id)], "uri":self.uri(), "digest":self.digest(),
            "skill_md":self.skill_md, "config_group":self.config_group, "config_revision":revision,
            "migrated":migrated, "routing_source":routing_source(self.config_group, migrated), "config":config,
        })
    }
}

pub fn get(id_or_uri: &str) -> Option<&'static Skill> {
    SKILLS.iter().find(|skill| {
        id_or_uri == skill.id
            || id_or_uri == format!("skill://{}/SKILL.md", skill.id)
            || id_or_uri == skill.uri()
    })
}

pub fn by_id(id: &str) -> Option<&'static Skill> {
    SKILLS.iter().find(|skill| skill.id == id)
}

pub fn list() -> Value {
    json!({"skills":SKILLS.iter().map(Skill::metadata).collect::<Vec<_>>(),
        "prompts":SKILLS.iter().map(Skill::prompt_meta).collect::<Vec<_>>(),
        "ttlMs":TTL_MS, "cacheScope":"private"})
}

pub fn routing_source(group: &str, migrated: bool) -> &'static str {
    if group == "review" && !migrated {
        "legacy_tools"
    } else {
        "skills"
    }
}

pub fn fits_load_budget(value: &Value) -> bool {
    serde_json::to_vec(value).is_ok_and(|bytes| bytes.len() <= MAX_LOAD_BYTES)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn static_digests_and_resource_identity_are_exact() {
        assert_eq!(SKILLS.len(), 5);
        for skill in SKILLS {
            let digest = skill.digest();
            for entry in [skill.directory_entry(), skill.load(0, true, &json!({}))] {
                assert_eq!(entry["slash_command"], format!("/matrix:{}", skill.id));
                assert_eq!(
                    entry["legacy_slash_commands"],
                    json!([format!("/cowboy:{}", skill.id)])
                );
            }
            assert_eq!(digest.len(), 71);
            assert_eq!(skill.metadata()["resources"][0]["digest"], digest);
            assert_eq!(
                skill.metadata()["resources"][0]["size"],
                skill.skill_md.len()
            );
            assert_eq!(get(&skill.uri()).unwrap().id, skill.id);
            assert_eq!(
                get(&format!("skill://{}/SKILL.md", skill.id))
                    .unwrap()
                    .uri(),
                skill.uri()
            );
            assert!(get(&format!("skill://{}@000000000000/SKILL.md", skill.id)).is_none());
            assert!(skill.skill_md.starts_with(&format!(
                "---\nname: {}\ndescription: {}\n",
                skill.id, skill.description
            )));
            assert!(fits_load_budget(&skill.load(i64::MAX, true, &json!({}))));
        }
        assert!(get("skill://../../etc/passwd").is_none());
    }

    #[test]
    fn analytical_skills_fit_their_raw_and_encoded_load_budgets() {
        // The immutable default configurations returned by skills.load.
        // Test at the largest revision, including the actual metadata wrapper.
        for (id, raw_limit, config) in [
            (
                "perf",
                4096,
                json!({"default_window":"24h","default_surface":"all","include_lab_checks":true}),
            ),
            (
                "upgrade",
                5632,
                json!({"default_mode":"dry_run_first","canary_strategy":"controller_host_first_then_registry","preserve_busy_workers":true,"include_session_drift":true}),
            ),
        ] {
            let skill = by_id(id).unwrap();
            let load = skill.load(i64::MAX, true, &config);
            let bytes = serde_json::to_vec(&load).unwrap().len();
            println!("{id}: raw={} encoded={bytes}", skill.skill_md.len());
            assert!(skill.skill_md.len() <= raw_limit);
            assert!(bytes <= MAX_LOAD_BYTES);
            assert!(fits_load_budget(&load));
        }
    }

    #[test]
    fn prompts_use_a_single_load_and_preserve_an_explicit_request() {
        let review = by_id("review").unwrap();
        let prompt = review
            .prompt(&json!({"request":"Check the data model."}))
            .unwrap();
        let text = prompt["messages"][0]["content"]["text"].as_str().unwrap();
        assert!(text.contains("matrix.skills.load(\"review\")"));
        assert!(text.ends_with("\n\nCheck the data model."));
        assert!(review.prompt(&json!({"request":true})).is_err());
        assert!(review.prompt(&json!({"unknown":"x"})).is_err());
    }
}
