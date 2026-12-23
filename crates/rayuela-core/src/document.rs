//! Document model for Rayuela Editor
//!
//! A Document represents a single piece of written content within a project.
//! Documents can contain rich text (stored as TipTap JSON) or plain text.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// A single document within a Rayuela project.
///
/// Documents are the atomic units of content. They can be organized
/// within folders using the Binder tree structure.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Document {
    /// Unique identifier
    pub id: Uuid,

    /// Document title (shown in binder)
    pub title: String,

    /// Document content (plain text or TipTap JSON)
    pub content: String,

    /// Content format indicator
    pub content_type: ContentType,

    /// Synopsis/summary for quick reference
    pub synopsis: Option<String>,

    /// Word count (cached for performance)
    pub word_count: usize,

    /// Character count (cached for performance)
    pub char_count: usize,

    /// When the document was created
    pub created_at: DateTime<Utc>,

    /// When the document was last modified
    pub updated_at: DateTime<Utc>,

    /// Custom metadata (labels, status, etc.)
    pub metadata: DocumentMetadata,
}

/// Content format for a document
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum ContentType {
    /// Plain text content
    #[default]
    PlainText,

    /// TipTap/ProseMirror JSON format
    TipTap,

    /// Markdown format
    Markdown,
}

/// Optional metadata attached to a document
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
pub struct DocumentMetadata {
    /// Document status (e.g., "Draft", "Final", "Needs Review")
    pub status: Option<String>,

    /// Custom labels/tags
    pub labels: Vec<String>,

    /// Target word count goal
    pub target_word_count: Option<usize>,

    /// Notes for the author (not part of content)
    pub notes: Option<String>,
}

impl Document {
    /// Create a new document with the given title and content.
    ///
    /// # Example
    ///
    /// ```rust
    /// use rayuela_core::Document;
    ///
    /// let doc = Document::new("Chapter 1", "Once upon a time...");
    /// assert_eq!(doc.title, "Chapter 1");
    /// assert_eq!(doc.word_count, 4);
    /// ```
    pub fn new(title: impl Into<String>, content: impl Into<String>) -> Self {
        let content = content.into();
        let word_count = count_words(&content);
        let char_count = content.chars().count();
        let now = Utc::now();

        Self {
            id: Uuid::new_v4(),
            title: title.into(),
            content,
            content_type: ContentType::PlainText,
            synopsis: None,
            word_count,
            char_count,
            created_at: now,
            updated_at: now,
            metadata: DocumentMetadata::default(),
        }
    }

    /// Create an empty document with just a title.
    pub fn empty(title: impl Into<String>) -> Self {
        Self::new(title, "")
    }

    /// Update the document content and refresh word/char counts.
    pub fn set_content(&mut self, content: impl Into<String>) {
        let content = content.into();
        self.word_count = count_words(&content);
        self.char_count = content.chars().count();
        self.content = content;
        self.updated_at = Utc::now();
    }

    /// Update the document title.
    pub fn set_title(&mut self, title: impl Into<String>) {
        self.title = title.into();
        self.updated_at = Utc::now();
    }

    /// Set the synopsis/summary.
    pub fn set_synopsis(&mut self, synopsis: impl Into<String>) {
        self.synopsis = Some(synopsis.into());
        self.updated_at = Utc::now();
    }

    /// Add a label to the document.
    pub fn add_label(&mut self, label: impl Into<String>) {
        let label = label.into();
        if !self.metadata.labels.contains(&label) {
            self.metadata.labels.push(label);
            self.updated_at = Utc::now();
        }
    }

    /// Remove a label from the document.
    pub fn remove_label(&mut self, label: &str) -> bool {
        if let Some(pos) = self.metadata.labels.iter().position(|l| l == label) {
            self.metadata.labels.remove(pos);
            self.updated_at = Utc::now();
            true
        } else {
            false
        }
    }

    /// Check if the document is empty (no content).
    pub fn is_empty(&self) -> bool {
        self.content.trim().is_empty()
    }

    /// Get progress towards word count target, if set.
    ///
    /// Returns a value between 0.0 and 1.0+ (can exceed 1.0 if over target).
    pub fn progress(&self) -> Option<f64> {
        self.metadata
            .target_word_count
            .map(|target| self.word_count as f64 / target as f64)
    }
}

/// Count words in a string (handles multiple whitespace correctly).
fn count_words(text: &str) -> usize {
    text.split_whitespace().count()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_new_document() {
        let doc = Document::new("Test", "Hello world");
        assert_eq!(doc.title, "Test");
        assert_eq!(doc.content, "Hello world");
        assert_eq!(doc.word_count, 2);
        assert_eq!(doc.char_count, 11);
    }

    #[test]
    fn test_empty_document() {
        let doc = Document::empty("Empty");
        assert!(doc.is_empty());
        assert_eq!(doc.word_count, 0);
    }

    #[test]
    fn test_set_content() {
        let mut doc = Document::new("Test", "One two");
        let original_updated = doc.updated_at;

        // Small delay to ensure timestamp changes
        std::thread::sleep(std::time::Duration::from_millis(10));

        doc.set_content("One two three four five");
        assert_eq!(doc.word_count, 5);
        assert!(doc.updated_at > original_updated);
    }

    #[test]
    fn test_labels() {
        let mut doc = Document::empty("Test");
        doc.add_label("Draft");
        doc.add_label("Chapter");
        doc.add_label("Draft"); // Duplicate, should not add

        assert_eq!(doc.metadata.labels.len(), 2);
        assert!(doc.remove_label("Draft"));
        assert_eq!(doc.metadata.labels.len(), 1);
        assert!(!doc.remove_label("NonExistent"));
    }

    #[test]
    fn test_progress() {
        let mut doc = Document::new("Test", "one two three four five");
        assert!(doc.progress().is_none());

        doc.metadata.target_word_count = Some(10);
        assert_eq!(doc.progress(), Some(0.5));

        doc.set_content("one two three four five six seven eight nine ten eleven");
        assert!(doc.progress().unwrap() > 1.0);
    }

    #[test]
    fn test_serialization() {
        let doc = Document::new("Test", "Content");
        let json = serde_json::to_string(&doc).unwrap();
        let deserialized: Document = serde_json::from_str(&json).unwrap();
        assert_eq!(doc, deserialized);
    }

    #[test]
    fn test_word_count_edge_cases() {
        assert_eq!(count_words(""), 0);
        assert_eq!(count_words("   "), 0);
        assert_eq!(count_words("word"), 1);
        assert_eq!(count_words("  multiple   spaces  "), 2);
        assert_eq!(count_words("new\nlines\tand\ttabs"), 4);
    }
}
