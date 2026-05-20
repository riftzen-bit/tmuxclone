use serde::{Deserialize, Serialize};
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

use crate::ai::provider::ContentBlock;
use crate::error::{AppError, AppResult};

/// Alias used by the public Tauri command surface so the frontend-facing type
/// name is explicit. Internally `Conversation` is the canonical name.
pub type AIConversation = Conversation;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Conversation {
    pub id: String,
    pub project_id: Option<String>,
    pub title: String,
    pub provider_id: String,
    pub model: String,
    pub system_prompt: Option<String>,
    pub role_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Message {
    pub id: i64,
    pub conversation_id: String,
    pub role: String,
    pub content: Vec<ContentBlock>,
    pub tokens_in: Option<i64>,
    pub tokens_out: Option<i64>,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct NewConversation {
    pub project_id: Option<String>,
    pub title: Option<String>,
    pub provider_id: String,
    pub model: String,
    pub system_prompt: Option<String>,
    pub role_id: Option<String>,
}

fn row_to_conversation(r: &sqlx::sqlite::SqliteRow) -> Conversation {
    Conversation {
        id: r.get("id"),
        project_id: r.get("project_id"),
        title: r.get("title"),
        provider_id: r.get("provider_id"),
        model: r.get("model"),
        system_prompt: r.get("system_prompt"),
        role_id: r.get("role_id"),
        created_at: r.get("created_at"),
        updated_at: r.get("updated_at"),
    }
}

pub async fn list_conversations(db: &SqlitePool, project_id: &str) -> AppResult<Vec<Conversation>> {
    let rows = sqlx::query(
        "SELECT id, project_id, title, provider_id, model, system_prompt, role_id,
                created_at, updated_at
         FROM ai_conversations WHERE project_id = ?
         ORDER BY updated_at DESC",
    )
    .bind(project_id)
    .fetch_all(db)
    .await?;
    Ok(rows.iter().map(row_to_conversation).collect())
}

pub async fn get_conversation(db: &SqlitePool, id: &str) -> AppResult<Conversation> {
    let row = sqlx::query(
        "SELECT id, project_id, title, provider_id, model, system_prompt, role_id,
                created_at, updated_at
         FROM ai_conversations WHERE id = ?",
    )
    .bind(id)
    .fetch_optional(db)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("conversation {id} not found")))?;
    Ok(row_to_conversation(&row))
}

/// Like `get_conversation` but returns `None` for an unknown id instead of an
/// error, for callers that treat a missing conversation as a normal outcome.
pub async fn find_conversation(db: &SqlitePool, id: &str) -> AppResult<Option<Conversation>> {
    let row = sqlx::query(
        "SELECT id, project_id, title, provider_id, model, system_prompt, role_id,
                created_at, updated_at
         FROM ai_conversations WHERE id = ?",
    )
    .bind(id)
    .fetch_optional(db)
    .await?;
    Ok(row.as_ref().map(row_to_conversation))
}

pub async fn create_conversation(
    db: &SqlitePool,
    input: NewConversation,
) -> AppResult<Conversation> {
    let id = Uuid::new_v4().to_string();
    let title = input
        .title
        .filter(|t| !t.trim().is_empty())
        .unwrap_or_else(|| "New chat".to_string());
    sqlx::query(
        "INSERT INTO ai_conversations
            (id, project_id, title, provider_id, model, system_prompt, role_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&input.project_id)
    .bind(&title)
    .bind(&input.provider_id)
    .bind(&input.model)
    .bind(&input.system_prompt)
    .bind(&input.role_id)
    .execute(db)
    .await?;
    get_conversation(db, &id).await
}

pub async fn rename_conversation(db: &SqlitePool, id: &str, title: &str) -> AppResult<()> {
    let result = sqlx::query("UPDATE ai_conversations SET title = ? WHERE id = ?")
        .bind(title)
        .bind(id)
        .execute(db)
        .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::NotFound(format!("conversation {id} not found")));
    }
    Ok(())
}

pub async fn delete_conversation(db: &SqlitePool, id: &str) -> AppResult<()> {
    sqlx::query("DELETE FROM ai_conversations WHERE id = ?")
        .bind(id)
        .execute(db)
        .await?;
    Ok(())
}

pub async fn touch_conversation(db: &SqlitePool, id: &str) -> AppResult<()> {
    sqlx::query("UPDATE ai_conversations SET updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(id)
        .execute(db)
        .await?;
    Ok(())
}

pub async fn list_messages(db: &SqlitePool, conversation_id: &str) -> AppResult<Vec<Message>> {
    let rows = sqlx::query(
        "SELECT id, conversation_id, role, content_json, tokens_in, tokens_out, created_at
         FROM ai_messages WHERE conversation_id = ?
         ORDER BY created_at ASC, id ASC",
    )
    .bind(conversation_id)
    .fetch_all(db)
    .await?;
    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        let content_json: String = r.get("content_json");
        let content: Vec<ContentBlock> = serde_json::from_str(&content_json)
            .map_err(|e| AppError::Internal(format!("bad content_json: {e}")))?;
        out.push(Message {
            id: r.get("id"),
            conversation_id: r.get("conversation_id"),
            role: r.get("role"),
            content,
            tokens_in: r.get("tokens_in"),
            tokens_out: r.get("tokens_out"),
            created_at: r.get("created_at"),
        });
    }
    Ok(out)
}

pub async fn insert_message(
    db: &SqlitePool,
    conversation_id: &str,
    role: &str,
    content: &[ContentBlock],
    tokens_in: Option<i64>,
    tokens_out: Option<i64>,
) -> AppResult<Message> {
    let content_json = serde_json::to_string(content)
        .map_err(|e| AppError::Internal(format!("serialize content: {e}")))?;
    let row = sqlx::query(
        "INSERT INTO ai_messages
            (conversation_id, role, content_json, tokens_in, tokens_out)
         VALUES (?, ?, ?, ?, ?)
         RETURNING id, conversation_id, role, content_json, tokens_in, tokens_out, created_at",
    )
    .bind(conversation_id)
    .bind(role)
    .bind(&content_json)
    .bind(tokens_in)
    .bind(tokens_out)
    .fetch_one(db)
    .await?;
    Ok(Message {
        id: row.get("id"),
        conversation_id: row.get("conversation_id"),
        role: row.get("role"),
        content: content.to_vec(),
        tokens_in: row.get("tokens_in"),
        tokens_out: row.get("tokens_out"),
        created_at: row.get("created_at"),
    })
}
