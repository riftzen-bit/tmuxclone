use serde::{Deserialize, Serialize};
use sqlx::{Row, SqlitePool};

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AIRole {
    pub id: String,
    pub name: String,
    pub description: String,
    pub system_prompt: String,
    pub allowed_clis: Vec<String>,
    pub is_builtin: bool,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
}

pub async fn list(pool: &SqlitePool) -> AppResult<Vec<AIRole>> {
    let rows = sqlx::query(
        "SELECT id, name, description, system_prompt, allowed_clis,
                is_builtin, sort_order, created_at, updated_at
         FROM ai_roles
         ORDER BY sort_order ASC, name ASC",
    )
    .fetch_all(pool)
    .await?;

    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        let allowed_json: String = r.get("allowed_clis");
        let allowed_clis: Vec<String> = serde_json::from_str(&allowed_json).unwrap_or_else(|e| {
            tracing::warn!(error = %e, table = "ai_roles", "corrupt allowed_clis");
            Vec::new()
        });
        let is_builtin_i: i64 = r.get("is_builtin");
        out.push(AIRole {
            id: r.get("id"),
            name: r.get("name"),
            description: r.get("description"),
            system_prompt: r.get("system_prompt"),
            allowed_clis,
            is_builtin: is_builtin_i != 0,
            sort_order: r.get("sort_order"),
            created_at: r.get("created_at"),
            updated_at: r.get("updated_at"),
        });
    }
    Ok(out)
}

pub async fn get_by_id(pool: &SqlitePool, id: &str) -> AppResult<AIRole> {
    let r = sqlx::query(
        "SELECT id, name, description, system_prompt, allowed_clis,
                is_builtin, sort_order, created_at, updated_at
         FROM ai_roles WHERE id = ?",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("ai_role {id}")))?;

    let allowed_json: String = r.get("allowed_clis");
    let allowed_clis: Vec<String> = serde_json::from_str(&allowed_json).unwrap_or_default();
    let is_builtin_i: i64 = r.get("is_builtin");
    Ok(AIRole {
        id: r.get("id"),
        name: r.get("name"),
        description: r.get("description"),
        system_prompt: r.get("system_prompt"),
        allowed_clis,
        is_builtin: is_builtin_i != 0,
        sort_order: r.get("sort_order"),
        created_at: r.get("created_at"),
        updated_at: r.get("updated_at"),
    })
}
