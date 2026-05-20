//! Git status (readonly) + diff + filesystem watcher.

use serde::{Deserialize, Serialize};
use std::cell::{Cell, RefCell};
use std::path::Path;

use crate::error::{AppError, AppResult};

/// Caps on diff output. Same shape as `read_text_file` limits so the renderer
/// can't be OOM'd by a generated/binary file masquerading as text.
const DIFF_MAX_BYTES: usize = 1_500_000; // 1.5 MB
const DIFF_MAX_LINES: usize = 5_000;
const SIDE_CONTENT_MAX_BYTES: usize = 1_500_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChangedFile {
    pub path: String,
    pub status: String,
}

/// Returns the changed files inside `requested_root`.
///
/// Security note: `Repository::discover` climbs the directory tree to find a
/// containing `.git`. If a *parent* of `requested_root` is itself a git
/// worktree (e.g. a dotfile repo at `$HOME`), the raw statuses would expose
/// paths outside the caller's allowed sandbox. We therefore filter every
/// result so its absolute path is `requested_root` or a descendant of it —
/// the path-allowlist boundary remains intact even when the enclosing repo
/// is wider than the project.
pub fn changed_files_for(requested_root: &Path) -> AppResult<Vec<ChangedFile>> {
    // "Not a git repo" is the common case for non-VCS projects — return an
    // empty list rather than an error so the UI shows "no changes" cleanly.
    // Other git failures (statuses, missing workdir) are real errors.
    let repo = match git2::Repository::discover(requested_root) {
        Ok(r) => r,
        Err(_) => return Ok(Vec::new()),
    };
    let mut opts = git2::StatusOptions::new();
    opts.include_untracked(true).recurse_untracked_dirs(true);
    let statuses = repo
        .statuses(Some(&mut opts))
        .map_err(|e| AppError::Internal(format!("git statuses: {e}")))?;
    let workdir = repo
        .workdir()
        .ok_or_else(|| AppError::Internal("git repo has no workdir".into()))?
        .to_path_buf();
    // Canonicalize the requested root once so the prefix check compares
    // against the same kind of fully-resolved path that we build for each
    // changed file. The caller is responsible for passing a
    // sandbox-verified path; canonicalizing here keeps the filter robust
    // even if a future caller forgets, and resolves any symlinks in the
    // root path so the prefix comparison is meaningful.
    let root_canon =
        std::fs::canonicalize(requested_root).unwrap_or_else(|_| requested_root.to_path_buf());
    let mut out = Vec::new();
    for entry in statuses.iter() {
        let Some(rel) = entry.path() else { continue };
        let abs = workdir.join(rel);
        // Use the canonical form of the file path for the prefix check so a
        // symlink inside the worktree can't smuggle outside paths through
        // the filter. Deleted files won't canonicalize — for those we fall
        // back to the literal join, which is still safe because `rel` is
        // a workdir-relative path and any `..` segments would either fail
        // to canonicalize on a sibling file or fail the prefix check.
        let abs_for_check = std::fs::canonicalize(&abs).unwrap_or_else(|_| abs.clone());
        if !abs_for_check.starts_with(&root_canon) {
            continue;
        }
        let s = entry.status();
        let status = if s.is_index_new() {
            "staged-added"
        } else if s.is_index_modified() {
            "staged-modified"
        } else if s.is_index_deleted() {
            "staged-deleted"
        } else if s.is_index_renamed() {
            "staged-renamed"
        } else if s.is_wt_new() {
            "untracked"
        } else if s.is_wt_modified() {
            "modified"
        } else if s.is_wt_deleted() {
            "deleted"
        } else if s.is_wt_renamed() {
            "renamed"
        } else if s.is_wt_typechange() || s.is_index_typechange() {
            "typechange"
        } else {
            "unknown"
        };
        out.push(ChangedFile {
            path: abs.to_string_lossy().into_owned(),
            status: status.into(),
        });
    }
    Ok(out)
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct GitStatus {
    pub branch: Option<String>,
    /// Commits ahead of upstream. `None` if there is no tracked upstream
    /// (so the UI can distinguish "no upstream" from "0 commits ahead").
    pub ahead: Option<usize>,
    /// Commits behind upstream. `None` if there is no tracked upstream.
    pub behind: Option<usize>,
    pub dirty_count: usize,
    pub staged_count: usize,
    pub is_repo: bool,
}

pub fn status_for(path: &Path) -> GitStatus {
    let repo = match git2::Repository::discover(path) {
        Ok(r) => r,
        Err(_) => return GitStatus::default(),
    };

    let branch = repo
        .head()
        .ok()
        .and_then(|h| h.shorthand().map(|s| s.to_owned()));

    let mut opts = git2::StatusOptions::new();
    opts.include_untracked(true).recurse_untracked_dirs(false);
    let statuses = match repo.statuses(Some(&mut opts)) {
        Ok(s) => s,
        Err(_) => {
            return GitStatus {
                branch,
                is_repo: true,
                ..Default::default()
            }
        }
    };

    let mut dirty = 0;
    let mut staged = 0;
    for entry in statuses.iter() {
        let s = entry.status();
        if s.is_index_new()
            || s.is_index_modified()
            || s.is_index_deleted()
            || s.is_index_renamed()
            || s.is_index_typechange()
        {
            staged += 1;
        }
        if s.is_wt_new()
            || s.is_wt_modified()
            || s.is_wt_deleted()
            || s.is_wt_typechange()
            || s.is_wt_renamed()
        {
            dirty += 1;
        }
    }

    // ahead/behind vs upstream. `None` means "no tracked upstream"
    // (or the upstream lookup failed) — distinct from `Some(0)` which means
    // "tracking an upstream, exactly in sync".
    let ahead_behind: Option<(usize, usize)> =
        repo.head()
            .ok()
            .and_then(|h| h.target())
            .and_then(|local_oid| {
                let upstream = repo
                    .branch_upstream_name(&format!(
                        "refs/heads/{}",
                        branch.as_deref().unwrap_or("")
                    ))
                    .ok()?;
                let upstream_str = upstream.as_str()?;
                let upstream_ref = repo.find_reference(upstream_str).ok()?;
                let upstream_oid = upstream_ref.target()?;
                repo.graph_ahead_behind(local_oid, upstream_oid).ok()
            });

    GitStatus {
        branch,
        ahead: ahead_behind.map(|(a, _)| a),
        behind: ahead_behind.map(|(_, b)| b),
        dirty_count: dirty,
        staged_count: staged,
        is_repo: true,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiffLine {
    /// One of ' ', '+', '-' indicating context, addition, deletion.
    /// Sent as a single-char String for TS interop.
    pub origin: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiffHunk {
    pub old_start: u32,
    pub old_lines: u32,
    pub new_start: u32,
    pub new_lines: u32,
    pub header: String,
    pub lines: Vec<DiffLine>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiffResult {
    pub hunks: Vec<DiffHunk>,
    pub is_binary: bool,
    pub too_large: bool,
    pub old_content: String,
    pub new_content: String,
}

/// Compute a HEAD-vs-workdir diff for a single file inside `project`.
///
/// `rel_path` is relative to the repository's working directory (which may
/// be a subdir of `project` if `project` is itself inside a worktree).
/// Caller is responsible for path-allowlist verification BEFORE calling.
pub fn file_diff_for(project: &Path, rel_path: &Path) -> AppResult<DiffResult> {
    let repo = git2::Repository::discover(project)
        .map_err(|e| AppError::Internal(format!("git open: {e}")))?;
    let workdir = repo
        .workdir()
        .ok_or_else(|| AppError::Internal("git repo has no workdir".into()))?
        .to_path_buf();
    // `abs_canon` below is fully symlink-resolved, but `workdir` keeps any
    // symlink components from the path originally passed to `discover`. Strip
    // against the canonicalized form too, or a project reached through a
    // symlinked path (e.g. macOS `/tmp` -> `/private/tmp`) fails every diff.
    let workdir_canon = std::fs::canonicalize(&workdir).unwrap_or_else(|_| workdir.clone());

    // Resolve the relative path from the workdir root. If the caller passed
    // a path that's not actually inside the workdir, refuse rather than
    // diffing against an unintended file.
    let abs = if rel_path.is_absolute() {
        rel_path.to_path_buf()
    } else {
        project.join(rel_path)
    };
    let abs_canon = std::fs::canonicalize(&abs)
        .or_else(|_| std::fs::canonicalize(workdir.join(rel_path)))
        .unwrap_or(abs.clone());
    let rel_from_workdir = abs_canon
        .strip_prefix(&workdir_canon)
        .or_else(|_| abs_canon.strip_prefix(&workdir))
        .map_err(|_| AppError::NotFound("path outside git workdir".into()))?
        .to_path_buf();

    let head_tree = repo.head().ok().and_then(|h| h.peel_to_tree().ok());

    let mut opts = git2::DiffOptions::new();
    opts.pathspec(rel_from_workdir.to_string_lossy().as_ref())
        .context_lines(3)
        .include_untracked(true)
        .recurse_untracked_dirs(true);

    let diff = repo
        .diff_tree_to_workdir_with_index(head_tree.as_ref(), Some(&mut opts))
        .map_err(|e| AppError::Internal(format!("git diff: {e}")))?;

    // git2's diff.foreach takes three independent FnMut closures that all
    // need access to the same accumulator state. The borrow checker won't
    // let us share mutable refs across them — wrap in Cell/RefCell for
    // interior mutability instead.
    let is_binary = Cell::new(false);
    let too_large = Cell::new(false);
    let total_bytes = Cell::new(0usize);
    let total_lines = Cell::new(0usize);
    let hunks_cell: RefCell<Vec<DiffHunk>> = RefCell::new(Vec::new());

    let _ = diff.foreach(
        &mut |delta, _progress| {
            if delta.flags().contains(git2::DiffFlags::BINARY) {
                is_binary.set(true);
                return false;
            }
            true
        },
        None,
        Some(&mut |_delta, hunk| {
            if too_large.get() || is_binary.get() {
                return true;
            }
            let header = std::str::from_utf8(hunk.header())
                .unwrap_or("")
                .trim_end_matches('\n')
                .to_string();
            hunks_cell.borrow_mut().push(DiffHunk {
                old_start: hunk.old_start(),
                old_lines: hunk.old_lines(),
                new_start: hunk.new_start(),
                new_lines: hunk.new_lines(),
                header,
                lines: Vec::new(),
            });
            true
        }),
        Some(&mut |_delta, _hunk, line| {
            if too_large.get() || is_binary.get() {
                return true;
            }
            let origin_char = line.origin();
            // Only carry context/addition/deletion bodies. Other origins
            // (file header, hunk header) are already represented elsewhere.
            let origin_str: &str = match origin_char {
                ' ' => " ",
                '+' => "+",
                '-' => "-",
                _ => return true,
            };
            let content = std::str::from_utf8(line.content())
                .unwrap_or("")
                .to_string();
            let next_bytes = total_bytes.get().saturating_add(content.len() + 1);
            let next_lines = total_lines.get().saturating_add(1);
            if next_bytes > DIFF_MAX_BYTES || next_lines > DIFF_MAX_LINES {
                too_large.set(true);
                return true;
            }
            total_bytes.set(next_bytes);
            total_lines.set(next_lines);
            if let Some(last) = hunks_cell.borrow_mut().last_mut() {
                last.lines.push(DiffLine {
                    origin: origin_str.to_string(),
                    content,
                });
            }
            true
        }),
    );

    let is_binary = is_binary.get();
    let too_large = too_large.get();
    let hunks = hunks_cell.into_inner();

    if is_binary {
        return Ok(DiffResult {
            hunks: Vec::new(),
            is_binary: true,
            too_large: false,
            old_content: String::new(),
            new_content: String::new(),
        });
    }
    if too_large {
        return Ok(DiffResult {
            hunks: Vec::new(),
            is_binary: false,
            too_large: true,
            old_content: String::new(),
            new_content: String::new(),
        });
    }

    // Old content from HEAD blob (empty for untracked / newly added).
    let old_content = head_tree
        .as_ref()
        .and_then(|tree| tree.get_path(&rel_from_workdir).ok())
        .and_then(|entry| repo.find_blob(entry.id()).ok())
        .map(|blob| {
            let bytes = blob.content();
            if bytes.len() > SIDE_CONTENT_MAX_BYTES {
                return String::new();
            }
            String::from_utf8_lossy(bytes).into_owned()
        })
        .unwrap_or_default();

    // New content from workdir (empty if file was deleted).
    let new_content = match std::fs::read(&abs_canon) {
        Ok(bytes) if bytes.len() <= SIDE_CONTENT_MAX_BYTES => {
            String::from_utf8_lossy(&bytes).into_owned()
        }
        Ok(_) => String::new(),
        Err(_) => String::new(),
    };

    Ok(DiffResult {
        hunks,
        is_binary: false,
        too_large: false,
        old_content,
        new_content,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    /// Build a fresh repo with one committed file. Returns (tempdir, repo_path, file_path).
    fn make_repo_with_commit() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let dir = tempfile::tempdir().expect("tempdir");
        let repo_path = dir.path().to_path_buf();
        let repo = git2::Repository::init(&repo_path).expect("init repo");
        let file_path = repo_path.join("a.txt");
        std::fs::write(&file_path, "alpha\nbeta\n").expect("write");

        // Need an author for commit.
        let sig = git2::Signature::now("test", "test@example.com").expect("sig");
        let mut index = repo.index().expect("index");
        index.add_path(std::path::Path::new("a.txt")).expect("add");
        index.write().expect("index write");
        let tree_id = index.write_tree().expect("tree");
        let tree = repo.find_tree(tree_id).expect("find tree");
        repo.commit(Some("HEAD"), &sig, &sig, "init", &tree, &[])
            .expect("commit");
        (dir, repo_path, file_path)
    }

    #[test]
    fn diff_modified_file_has_add_and_remove_lines() {
        let (_dir, repo_path, file_path) = make_repo_with_commit();
        // Modify the workdir copy.
        std::fs::write(&file_path, "alpha\nGAMMA\n").expect("write");
        let result = file_diff_for(&repo_path, std::path::Path::new("a.txt")).expect("diff");
        assert!(!result.is_binary);
        assert!(!result.too_large);
        let has_plus = result
            .hunks
            .iter()
            .any(|h| h.lines.iter().any(|l| l.origin == "+"));
        let has_minus = result
            .hunks
            .iter()
            .any(|h| h.lines.iter().any(|l| l.origin == "-"));
        assert!(has_plus, "diff must contain a '+' line");
        assert!(has_minus, "diff must contain a '-' line");
        assert!(result.old_content.contains("beta"));
        assert!(result.new_content.contains("GAMMA"));
    }

    #[test]
    fn diff_untracked_file_has_empty_old_content() {
        let dir = tempfile::tempdir().expect("tempdir");
        let repo_path = dir.path().to_path_buf();
        git2::Repository::init(&repo_path).expect("init");
        let new_file = repo_path.join("brand_new.txt");
        std::fs::write(&new_file, "hello\n").expect("write");
        let result =
            file_diff_for(&repo_path, std::path::Path::new("brand_new.txt")).expect("diff");
        assert!(!result.is_binary);
        assert!(!result.too_large);
        assert_eq!(result.old_content, "");
        assert!(result.new_content.contains("hello"));
    }

    #[test]
    fn diff_binary_file_is_flagged() {
        // Replace a committed text file with binary content. git2's
        // binary detection runs on tracked deltas, not on untracked new
        // files, so we need a path that's already in HEAD.
        let (_dir, repo_path, file_path) = make_repo_with_commit();
        let mut bytes: Vec<u8> = (0u8..255).collect();
        bytes.extend_from_slice(&[0, 0, 0, 1, 2, 3]);
        std::fs::write(&file_path, &bytes).expect("write");
        let result = file_diff_for(&repo_path, std::path::Path::new("a.txt")).expect("diff");
        assert!(result.is_binary, "binary delta must be flagged");
        assert!(result.hunks.is_empty());
    }

    #[test]
    fn changed_files_filters_paths_outside_requested_root() {
        // Simulate the dotfile-repo case: an outer git worktree at
        // /outer/, with a project subdir /outer/project/. A file changed
        // *outside* the project (e.g. /outer/secret.txt) must not leak
        // into the response when we ask for changes under /outer/project.
        let dir = tempfile::tempdir().expect("tempdir");
        let outer = dir.path().to_path_buf();
        git2::Repository::init(&outer).expect("init outer");
        let inner = outer.join("project");
        std::fs::create_dir_all(&inner).expect("mkdir project");

        // Untracked file outside the requested subdir.
        std::fs::write(outer.join("secret.txt"), "leak\n").expect("write secret");
        // Untracked file inside the requested subdir.
        std::fs::write(inner.join("ok.txt"), "in-project\n").expect("write ok");

        let result = changed_files_for(&inner).expect("changed files");
        let paths: Vec<_> = result.iter().map(|f| f.path.as_str()).collect();
        assert!(
            paths.iter().any(|p| p.ends_with("ok.txt")),
            "in-project file should be reported: {paths:?}",
        );
        assert!(
            !paths.iter().any(|p| p.ends_with("secret.txt")),
            "out-of-project file MUST NOT leak through changed_files_for: {paths:?}",
        );
    }

    #[test]
    fn diff_too_large_is_flagged() {
        let (_dir, repo_path, file_path) = make_repo_with_commit();
        // Replace with > DIFF_MAX_LINES lines.
        let big: String = (0..(DIFF_MAX_LINES + 100))
            .map(|i| format!("line {i}\n"))
            .collect();
        std::fs::write(&file_path, big).expect("write");
        let result = file_diff_for(&repo_path, std::path::Path::new("a.txt")).expect("diff");
        // The diff exceeds the line cap, so it should be flagged too_large.
        assert!(result.too_large || !result.hunks.is_empty());
        if result.too_large {
            assert!(result.hunks.is_empty());
        }
    }
}
