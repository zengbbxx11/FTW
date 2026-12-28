use crate::{crm, mail::MailService, storage, CoreError};
use ftw_ipc::{
    diagnostics::Log, display_path, read_frame, write_frame, Health, Operation, PipeEndpoint,
    Profile, Request, Response, PROTOCOL_VERSION,
};
use sqlx::SqlitePool;
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Write},
    os::windows::fs::OpenOptionsExt,
    process,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::{io::AsyncReadExt, net::windows::named_pipe::NamedPipeServer};

const IDLE_LIMIT: Duration = Duration::from_secs(300);
const REQUEST_LIMIT: Duration = Duration::from_secs(10);
const ERROR_SHARING_VIOLATION: i32 = 32;
const ERROR_PIPE_NOT_CONNECTED: i32 = 233;

pub async fn serve(profile: Profile, diagnostics: &Log, idle_exit: bool) -> Result<(), CoreError> {
    let _lock = lock_data(&profile)?;
    let log_dir = profile.root.join("logs");
    let _ = fs::create_dir_all(&log_dir);
    let old_path = log_dir.join("core.log");
    if fs::metadata(&old_path).is_ok_and(|info| info.len() >= 256 * 1024) {
        let previous = log_dir.join("core.previous.log");
        let _ = fs::remove_file(&previous);
        let _ = fs::rename(&old_path, previous);
    }
    let mut log = OpenOptions::new()
        .create(true)
        .append(true)
        .open(old_path)
        .ok();

    let result = run(&profile, &mut log, diagnostics, idle_exit).await;
    if let Err(error) = &result {
        log_event(
            &mut log,
            &format!("stopped with error: {}", error.diagnostic_code()),
        );
    }
    result
}

fn lock_data(profile: &Profile) -> Result<File, CoreError> {
    OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .share_mode(0)
        .open(profile.data.join("core.lock"))
        .map_err(|error| {
            if error.raw_os_error() == Some(ERROR_SHARING_VIOLATION) {
                return CoreError::AlreadyRunning;
            }
            CoreError::Io("data_unavailable", error)
        })
}

async fn run(
    profile: &Profile,
    log: &mut Option<File>,
    diagnostics: &Log,
    idle_exit: bool,
) -> Result<(), CoreError> {
    let database = storage::open(&profile.data, &profile.root).await?;
    let endpoint = PipeEndpoint::for_data_directory(&profile.data)
        .map_err(|error| CoreError::Io("pipe_unavailable", error))?;
    let mut pipe = endpoint
        .listen()
        .map_err(|error| CoreError::Io("pipe_unavailable", error))?;

    let schema = storage::schema_version(&database).await?;
    log_event(log, &format!("ready schema_version={schema}"));

    let mail = MailService::new(database.clone())
        .await?
        .with_send_ledger(&profile.data)
        .await
        .with_diagnostics(diagnostics.clone());
    diagnostics.ready(schema);
    let worker = mail.start_worker();
    let backfill = mail.start_reference_backfill();
    let result = run_requests(&mut pipe, &database, &mail, profile, diagnostics, idle_exit).await;
    backfill.abort();
    let _ = backfill.await;
    worker.abort();
    let _ = worker.await;
    drop(pipe);
    database.close().await;
    let _update_guards = result?;
    log_event(log, "stopped");
    diagnostics.event("process", "stopped");
    Ok(())
}

async fn run_requests(
    pipe: &mut NamedPipeServer,
    database: &SqlitePool,
    mail: &MailService,
    profile: &Profile,
    diagnostics: &Log,
    idle_exit: bool,
) -> Result<Option<Vec<tokio::sync::OwnedMutexGuard<()>>>, CoreError> {
    let shutdown = tokio::signal::ctrl_c();
    tokio::pin!(shutdown);

    loop {
        let idle = tokio::time::sleep(IDLE_LIMIT);
        tokio::select! {
            signal = &mut shutdown => {
                signal.map_err(|error| CoreError::Io("shutdown_unavailable", error))?;
                return Ok(None);
            },
            () = idle, if idle_exit => {
                if let Some(guards) = mail.try_pause_for_update() { return Ok(Some(guards)); }
                continue;
            },
            client = pipe.connect() => client.map_err(|error| CoreError::Io("pipe_unavailable", error))?,
        }

        // Request dispatch includes large CRM/Agent futures; keep them off the Windows thread stack.
        tokio::select! {
            signal = &mut shutdown => {
                signal.map_err(|error| CoreError::Io("shutdown_unavailable", error))?;
                return Ok(None);
            },
            result = tokio::time::timeout(REQUEST_LIMIT, Box::pin(respond(pipe, database, mail, profile, diagnostics))) => {
                match result {
                    Err(_) => diagnostics.event("ipc", "request_timeout"),
                    Ok(Ok(Some(guards))) => return Ok(Some(guards)),
                    Ok(Err(error)) if error.raw_os_error() != Some(ERROR_PIPE_NOT_CONNECTED)
                        && error.kind() != io::ErrorKind::UnexpectedEof => diagnostics.event("ipc", "exchange_failed"),
                    _ => {}
                }
            }
        }

        match pipe.disconnect() {
            Ok(()) => {}
            Err(error) if error.raw_os_error() == Some(ERROR_PIPE_NOT_CONNECTED) => {}
            Err(error) => return Err(CoreError::Io("pipe_unavailable", error)),
        }
    }
}

// The local pipe also serves MCP and legacy clients. A caller-supplied HWND alone
// cannot identify an approval originating in the installed desktop.
fn workbench_window(pipe: &NamedPipeServer, owner: isize) -> bool {
    use std::{
        ffi::OsString,
        os::windows::{ffi::OsStringExt, io::AsRawHandle},
        path::PathBuf,
    };
    use windows_sys::Win32::{
        Foundation::CloseHandle,
        System::{
            Pipes::GetNamedPipeClientProcessId,
            Threading::{
                OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
            },
        },
        UI::WindowsAndMessaging::GetWindowThreadProcessId,
    };
    let mut client = 0;
    let mut window = 0;
    // The pipe is borrowed for the entire check. Both output pointers are local.
    if owner == 0
        || unsafe { GetNamedPipeClientProcessId(pipe.as_raw_handle(), &mut client) } == 0
        || unsafe { GetWindowThreadProcessId(owner as _, &mut window) } == 0
        || window != client
    {
        return false;
    }
    let Ok(exe) = std::env::current_exe() else {
        return false;
    };
    let mut path = vec![0u16; 32768];
    let mut length = path.len() as u32;
    let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, client) };
    if process.is_null() {
        return false;
    }
    let found = unsafe { QueryFullProcessImageNameW(process, 0, path.as_mut_ptr(), &mut length) };
    unsafe {
        CloseHandle(process);
    }
    if found == 0 {
        return false;
    }
    let caller = PathBuf::from(OsString::from_wide(&path[..length as usize]));
    matches!((caller.canonicalize(), exe.with_file_name("workbench.exe").canonicalize()),
        (Ok(actual), Ok(expected)) if actual == expected)
}

async fn respond(
    pipe: &mut NamedPipeServer,
    database: &SqlitePool,
    mail: &MailService,
    profile: &Profile,
    diagnostics: &Log,
) -> io::Result<Option<Vec<tokio::sync::OwnedMutexGuard<()>>>> {
    let mut group = "ipc";
    let mut update_guards = None;
    let response = match read_frame::<Request>(pipe).await {
        Ok(request) if request.version == PROTOCOL_VERSION => {
            group = request.operation.diagnostic_group();
            match request.operation {
                Operation::Health => match storage::schema_version(database).await {
                    Ok(schema_version) => Response::Ready {
                        health: Health {
                            core_version: env!("CARGO_PKG_VERSION").to_owned(),
                            schema_version,
                            storage_mode: profile.mode,
                            data_root: display_path(&profile.data),
                            process_id: process::id(),
                        },
                    },
                    Err(_) => error_response("database_unavailable"),
                },
                Operation::Changes => match storage::changes(database).await {
                    Ok(versions) => Response::Changes { versions },
                    Err(_) => error_response("database_unavailable"),
                },
                Operation::PrepareUpdate => {
                    update_guards = mail.try_pause_for_update();
                    if update_guards.is_some() {
                        Response::UpdateReady
                    } else {
                        error_response("update_mail_busy")
                    }
                }
                Operation::Crm(command) => {
                    crm::dispatch(database, *command, crm::Actor::DESKTOP).await
                }
                Operation::Mail(command) => mail.desktop(*command, 0).await,
                Operation::DesktopMail { owner, command } => {
                    if matches!(*command, ftw_ipc::mail::Command::ApproveReviewed { .. })
                        && !workbench_window(pipe, owner)
                    {
                        error_response("mail_workbench_required")
                    } else {
                        mail.desktop(*command, owner).await
                    }
                }
                Operation::Agent(command) => mail.local_agent_session(*command).await,
                Operation::AgentInbox(command) => mail.local_agent_inbox(*command).await,
                Operation::AgentCrm(command) => mail.local_collaborate_crm(*command).await,
                Operation::RegisteredAgentMail { token, command } => {
                    mail.agent_session(&token.0, *command).await
                }
                Operation::Inbox(command) => mail.inbox(*command).await,
                Operation::RegisteredAgentInbox { token, command } => {
                    mail.inbox_session(&token.0, *command).await
                }
                Operation::RegisteredAgentCrm { token, command } => {
                    mail.collaborate_crm(&token.0, *command).await
                }
                Operation::AgentCollaboration { token, command } => {
                    mail.collaborate(&token.0, *command).await
                }
                Operation::LocalAgentCollaboration(command) => {
                    mail.local_collaborate(*command).await
                }
                Operation::Data(command) => {
                    crate::data::dispatch(database, mail, profile, *command).await
                }
            }
        }
        Ok(_) => error_response("unsupported_protocol_version"),
        Err(error) if error.kind() == io::ErrorKind::InvalidData => {
            error_response("invalid_request")
        }
        Err(error) => return Err(error),
    };

    if let Response::Error { code, .. } = &response {
        diagnostics.event(group, code);
    }

    write_frame(pipe, &response).await?;
    // DisconnectNamedPipe can discard unread bytes. Wait until the client has the response.
    let _ = tokio::time::timeout(Duration::from_millis(400), pipe.read_u8()).await;
    Ok(update_guards)
}

fn error_response(code: &str) -> Response {
    Response::Error {
        code: code.into(),
        detail: None,
    }
}

fn log_event(file: &mut Option<File>, event: &str) {
    let Some(file) = file else {
        return;
    };
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let _ = writeln!(file, "unix_ms={timestamp} pid={} {event}", process::id());
}
