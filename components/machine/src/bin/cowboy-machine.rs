#[cfg(all(not(target_env = "msvc"), not(target_family = "wasm")))]
#[global_allocator]
static GLOBAL_ALLOCATOR: cowboy::Jemalloc = cowboy::Jemalloc;

fn main() -> anyhow::Result<()> {
    // Dispatch internal background-command helpers BEFORE creating a Tokio
    // runtime so `__bg-init` executes 100% single-threaded before `unshare`/`fork`.
    let args: Vec<std::ffi::OsString> = std::env::args_os().collect();
    if let Some(sub) = args.get(1).and_then(|s| s.to_str()) {
        if sub == cowboy_machine::background_commands::init::BG_INIT_SUBCOMMAND {
            let code = cowboy_machine::background_commands::init::run_from_args(&args[2..]);
            std::process::exit(code);
        }
        if sub == cowboy_machine::background_commands::runner::BG_RUNNER_SUBCOMMAND {
            let code = cowboy_machine::background_commands::runner::run_from_args(&args[2..]);
            std::process::exit(code);
        }
    }
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?;
    runtime.block_on(cowboy_machine::machine_cli::run("cowboy-machine"))
}
