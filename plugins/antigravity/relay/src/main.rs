//! Native static counterpart of Antigravity's `facade-relay.mjs` and `hook.mjs`.
//!
//! - `cowboy-agy-relay relay <socket> <channel> [--canary-trace-file <f>] [--canary-nonce <n>]`
//!   relays stdio <-> the proxy's unit-private Unix socket in a few pages instead
//!   of a per-session / per-subagent V8 heap.
//! - `cowboy-agy-relay hook` (or invoked via argv[0] basename `agy-hook`) runs
//!   the fail-closed `PreToolUse` gate without Node cold-start latency.

mod hook;
mod relay;

use std::path::Path;
use std::process::exit;

fn invoked_as_hook(argv0: Option<&str>) -> bool {
    argv0
        .and_then(|value| Path::new(value).file_name())
        .and_then(|name| name.to_str())
        == Some("agy-hook")
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if invoked_as_hook(args.first().map(String::as_str)) && args.len() == 1 {
        exit(hook::run());
    }
    match args.get(1).map(String::as_str) {
        Some("--version") if args.len() == 2 => {
            println!("cowboy-agy-relay {}", env!("CARGO_PKG_VERSION"));
        }
        Some("hook") if args.len() == 2 => exit(hook::run()),
        Some("relay") => exit(relay::run(&args[2..])),
        _ => {
            eprintln!(
                "usage: cowboy-agy-relay --version | hook | relay <socket> <channel> [--canary-trace-file <file>] [--canary-nonce <nonce>]"
            );
            exit(2);
        }
    }
}
