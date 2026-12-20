use std::{
    env,
    fs::File,
    io::{self, Read},
    process::ExitCode,
};
use trialframe::{score_json, MAX_BYTES};

fn run() -> Result<bool, String> {
    let args: Vec<_> = env::args().skip(1).collect();
    let usage = "Usage: trialframe <suite.json|-> [--check]";
    if args.len() == 1 && matches!(args[0].as_str(), "--help" | "-h") {
        println!("{usage}");
        return Ok(true);
    }
    if args.is_empty() || args.len() > 2 || (args.len() == 2 && args[1] != "--check") {
        return Err(usage.into());
    }
    let input: Box<dyn Read> = if args[0] == "-" {
        Box::new(io::stdin())
    } else {
        Box::new(File::open(&args[0]).map_err(|e| e.to_string())?)
    };
    let mut buf = Vec::new();
    input
        .take(MAX_BYTES as u64 + 1)
        .read_to_end(&mut buf)
        .map_err(|e| e.to_string())?;
    let report = score_json(&buf)?;
    serde_json::to_writer_pretty(io::stdout().lock(), &report).map_err(|e| e.to_string())?;
    println!();
    Ok(args.len() == 1 || report.blockers.is_empty())
}

fn main() -> ExitCode {
    match run() {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::from(2),
        Err(e) => {
            eprintln!("trialframe: {e}");
            ExitCode::FAILURE
        }
    }
}
