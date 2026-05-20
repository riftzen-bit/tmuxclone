use serde::Serialize;

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("database error: {0}")]
    Db(#[from] sqlx::Error),
    #[error("migration error: {0}")]
    Migrate(#[from] sqlx::migrate::MigrateError),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("pty error: {0}")]
    Pty(String),
    #[error("not found: {0}")]
    NotFound(String),
    #[error("config error: {0}")]
    Config(String),
    #[error("ai provider error: {0}")]
    Ai(String),
    #[error("mcp error: {0}")]
    Mcp(String),
    #[error("internal: {0}")]
    Internal(String),
}

impl From<reqwest::Error> for AppError {
    fn from(e: reqwest::Error) -> Self {
        AppError::Ai(e.to_string())
    }
}

#[derive(Serialize)]
struct SerError<'a> {
    kind: &'a str,
    message: String,
}

impl Serialize for AppError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let kind = match self {
            AppError::Db(_) | AppError::Migrate(_) => "db",
            AppError::Io(_) => "io",
            AppError::Pty(_) => "pty",
            AppError::NotFound(_) => "not_found",
            AppError::Config(_) => "config",
            AppError::Ai(_) => "ai",
            AppError::Mcp(_) => "mcp",
            AppError::Internal(_) => "internal",
        };
        SerError {
            kind,
            message: self.to_string(),
        }
        .serialize(s)
    }
}

impl From<anyhow::Error> for AppError {
    fn from(e: anyhow::Error) -> Self {
        AppError::Internal(e.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
