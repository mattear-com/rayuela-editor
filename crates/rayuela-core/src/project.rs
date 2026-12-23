//! Project and Binder models for Rayuela Editor
//!
//! A Project is the top-level container for a writing work (novel, screenplay, etc.).
//! It contains a Binder, which is a tree structure for organizing documents and folders.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// A Rayuela project - the top-level container for a writing work.
///
/// Projects contain:
/// - A binder (tree of folders and documents)
/// - Project-level metadata
/// - Settings and preferences
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Project {
    /// Unique identifier
    pub id: Uuid,

    /// Project name (e.g., "My Novel")
    pub name: String,

    /// Root of the binder tree (always a folder)
    pub binder: BinderNode,

    /// Project description
    pub description: Option<String>,

    /// When the project was created
    pub created_at: DateTime<Utc>,

    /// When the project was last modified
    pub updated_at: DateTime<Utc>,

    /// Project settings
    pub settings: ProjectSettings,
}

/// Settings for a project
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
pub struct ProjectSettings {
    /// Default document type for new documents
    pub default_content_type: Option<String>,

    /// Target word count for the entire project
    pub target_word_count: Option<usize>,

    /// Project-level labels available for documents
    pub available_labels: Vec<String>,

    /// Project-level statuses available for documents
    pub available_statuses: Vec<String>,
}

/// A node in the binder tree - either a folder or a document reference.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum BinderNode {
    /// A folder that can contain other nodes
    Folder {
        /// Unique identifier
        id: Uuid,
        /// Folder name
        name: String,
        /// Child nodes (documents or sub-folders)
        children: Vec<BinderNode>,
        /// Whether the folder is expanded in the UI
        #[serde(default)]
        expanded: bool,
    },

    /// A reference to a document
    Document {
        /// Document ID (references a Document in storage)
        id: Uuid,
        /// Cached title for display (synced with Document.title)
        title: String,
    },
}

impl Project {
    /// Create a new project with the given name.
    ///
    /// The project is created with a root "Manuscript" folder,
    /// a "Research" folder, and a "Trash" folder (Scrivener-style).
    ///
    /// # Example
    ///
    /// ```rust
    /// use rayuela_core::Project;
    ///
    /// let project = Project::new("My Novel");
    /// assert_eq!(project.name, "My Novel");
    /// ```
    pub fn new(name: impl Into<String>) -> Self {
        let now = Utc::now();

        Self {
            id: Uuid::new_v4(),
            name: name.into(),
            binder: BinderNode::Folder {
                id: Uuid::new_v4(),
                name: "Binder".to_string(),
                children: vec![
                    BinderNode::new_folder("Manuscript"),
                    BinderNode::new_folder("Research"),
                    BinderNode::new_folder("Trash"),
                ],
                expanded: true,
            },
            description: None,
            created_at: now,
            updated_at: now,
            settings: ProjectSettings {
                available_labels: vec![
                    "Idea".to_string(),
                    "To Do".to_string(),
                    "First Draft".to_string(),
                    "Revised Draft".to_string(),
                    "Final Draft".to_string(),
                ],
                available_statuses: vec![
                    "Draft".to_string(),
                    "In Progress".to_string(),
                    "Complete".to_string(),
                ],
                ..Default::default()
            },
        }
    }

    /// Update the project name.
    pub fn set_name(&mut self, name: impl Into<String>) {
        self.name = name.into();
        self.updated_at = Utc::now();
    }

    /// Set the project description.
    pub fn set_description(&mut self, description: impl Into<String>) {
        self.description = Some(description.into());
        self.updated_at = Utc::now();
    }

    /// Add a document to a folder in the binder.
    ///
    /// Returns `true` if the folder was found and the document was added.
    pub fn add_document_to_folder(
        &mut self,
        folder_id: Uuid,
        doc_id: Uuid,
        title: impl Into<String>,
    ) -> bool {
        let node = BinderNode::Document {
            id: doc_id,
            title: title.into(),
        };

        if self.binder.add_child(folder_id, node) {
            self.updated_at = Utc::now();
            true
        } else {
            false
        }
    }

    /// Create a new folder in the binder.
    ///
    /// Returns the new folder's ID if the parent was found, `None` otherwise.
    pub fn create_folder(&mut self, parent_id: Uuid, name: impl Into<String>) -> Option<Uuid> {
        let folder = BinderNode::new_folder(name);
        let new_id = folder.id();

        if self.binder.add_child(parent_id, folder) {
            self.updated_at = Utc::now();
            Some(new_id)
        } else {
            None
        }
    }

    /// Remove a node from the binder by ID.
    ///
    /// Returns `true` if the node was found and removed.
    pub fn remove_node(&mut self, node_id: Uuid) -> bool {
        if self.binder.remove_child(node_id) {
            self.updated_at = Utc::now();
            true
        } else {
            false
        }
    }

    /// Find a node in the binder by ID.
    pub fn find_node(&self, node_id: Uuid) -> Option<&BinderNode> {
        self.binder.find(node_id)
    }

    /// Find a mutable node in the binder by ID.
    pub fn find_node_mut(&mut self, node_id: Uuid) -> Option<&mut BinderNode> {
        self.binder.find_mut(node_id)
    }

    /// Get all document IDs in the project.
    pub fn all_document_ids(&self) -> Vec<Uuid> {
        self.binder.collect_document_ids()
    }

    /// Get the root binder node ID.
    pub fn root_id(&self) -> Uuid {
        self.binder.id()
    }
}

impl BinderNode {
    /// Create a new folder node.
    pub fn new_folder(name: impl Into<String>) -> Self {
        Self::Folder {
            id: Uuid::new_v4(),
            name: name.into(),
            children: Vec::new(),
            expanded: false,
        }
    }

    /// Create a new document reference node.
    pub fn new_document(doc_id: Uuid, title: impl Into<String>) -> Self {
        Self::Document {
            id: doc_id,
            title: title.into(),
        }
    }

    /// Get the ID of this node.
    pub fn id(&self) -> Uuid {
        match self {
            Self::Folder { id, .. } => *id,
            Self::Document { id, .. } => *id,
        }
    }

    /// Get the name/title of this node.
    pub fn name(&self) -> &str {
        match self {
            Self::Folder { name, .. } => name,
            Self::Document { title, .. } => title,
        }
    }

    /// Check if this node is a folder.
    pub fn is_folder(&self) -> bool {
        matches!(self, Self::Folder { .. })
    }

    /// Check if this node is a document.
    pub fn is_document(&self) -> bool {
        matches!(self, Self::Document { .. })
    }

    /// Find a node by ID in this subtree.
    pub fn find(&self, target_id: Uuid) -> Option<&Self> {
        if self.id() == target_id {
            return Some(self);
        }

        if let Self::Folder { children, .. } = self {
            for child in children {
                if let Some(found) = child.find(target_id) {
                    return Some(found);
                }
            }
        }

        None
    }

    /// Find a mutable node by ID in this subtree.
    pub fn find_mut(&mut self, target_id: Uuid) -> Option<&mut Self> {
        if self.id() == target_id {
            return Some(self);
        }

        if let Self::Folder { children, .. } = self {
            for child in children {
                if let Some(found) = child.find_mut(target_id) {
                    return Some(found);
                }
            }
        }

        None
    }

    /// Add a child node to a folder.
    ///
    /// Returns `true` if the target folder was found and the child was added.
    pub fn add_child(&mut self, folder_id: Uuid, child: BinderNode) -> bool {
        if let Some(folder) = self.find_mut(folder_id) {
            if let Self::Folder { children, .. } = folder {
                children.push(child);
                return true;
            }
        }
        false
    }

    /// Remove a child node by ID.
    ///
    /// Returns `true` if the node was found and removed.
    pub fn remove_child(&mut self, target_id: Uuid) -> bool {
        if let Self::Folder { children, .. } = self {
            // Check direct children
            if let Some(pos) = children.iter().position(|c| c.id() == target_id) {
                children.remove(pos);
                return true;
            }

            // Recurse into child folders
            for child in children {
                if child.remove_child(target_id) {
                    return true;
                }
            }
        }
        false
    }

    /// Move a node to a new position within a folder.
    ///
    /// Returns `true` if the move was successful.
    pub fn move_node(&mut self, node_id: Uuid, new_parent_id: Uuid, position: usize) -> bool {
        // First, find and remove the node
        let node = self.extract_node(node_id);

        if let Some(extracted) = node {
            // Then add it to the new parent at the specified position
            if let Some(new_parent) = self.find_mut(new_parent_id) {
                if let Self::Folder { children, .. } = new_parent {
                    let insert_pos = position.min(children.len());
                    children.insert(insert_pos, extracted);
                    return true;
                }
            }
        }
        false
    }

    /// Extract (remove and return) a node by ID.
    fn extract_node(&mut self, target_id: Uuid) -> Option<BinderNode> {
        if let Self::Folder { children, .. } = self {
            // Check direct children
            if let Some(pos) = children.iter().position(|c| c.id() == target_id) {
                return Some(children.remove(pos));
            }

            // Recurse into child folders
            for child in children {
                if let Some(extracted) = child.extract_node(target_id) {
                    return Some(extracted);
                }
            }
        }
        None
    }

    /// Collect all document IDs in this subtree.
    pub fn collect_document_ids(&self) -> Vec<Uuid> {
        let mut ids = Vec::new();
        self.collect_document_ids_recursive(&mut ids);
        ids
    }

    fn collect_document_ids_recursive(&self, ids: &mut Vec<Uuid>) {
        match self {
            Self::Folder { children, .. } => {
                for child in children {
                    child.collect_document_ids_recursive(ids);
                }
            }
            Self::Document { id, .. } => {
                ids.push(*id);
            }
        }
    }

    /// Count total nodes in this subtree (including self).
    pub fn count_nodes(&self) -> usize {
        match self {
            Self::Folder { children, .. } => {
                1 + children.iter().map(|c| c.count_nodes()).sum::<usize>()
            }
            Self::Document { .. } => 1,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_new_project() {
        let project = Project::new("My Novel");
        assert_eq!(project.name, "My Novel");

        // Should have default folders
        if let BinderNode::Folder { children, .. } = &project.binder {
            assert_eq!(children.len(), 3); // Manuscript, Research, Trash
            assert_eq!(children[0].name(), "Manuscript");
            assert_eq!(children[1].name(), "Research");
            assert_eq!(children[2].name(), "Trash");
        } else {
            panic!("Root should be a folder");
        }
    }

    #[test]
    fn test_add_document() {
        let mut project = Project::new("Test");
        let manuscript_id = if let BinderNode::Folder { children, .. } = &project.binder {
            children[0].id() // Manuscript folder
        } else {
            panic!("Root should be a folder");
        };

        let doc_id = Uuid::new_v4();
        assert!(project.add_document_to_folder(manuscript_id, doc_id, "Chapter 1"));

        // Verify the document was added
        let doc_ids = project.all_document_ids();
        assert_eq!(doc_ids.len(), 1);
        assert_eq!(doc_ids[0], doc_id);
    }

    #[test]
    fn test_create_folder() {
        let mut project = Project::new("Test");
        let manuscript_id = if let BinderNode::Folder { children, .. } = &project.binder {
            children[0].id()
        } else {
            panic!("Root should be a folder");
        };

        let new_folder_id = project
            .create_folder(manuscript_id, "Act 1")
            .expect("Should create folder");

        let folder = project
            .find_node(new_folder_id)
            .expect("Should find folder");
        assert_eq!(folder.name(), "Act 1");
        assert!(folder.is_folder());
    }

    #[test]
    fn test_remove_node() {
        let mut project = Project::new("Test");
        let manuscript_id = if let BinderNode::Folder { children, .. } = &project.binder {
            children[0].id()
        } else {
            panic!("Root should be a folder");
        };

        let doc_id = Uuid::new_v4();
        project.add_document_to_folder(manuscript_id, doc_id, "To Delete");

        assert!(project.remove_node(doc_id));
        assert!(project.find_node(doc_id).is_none());
    }

    #[test]
    fn test_binder_node_serialization() {
        let folder = BinderNode::new_folder("Test Folder");
        let json = serde_json::to_string(&folder).unwrap();
        let deserialized: BinderNode = serde_json::from_str(&json).unwrap();
        assert_eq!(folder, deserialized);
    }

    #[test]
    fn test_move_node() {
        let mut project = Project::new("Test");

        let (manuscript_id, research_id) =
            if let BinderNode::Folder { children, .. } = &project.binder {
                (children[0].id(), children[1].id())
            } else {
                panic!("Root should be a folder");
            };

        // Add a document to Manuscript
        let doc_id = Uuid::new_v4();
        project.add_document_to_folder(manuscript_id, doc_id, "Doc");

        // Move it to Research
        assert!(project.binder.move_node(doc_id, research_id, 0));

        // Verify it's in Research now
        let research = project.find_node(research_id).unwrap();
        if let BinderNode::Folder { children, .. } = research {
            assert_eq!(children.len(), 1);
            assert_eq!(children[0].id(), doc_id);
        } else {
            panic!("Research should be a folder");
        }
    }

    #[test]
    fn test_count_nodes() {
        let project = Project::new("Test");
        // Root (1) + 3 folders = 4
        assert_eq!(project.binder.count_nodes(), 4);
    }
}
