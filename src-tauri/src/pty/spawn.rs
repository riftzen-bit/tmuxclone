use parking_lot::Mutex;
use portable_pty::{CommandBuilder, NativePtySystem, PtySize, PtySystem};
use serde::Deserialize;
use std::io::Read;
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::events::{
    PtyErrorPayload, PtyExitPayload, PtyOutputPayload, PTY_ERROR, PTY_EXIT, PTY_OUTPUT,
};
use crate::pty::shell::default_shell;
use crate::pty::{PtyHandle, PtyRegistry};

const FLUSH_BYTES: usize = 16 * 1024;
const FLUSH_INTERVAL: Duration = Duration::from_millis(8);

#[derive(Debug, Deserialize)]
pub struct SpawnPtyRequest {
    pub cwd: String,
    pub command: Option<String>,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: Vec<(String, String)>,
    pub cols: u16,
    pub rows: u16,
    #[serde(default)]
    pub pane_id: Option<String>,
}

pub fn spawn_pty(
    req: SpawnPtyRequest,
    app: AppHandle,
    registry: Arc<PtyRegistry>,
) -> AppResult<Uuid> {
    let pty_system = NativePtySystem::default();
    let pair = pty_system
        .openpty(PtySize {
            rows: req.rows.max(1),
            cols: req.cols.max(1),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| AppError::Pty(format!("openpty: {e}")))?;

    let (program, default_args) = match req.command {
        Some(c) if !c.trim().is_empty() => (c, Vec::new()),
        _ => default_shell(),
    };

    let mut cmd = CommandBuilder::new(&program);
    if !default_args.is_empty() && req.args.is_empty() {
        for a in default_args {
            cmd.arg(a);
        }
    } else {
        for a in &req.args {
            cmd.arg(a);
        }
    }
    cmd.cwd(&req.cwd);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    for (k, v) in &req.env {
        cmd.env(k, v);
    }

    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| AppError::Pty(format!("spawn: {e}")))?;
    drop(pair.slave);

    // ChildKiller is cloned so kill_pty can signal the process without
    // contending for the child mutex that the wait thread holds.
    let killer = child.clone_killer();

    let reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| AppError::Pty(format!("clone reader: {e}")))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|e| AppError::Pty(format!("take writer: {e}")))?;

    let id = Uuid::new_v4();
    let pane_id = req.pane_id.clone();
    let handle = Arc::new(PtyHandle {
        master: Mutex::new(pair.master),
        writer: Mutex::new(writer),
        child: Mutex::new(child),
        killer: Mutex::new(killer),
    });
    registry.insert(id, Arc::clone(&handle));

    // If either thread fails to spawn, roll back the registry insert and
    // return an error to the frontend — otherwise the pane would hang with
    // no output and no exit signal.
    if let Err(e) = spawn_reader_thread(id, pane_id.clone(), reader, app.clone()) {
        registry.remove(id);
        return Err(AppError::Pty(format!("spawn reader thread: {e}")));
    }
    if let Err(e) = spawn_wait_thread(id, pane_id, Arc::clone(&handle), Arc::clone(&registry), app)
    {
        // The child was already spawned; with no wait thread to reap it,
        // kill it here so the rollback doesn't leak an orphan process.
        let _ = handle.killer.lock().kill();
        registry.remove(id);
        return Err(AppError::Pty(format!("spawn wait thread: {e}")));
    }

    Ok(id)
}

fn spawn_reader_thread(
    id: Uuid,
    pane_id: Option<String>,
    mut reader: Box<dyn Read + Send>,
    app: AppHandle,
) -> std::io::Result<()> {
    // The blocking read is isolated in its own thread that forwards chunks
    // over a channel. The flush loop drives `recv_timeout` on a wall-clock
    // deadline, so accumulated output is delivered even when the child
    // writes a short burst and then goes idle waiting for input.
    let (tx, rx) = mpsc::channel::<Result<Vec<u8>, String>>();

    std::thread::Builder::new()
        .name(format!("pty-read-{id}"))
        .spawn(move || {
            let mut buf = [0u8; 4096];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break, // EOF: dropping tx disconnects the channel.
                    Ok(n) => {
                        if tx.send(Ok(buf[..n].to_vec())).is_err() {
                            break;
                        }
                    }
                    Err(e) => {
                        let _ = tx.send(Err(e.to_string()));
                        break;
                    }
                }
            }
        })?;

    std::thread::Builder::new()
        .name(format!("pty-reader-{id}"))
        .spawn(move || {
            let mut leftover: Vec<u8> = Vec::new();
            let mut pending: Vec<u8> = Vec::with_capacity(FLUSH_BYTES * 2);

            let flush = |app: &AppHandle, pending: &mut Vec<u8>, pane_id: &Option<String>| {
                if pending.is_empty() {
                    return;
                }
                let s = String::from_utf8_lossy(pending).into_owned();
                pending.clear();
                let _ = app.emit(
                    PTY_OUTPUT,
                    PtyOutputPayload {
                        id,
                        pane_id: pane_id.clone(),
                        data: s,
                    },
                );
            };

            loop {
                match rx.recv_timeout(FLUSH_INTERVAL) {
                    Ok(Ok(chunk)) => {
                        leftover.extend_from_slice(&chunk);
                        let split = last_utf8_boundary(&leftover);
                        pending.extend_from_slice(&leftover[..split]);
                        leftover.drain(..split);

                        if pending.len() >= FLUSH_BYTES {
                            flush(&app, &mut pending, &pane_id);
                        }
                    }
                    Ok(Err(message)) => {
                        flush(&app, &mut pending, &pane_id);
                        let _ = app.emit(
                            PTY_ERROR,
                            PtyErrorPayload {
                                id,
                                pane_id: pane_id.clone(),
                                message,
                            },
                        );
                        break;
                    }
                    Err(RecvTimeoutError::Timeout) => {
                        flush(&app, &mut pending, &pane_id);
                    }
                    Err(RecvTimeoutError::Disconnected) => {
                        flush(&app, &mut pending, &pane_id);
                        break;
                    }
                }
            }
        })
        .map(|_| ())
}

fn spawn_wait_thread(
    id: Uuid,
    pane_id: Option<String>,
    handle: Arc<PtyHandle>,
    registry: Arc<PtyRegistry>,
    app: AppHandle,
) -> std::io::Result<()> {
    std::thread::Builder::new()
        .name(format!("pty-wait-{id}"))
        .spawn(move || {
            let exit_status = {
                let mut child = handle.child.lock();
                child.wait().ok()
            };
            let exit_code = exit_status.map(|s| s.exit_code() as i32);
            let _ = app.emit(
                PTY_EXIT,
                PtyExitPayload {
                    id,
                    pane_id,
                    exit_code,
                },
            );
            registry.remove(id);
        })
        .map(|_| ())
}

fn last_utf8_boundary(buf: &[u8]) -> usize {
    let len = buf.len();
    if len == 0 {
        return 0;
    }
    let start = len.saturating_sub(4);
    for i in (start..len).rev() {
        let b = buf[i];
        if b & 0b1100_0000 != 0b1000_0000 {
            let expected = if b & 0b1000_0000 == 0 {
                1
            } else if b & 0b1110_0000 == 0b1100_0000 {
                2
            } else if b & 0b1111_0000 == 0b1110_0000 {
                3
            } else if b & 0b1111_1000 == 0b1111_0000 {
                4
            } else {
                1
            };
            if i + expected <= len {
                return len;
            } else {
                return i;
            }
        }
    }
    len
}
