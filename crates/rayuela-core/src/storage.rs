//! SQLite storage layer for Rayuela Editor
//!
//! This module provides persistent storage for documents and projects
//! using SQLite. It's designed to work both natively (with rusqlite)
//! and in WebAssembly (with sql.js or wa-sqlite).
//!
//! Note: This module is only available when the `native` feature is enabled.

#![cfg(feature = "native")]

use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use crate::document::Document;
use crate::error::{Error, Result};
use crate::project::Project;
use crate::project::Project;

/// Storage interface for Rayuela documents and projects.
///
/// Uses SQLite for persistence. In browser environments, this will
/// be backed by OPFS or IndexedDB through sql.js.
pub struct Storage {
    conn: Connection,
}

impl Storage {
    /// Open a storage connection to the given SQLite database path.
    ///
    /// Use `:memory:` for an in-memory database (useful for testing).
    ///
    /// # Example
    ///
    /// ```rust
    /// use rayuela_core::Storage;
    ///
    /// let storage = Storage::open(":memory:").unwrap();
    /// ```
    pub fn open(path: &str) -> Result<Self> {
        let conn = Connection::open(path)?;
        let storage = Self { conn };
        storage.init_schema()?;
        Ok(storage)
    }

    /// Initialize the database schema.
    fn init_schema(&self) -> Result<()> {
        self.conn.execute_batch(
            r#"
            -- Documents table
            CREATE TABLE IF NOT EXISTS documents (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                content TEXT NOT NULL,
                content_type TEXT NOT NULL DEFAULT 'plaintext',
                synopsis TEXT,
                word_count INTEGER NOT NULL DEFAULT 0,
                char_count INTEGER NOT NULL DEFAULT 0,
                metadata TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            
            -- Projects table
            CREATE TABLE IF NOT EXISTS projects (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                description TEXT,
                binder TEXT NOT NULL,
                settings TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            
            -- Index for faster lookups
            CREATE INDEX IF NOT EXISTS idx_documents_updated_at ON documents(updated_at);
            CREATE INDEX IF NOT EXISTS idx_projects_updated_at ON projects(updated_at);
            "#,
        )?;
        Ok(())
    }

    // ========== Document Operations ==========

    /// Save a document to storage (insert or update).
    pub fn save_document(&self, doc: &Document) -> Result<()> {
        self.conn.execute(
            r#"
            INSERT INTO documents (id, title, content, content_type, synopsis, word_count, char_count, metadata, created_at, updated_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
            ON CONFLICT(id) DO UPDATE SET
                title = excluded.title,
                content = excluded.content,
                content_type = excluded.content_type,
                synopsis = excluded.synopsis,
                word_count = excluded.word_count,
                char_count = excluded.char_count,
                metadata = excluded.metadata,
                updated_at = excluded.updated_at
            "#,
            params![
                doc.id.to_string(),
                doc.title,
                doc.content,
                serde_json::to_string(&doc.content_type)?,
                doc.synopsis,
                doc.word_count as i64,
                doc.char_count as i64,
                serde_json::to_string(&doc.metadata)?,
                doc.created_at.to_rfc3339(),
                doc.updated_at.to_rfc3339(),
            ],
        )?;
        Ok(())
    }

    /// Get a document by ID.
    pub fn get_document(&self, id: Uuid) -> Result<Document> {
        let doc = self
            .conn
            .query_row(
                r#"
                SELECT id, title, content, content_type, synopsis, word_count, char_count, metadata, created_at, updated_at
                FROM documents
                WHERE id = ?1
                "#,
                params![id.to_string()],
                |row| {
                    Ok(Document {
                        id: parse_uuid(row.get::<_, String>(0)?),
                        title: row.get(1)?,
                        content: row.get(2)?,
                        content_type: serde_json::from_str(&row.get::<_, String>(3)?).unwrap_or_default(),
                        synopsis: row.get(4)?,
                        word_count: row.get::<_, i64>(5)? as usize,
                        char_count: row.get::<_, i64>(6)? as usize,
                        metadata: serde_json::from_str(&row.get::<_, String>(7)?).unwrap_or_default(),
                        created_at: parse_datetime(row.get::<_, String>(8)?),
                        updated_at: parse_datetime(row.get::<_, String>(9)?),
                    })
                },
            )
            .optional()?
            .ok_or(Error::DocumentNotFound(id))?;

        Ok(doc)
    }

    /// Delete a document by ID.
    pub fn delete_document(&self, id: Uuid) -> Result<bool> {
        let affected = self.conn.execute(
            "DELETE FROM documents WHERE id = ?1",
            params![id.to_string()],
        )?;
        Ok(affected > 0)
    }

    /// List all documents (with basic info for performance).
    pub fn list_documents(&self) -> Result<Vec<DocumentSummary>> {
        let mut stmt = self.conn.prepare(
            r#"
            SELECT id, title, word_count, updated_at
            FROM documents
            ORDER BY updated_at DESC
            "#,
        )?;

        let docs = stmt
            .query_map([], |row| {
                Ok(DocumentSummary {
                    id: parse_uuid(row.get::<_, String>(0)?),
                    title: row.get(1)?,
                    word_count: row.get::<_, i64>(2)? as usize,
                    updated_at: parse_datetime(row.get::<_, String>(3)?),
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        Ok(docs)
    }

    // ========== Project Operations ==========

    /// Save a project to storage (insert or update).
    pub fn save_project(&self, project: &Project) -> Result<()> {
        self.conn.execute(
            r#"
            INSERT INTO projects (id, name, description, binder, settings, created_at, updated_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                description = excluded.description,
                binder = excluded.binder,
                settings = excluded.settings,
                updated_at = excluded.updated_at
            "#,
            params![
                project.id.to_string(),
                project.name,
                project.description,
                serde_json::to_string(&project.binder)?,
                serde_json::to_string(&project.settings)?,
                project.created_at.to_rfc3339(),
                project.updated_at.to_rfc3339(),
            ],
        )?;
        Ok(())
    }

    /// Get a project by ID.
    pub fn get_project(&self, id: Uuid) -> Result<Project> {
        let project = self
            .conn
            .query_row(
                r#"
                SELECT id, name, description, binder, settings, created_at, updated_at
                FROM projects
                WHERE id = ?1
                "#,
                params![id.to_string()],
                |row| {
                    Ok(Project {
                        id: parse_uuid(row.get::<_, String>(0)?),
                        name: row.get(1)?,
                        description: row.get(2)?,
                        binder: serde_json::from_str(&row.get::<_, String>(3)?).unwrap(),
                        settings: serde_json::from_str(&row.get::<_, String>(4)?)
                            .unwrap_or_default(),
                        created_at: parse_datetime(row.get::<_, String>(5)?),
                        updated_at: parse_datetime(row.get::<_, String>(6)?),
                    })
                },
            )
            .optional()?
            .ok_or(Error::ProjectNotFound(id))?;

        Ok(project)
    }

    /// Delete a project by ID.
    pub fn delete_project(&self, id: Uuid) -> Result<bool> {
        let affected = self.conn.execute(
            "DELETE FROM projects WHERE id = ?1",
            params![id.to_string()],
        )?;
        Ok(affected > 0)
    }

    /// List all projects.
    pub fn list_projects(&self) -> Result<Vec<ProjectSummary>> {
        let mut stmt = self.conn.prepare(
            r#"
            SELECT id, name, updated_at
            FROM projects
            ORDER BY updated_at DESC
            "#,
        )?;

        let projects = stmt
            .query_map([], |row| {
                Ok(ProjectSummary {
                    id: parse_uuid(row.get::<_, String>(0)?),
                    name: row.get(1)?,
                    updated_at: parse_datetime(row.get::<_, String>(2)?),
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        Ok(projects)
    }

    /// Delete a project and all its documents.
    pub fn delete_project_cascade(&self, project_id: Uuid) -> Result<()> {
        let project = self.get_project(project_id)?;

        // Delete all documents in the project
        for doc_id in project.all_document_ids() {
            self.delete_document(doc_id)?;
        }

        // Delete the project itself
        self.delete_project(project_id)?;

        Ok(())
    }

    // ========== Utility Operations ==========

    /// Get storage statistics.
    pub fn stats(&self) -> Result<StorageStats> {
        let document_count: i64 =
            self.conn
                .query_row("SELECT COUNT(*) FROM documents", [], |row| row.get(0))?;
        let project_count: i64 =
            self.conn
                .query_row("SELECT COUNT(*) FROM projects", [], |row| row.get(0))?;
        let total_words: i64 = self.conn.query_row(
            "SELECT COALESCE(SUM(word_count), 0) FROM documents",
            [],
            |row| row.get(0),
        )?;

        Ok(StorageStats {
            document_count: document_count as usize,
            project_count: project_count as usize,
            total_words: total_words as usize,
        })
    }
}

/// Summary information about a document (for list views).
#[derive(Debug, Clone)]
pub struct DocumentSummary {
    pub id: Uuid,
    pub title: String,
    pub word_count: usize,
    pub updated_at: chrono::DateTime<chrono::Utc>,
}

/// Summary information about a project (for list views).
#[derive(Debug, Clone)]
pub struct ProjectSummary {
    pub id: Uuid,
    pub name: String,
    pub updated_at: chrono::DateTime<chrono::Utc>,
}

/// Statistics about the storage.
#[derive(Debug, Clone)]
pub struct StorageStats {
    pub document_count: usize,
    pub project_count: usize,
    pub total_words: usize,
}

// Helper functions for parsing
fn parse_uuid(s: String) -> Uuid {
    Uuid::parse_str(&s).unwrap_or(Uuid::nil())
}

fn parse_datetime(s: String) -> chrono::DateTime<chrono::Utc> {
    chrono::DateTime::parse_from_rfc3339(&s)
        .map(|dt| dt.with_timezone(&chrono::Utc))
        .unwrap_or_else(|_| chrono::Utc::now())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::Document;
    use crate::project::Project;

    fn test_storage() -> Storage {
        Storage::open(":memory:").expect("Failed to create test storage")
    }

    #[test]
    fn test_document_crud() {
        let storage = test_storage();

        // Create
        let doc = Document::new("Test Document", "Hello, world!");
        storage.save_document(&doc).unwrap();

        // Read
        let loaded = storage.get_document(doc.id).unwrap();
        assert_eq!(loaded.title, "Test Document");
        assert_eq!(loaded.content, "Hello, world!");
        assert_eq!(loaded.word_count, 2);

        // Update
        let mut updated = loaded;
        updated.set_content("Updated content with more words");
        storage.save_document(&updated).unwrap();

        let reloaded = storage.get_document(updated.id).unwrap();
        assert_eq!(reloaded.content, "Updated content with more words");
        assert_eq!(reloaded.word_count, 5);

        // Delete
        assert!(storage.delete_document(doc.id).unwrap());
        assert!(storage.get_document(doc.id).is_err());
    }

    #[test]
    fn test_project_crud() {
        let storage = test_storage();

        // Create
        let project = Project::new("My Novel");
        storage.save_project(&project).unwrap();

        // Read
        let loaded = storage.get_project(project.id).unwrap();
        assert_eq!(loaded.name, "My Novel");

        // Update
        let mut updated = loaded;
        updated.set_name("My Great Novel");
        storage.save_project(&updated).unwrap();

        let reloaded = storage.get_project(updated.id).unwrap();
        assert_eq!(reloaded.name, "My Great Novel");

        // Delete
        assert!(storage.delete_project(project.id).unwrap());
        assert!(storage.get_project(project.id).is_err());
    }

    #[test]
    fn test_list_documents() {
        let storage = test_storage();

        storage
            .save_document(&Document::new("Doc 1", "Content"))
            .unwrap();
        storage
            .save_document(&Document::new("Doc 2", "Content"))
            .unwrap();
        storage
            .save_document(&Document::new("Doc 3", "Content"))
            .unwrap();

        let docs = storage.list_documents().unwrap();
        assert_eq!(docs.len(), 3);
    }

    #[test]
    fn test_list_projects() {
        let storage = test_storage();

        storage.save_project(&Project::new("Project 1")).unwrap();
        storage.save_project(&Project::new("Project 2")).unwrap();

        let projects = storage.list_projects().unwrap();
        assert_eq!(projects.len(), 2);
    }

    #[test]
    fn test_stats() {
        let storage = test_storage();

        storage
            .save_document(&Document::new("Doc", "One two three"))
            .unwrap();
        storage.save_project(&Project::new("Project")).unwrap();

        let stats = storage.stats().unwrap();
        assert_eq!(stats.document_count, 1);
        assert_eq!(stats.project_count, 1);
        assert_eq!(stats.total_words, 3);
    }

    #[test]
    fn test_document_not_found() {
        let storage = test_storage();
        let result = storage.get_document(Uuid::new_v4());
        assert!(matches!(result, Err(Error::DocumentNotFound(_))));
    }

    #[test]
    fn test_project_not_found() {
        let storage = test_storage();
        let result = storage.get_project(Uuid::new_v4());
        assert!(matches!(result, Err(Error::ProjectNotFound(_))));
    }
}
