use ftw_ipc::{read_frame, write_frame, Operation, Request, PROTOCOL_VERSION};
use std::io;
use tokio::io::{duplex, AsyncWriteExt};

#[tokio::test]
async fn health_request_round_trips() {
    let (mut writer, mut reader) = duplex(256);
    let request = Request {
        version: PROTOCOL_VERSION,
        operation: Operation::Health,
    };
    write_frame(&mut writer, &request).await.unwrap();
    let incoming = read_frame::<Request>(&mut reader).await.unwrap();
    assert_eq!(incoming.version, PROTOCOL_VERSION);
    assert!(matches!(incoming.operation, Operation::Health));
}

#[tokio::test]
async fn oversized_frame_is_rejected_before_reading_a_body() {
    let (mut writer, mut reader) = duplex(16);
    writer.write_u32_le(u32::MAX).await.unwrap();
    let error = read_frame::<Request>(&mut reader).await.unwrap_err();
    assert_eq!(error.kind(), io::ErrorKind::InvalidData);
}

#[test]
fn status_color_commands_keep_the_existing_wire_format() {
    use ftw_ipc::crm::Command;
    use serde_json::json;

    assert_eq!(
        serde_json::to_value(Command::GetStatusColors).unwrap(),
        json!({"action": "get_status_colors"})
    );
    let old: Command = serde_json::from_value(
        json!({"action": "save_status_colors", "colors": {"level.A": "#123456"}}),
    )
    .unwrap();
    assert!(
        matches!(old, Command::SaveStatusColors { colors } if colors.get("level.A").map(String::as_str) == Some("#123456"))
    );
    let update: Command = serde_json::from_value(
        json!({"action": "update_status_color", "key": "level.A", "color": "#abcdef"}),
    )
    .unwrap();
    assert!(
        matches!(update, Command::UpdateStatusColor { key, color: Some(color) } if key == "level.A" && color == "#abcdef")
    );
    let reset: Command = serde_json::from_value(
        json!({"action": "update_status_color", "key": "level.A", "color": null}),
    )
    .unwrap();
    assert!(matches!(reset, Command::UpdateStatusColor { key, color: None } if key == "level.A"));
}
