//! PDF Compile Options
//!
//! Defines the configuration options for PDF compilation.
//! Mirrors the TypeScript CompileOptions interface.

use serde::{Deserialize, Serialize};

/// Page size options
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum PageSize {
    #[default]
    A4,
    Letter,
    A5,
}

impl PageSize {
    /// Get page dimensions in mm
    pub fn dimensions_mm(&self) -> (f32, f32) {
        match self {
            PageSize::A4 => (210.0, 297.0),
            PageSize::Letter => (216.0, 279.0),
            PageSize::A5 => (148.0, 210.0),
        }
    }
}

/// Section ornament types
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum SectionOrnament {
    #[default]
    None,
    Asterisk,
    Fleuron,
    Dinkus,
    Line,
}

/// Drop cap styles
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum DropCapStyle {
    #[default]
    None,
    Simple,
    Fancy,
    Block,
    Outline,
}

/// Text alignment options
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum TextAlign {
    Left,
    Center,
    Right,
    #[default]
    Justify,
}

/// Heading size options
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum HeadingSize {
    Small,
    #[default]
    Medium,
    Large,
}

/// Page margins in mm
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Margins {
    #[serde(default = "default_margin")]
    pub top: f32,
    #[serde(default = "default_margin")]
    pub bottom: f32,
    #[serde(default = "default_margin")]
    pub left: f32,
    #[serde(default = "default_margin_right")]
    pub right: f32,
    #[serde(default)]
    pub gutter: f32,
}

fn default_margin() -> f32 {
    25.0
}

fn default_margin_right() -> f32 {
    20.0
}

impl Default for Margins {
    fn default() -> Self {
        Self {
            top: 25.0,
            bottom: 25.0,
            left: 25.0,
            right: 20.0,
            gutter: 5.0,
        }
    }
}

/// Book metadata
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookMetadata {
    pub title: Option<String>,
    pub author: Option<String>,
    pub publisher: Option<String>,
    pub publication_date: Option<String>,
    pub cover_image: Option<String>,
}

/// Heading style configuration
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct HeadingStyle {
    #[serde(default)]
    pub bold: bool,
    #[serde(default)]
    pub italic: bool,
    #[serde(default)]
    pub underline: bool,
}

/// PDF compile options - mirrors TypeScript CompileOptions
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfCompileOptions {
    /// Document title
    pub title: String,

    /// Include title page
    #[serde(default = "default_true")]
    pub include_title: bool,

    /// Show page numbers
    #[serde(default = "default_true")]
    pub page_numbers: bool,

    /// Base font size in points
    #[serde(default = "default_font_size")]
    pub font_size: f32,

    /// Line height multiplier
    #[serde(default = "default_line_height")]
    pub line_height: f32,

    /// Page size
    #[serde(default)]
    pub page_size: PageSize,

    /// Page margins
    #[serde(default)]
    pub margins: Margins,

    /// Generate table of contents
    #[serde(default)]
    pub generate_toc: bool,

    /// TOC depth (1-3)
    #[serde(default = "default_toc_depth")]
    pub toc_depth: u8,

    /// Section ornament style
    #[serde(default)]
    pub section_ornament: SectionOrnament,

    /// Page break before each chapter
    #[serde(default = "default_true")]
    pub chapter_break: bool,

    /// Drop cap style
    #[serde(default)]
    pub drop_caps: DropCapStyle,

    /// Number of lines for drop cap
    #[serde(default = "default_drop_cap_lines")]
    pub drop_cap_lines: u8,

    /// Header template (e.g., "{title}" or "{author}")
    pub header_template: Option<String>,

    /// Footer template (e.g., "Page {pageNumber}")
    pub footer_template: Option<String>,

    /// Page number to start headers
    #[serde(default = "default_header_start")]
    pub header_start_page: u32,

    /// Book metadata
    #[serde(default)]
    pub metadata: BookMetadata,

    /// Text justification
    #[serde(default)]
    pub text_justify: TextAlign,

    /// First paragraph drop cap only
    #[serde(default)]
    pub first_paragraph_drop_cap: bool,

    /// H1 alignment
    #[serde(default)]
    pub h1_alignment: TextAlign,

    /// H2 alignment
    #[serde(default)]
    pub h2_alignment: TextAlign,

    /// H1 size
    #[serde(default)]
    pub h1_size: HeadingSize,

    /// H2 size
    #[serde(default)]
    pub h2_size: HeadingSize,

    /// H1 style
    #[serde(default)]
    pub h1_style: HeadingStyle,

    /// H2 style
    #[serde(default)]
    pub h2_style: HeadingStyle,

    /// Mirror margins for print
    #[serde(default)]
    pub mirror_margins: bool,
}

fn default_true() -> bool {
    true
}

fn default_font_size() -> f32 {
    12.0
}

fn default_line_height() -> f32 {
    1.5
}

fn default_toc_depth() -> u8 {
    2
}

fn default_drop_cap_lines() -> u8 {
    3
}

fn default_header_start() -> u32 {
    2
}

impl Default for PdfCompileOptions {
    fn default() -> Self {
        Self {
            title: String::from("Untitled"),
            include_title: true,
            page_numbers: true,
            font_size: 12.0,
            line_height: 1.5,
            page_size: PageSize::A4,
            margins: Margins::default(),
            generate_toc: false,
            toc_depth: 2,
            section_ornament: SectionOrnament::None,
            chapter_break: true,
            drop_caps: DropCapStyle::None,
            drop_cap_lines: 3,
            header_template: None,
            footer_template: Some("Page {pageNumber}".to_string()),
            header_start_page: 2,
            metadata: BookMetadata::default(),
            text_justify: TextAlign::Justify,
            first_paragraph_drop_cap: false,
            h1_alignment: TextAlign::Center,
            h2_alignment: TextAlign::Left,
            h1_size: HeadingSize::Large,
            h2_size: HeadingSize::Medium,
            h1_style: HeadingStyle {
                bold: true,
                italic: false,
                underline: false,
            },
            h2_style: HeadingStyle {
                bold: true,
                italic: false,
                underline: false,
            },
            mirror_margins: false,
        }
    }
}

/// A document to compile
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompileDocument {
    pub id: String,
    pub title: String,
    pub content: String,
    pub level: Option<u8>,
}

/// TOC entry for tracking during compilation
#[derive(Debug, Clone)]
pub struct TocEntry {
    pub title: String,
    pub level: u8,
    pub page: u32,
}
