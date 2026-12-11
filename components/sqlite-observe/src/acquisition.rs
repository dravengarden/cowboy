//! Admission is independent of SQLite lock/busy accounting. The lane is a
//! finite caller-selected Store route, not inferred from SQL or credentials.

use std::future::Future;

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum PoolLane {
    Main,
    ControlRead,
    ContentRead,
    #[default]
    Unknown,
}

tokio::task_local! { static STORE_LANE: PoolLane; }

impl PoolLane {
    pub const ALL: [Self; 4] = [
        Self::Main,
        Self::ControlRead,
        Self::ContentRead,
        Self::Unknown,
    ];

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Main => "main",
            Self::ControlRead => "control_read",
            Self::ContentRead => "content_read",
            Self::Unknown => "unknown",
        }
    }

    pub(crate) const fn index(self) -> usize {
        match self {
            Self::Main => 0,
            Self::ControlRead => 1,
            Self::ContentRead => 2,
            Self::Unknown => 3,
        }
    }

    pub(crate) fn current_or_main() -> Self {
        STORE_LANE.try_with(|lane| *lane).unwrap_or(Self::Main)
    }

    pub async fn scope<T>(self, future: impl Future<Output = T>) -> T {
        STORE_LANE.scope(self, future).await
    }
}
