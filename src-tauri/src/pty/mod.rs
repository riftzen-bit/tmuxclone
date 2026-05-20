pub mod shell;
pub mod spawn;

use dashmap::DashMap;
use parking_lot::Mutex;
use portable_pty::{Child, ChildKiller, MasterPty, PtySize};
use std::io::Write;
use std::sync::Arc;
use uuid::Uuid;

use crate::error::{AppError, AppResult};

pub struct PtyHandle {
    pub master: Mutex<Box<dyn MasterPty + Send>>,
    pub writer: Mutex<Box<dyn Write + Send>>,
    pub child: Mutex<Box<dyn Child + Send + Sync>>,
    pub killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
}

#[derive(Default)]
pub struct PtyRegistry {
    inner: DashMap<Uuid, Arc<PtyHandle>>,
}

impl PtyRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn insert(&self, id: Uuid, handle: Arc<PtyHandle>) {
        self.inner.insert(id, handle);
    }

    pub fn get(&self, id: Uuid) -> AppResult<Arc<PtyHandle>> {
        self.inner
            .get(&id)
            .map(|r| Arc::clone(r.value()))
            .ok_or_else(|| AppError::NotFound(format!("pty {id}")))
    }

    pub fn remove(&self, id: Uuid) -> Option<Arc<PtyHandle>> {
        self.inner.remove(&id).map(|(_, h)| h)
    }

    pub fn ids(&self) -> Vec<Uuid> {
        self.inner.iter().map(|r| *r.key()).collect()
    }

    pub fn write(&self, id: Uuid, data: &[u8]) -> AppResult<()> {
        let handle = self.get(id)?;
        let mut w = handle.writer.lock();
        w.write_all(data).map_err(AppError::Io)?;
        w.flush().map_err(AppError::Io)
    }

    pub fn resize(&self, id: Uuid, cols: u16, rows: u16) -> AppResult<()> {
        let handle = self.get(id)?;
        let master = handle.master.lock();
        master
            .resize(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| AppError::Pty(e.to_string()))
    }

    pub fn kill(&self, id: Uuid) -> AppResult<()> {
        // Use ChildKiller, not child.lock(): the wait thread holds the child mutex
        // for the duration of child.wait(), so locking child here would deadlock.
        if let Some(handle) = self.remove(id) {
            let _ = handle.killer.lock().kill();
        }
        Ok(())
    }

    pub fn kill_all(&self) {
        for id in self.ids() {
            let _ = self.kill(id);
        }
    }
}
