use ftw_ipc::inbox::{
    DiscoveryResolution, DiscoverySubmission, DiscoveryTarget, ExternalSent, InboxQuery,
};
use schemars::generate::SchemaSettings;
use std::{env, process::ExitCode};

fn main() -> ExitCode {
    let generator = SchemaSettings::draft07().into_generator();
    let value = match env::args().nth(1).as_deref() {
        Some("query") => generator.into_root_schema_for::<InboxQuery>(),
        Some("target") => generator.into_root_schema_for::<DiscoveryTarget>(),
        Some("submission") => generator.into_root_schema_for::<DiscoverySubmission>(),
        Some("resolution") => generator.into_root_schema_for::<DiscoveryResolution>(),
        Some("external") => generator.into_root_schema_for::<ExternalSent>(),
        _ => {
            eprintln!("usage: inbox_schema <query|target|submission|resolution|external>");
            return ExitCode::from(2);
        }
    };
    println!(
        "{}",
        serde_json::to_string_pretty(&value).expect("serialize inbox schema")
    );
    ExitCode::SUCCESS
}
