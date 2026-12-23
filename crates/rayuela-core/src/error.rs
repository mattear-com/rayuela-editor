//! Error types for Rayuela Core
//!
//! This module defines all error types used throughout the crate,
//! following Rust best practices with `thiserror` for ergonomic error handling.

use thiserror::Error;

/// Result type alias for Rayuela operations
pub type Result<T> = std::result::Result<T, Error>;

/// All possible errors in Rayuela Core
#[derive(Error, Debug)]
pub enum Error {
    /// Document not found in storage
    #[error("Document not found: {0}")]
    DocumentNotFound(uuid::Uuid),

    /// Project not found in storage
    #[error("Project not found: {0}")]
    ProjectNotFound(uuid::Uuid),

    /// Invalid binder node ID
    #[error("Binder node not found: {0}")]
    BinderNodeNotFound(uuid::Uuid),

    /// Circular reference detected in binder tree
    #[error("Circular reference detected in binder")]
    CircularReference,

    /// Storage/database error (native only)
    #[cfg(feature = "native")]
    #[error("Storage error: {0}")]
    Storage(#[from] rusqlite::Error),

    /// JSON serialization/deserialization error
    #[error("Serialization error: {0}")]
    Serialization(#[from] serde_json::Error),

    /// Invalid document content
    #[error("Invalid document content: {0}")]
    InvalidContent(String),

    /// Invalid project name
    #[error("Invalid project name: {0}")]
    InvalidProjectName(String),

    /// Generic I/O error
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_error_display() {
        let err = Error::DocumentNotFound(uuid::Uuid::nil());
        assert!(err.to_string().contains("Document not found"));
    }

    #[test]
    #[cfg(feature = "native")]
    fn test_error_from_rusqlite() {
        // Verify rusqlite errors convert properly
        let sqlite_err = rusqlite::Error::InvalidQuery;
        let err: Error = sqlite_err.into();
        assert!(matches!(err, Error::Storage(_)));
    }
}
