//! # Rayuela Core
//!
//! Core domain logic for Rayuela Editor, a next-generation writing tool.
//!
//! This crate provides:
//! - Document and Project models
//! - Binder tree structure for organizing content
//! - SQLite storage abstraction
//! - Domain logic shared across platforms
//!
//! ## Example
//!
//! Needs the `native` feature (SQLite storage).
//!
//! ```rust,ignore
//! use rayuela_core::{Document, Project, Storage};
//!
//! // Create a new project
//! let mut storage = Storage::open(":memory:").unwrap();
//! let project = Project::new("My Novel");
//! storage.save_project(&project).unwrap();
//!
//! // Create a document
//! let doc = Document::new("Chapter 1", "It was a dark and stormy night...");
//! storage.save_document(&doc).unwrap();
//! ```

mod document;
mod error;
mod project;

#[cfg(feature = "native")]
mod storage;

pub use document::Document;
pub use error::{Error, Result};
pub use project::{BinderNode, Project};

#[cfg(feature = "native")]
pub use storage::Storage;

/// Library version
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_version() {
        assert!(!VERSION.is_empty());
    }
}
