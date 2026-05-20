use serde::Serialize;
use uuid::Uuid;

pub const PTY_OUTPUT: &str = "pty://output";
pub const PTY_EXIT: &str = "pty://exit";
pub const PTY_ERROR: &str = "pty://error";

#[derive(Serialize, Clone)]
pub struct PtyOutputPayload {
    pub id: Uuid,
    pub pane_id: Option<String>,
    pub data: String,
}

#[derive(Serialize, Clone)]
pub struct PtyExitPayload {
    pub id: Uuid,
    pub pane_id: Option<String>,
    pub exit_code: Option<i32>,
}

#[derive(Serialize, Clone)]
pub struct PtyErrorPayload {
    pub id: Uuid,
    pub pane_id: Option<String>,
    pub message: String,
}
