//! How the core tells the outside world something happened (PTY output, session exit, …).
//!
//! terp-app implements [`EventSink`] over Tauri's `AppHandle`; the CLI and tests use [`NoopSink`] or [`CollectingSink`].
use std::sync::{Arc, Mutex};

/// Receives named events with a JSON payload. Implementations must not block.
pub trait EventSink: Send + Sync {
    fn emit(&self, event: &str, payload: serde_json::Value);
}

/// Drops every event.
pub struct NoopSink;

impl EventSink for NoopSink {
    fn emit(&self, _event: &str, _payload: serde_json::Value) {}
}

/// Remembers every event, for tests.
#[derive(Default)]
pub struct CollectingSink {
    events: Mutex<Vec<(String, serde_json::Value)>>,
}

impl CollectingSink {
    pub fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    pub fn events(&self) -> Vec<(String, serde_json::Value)> {
        self.events.lock().unwrap().clone()
    }
}

impl EventSink for CollectingSink {
    fn emit(&self, event: &str, payload: serde_json::Value) {
        self.events
            .lock()
            .unwrap()
            .push((event.to_string(), payload));
    }
}
