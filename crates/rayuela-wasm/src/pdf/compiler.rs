//! PDF Compiler Implementation with Unicode Support
//!
//! Uses printpdf 0.9 to generate professional-quality PDFs.
//! Embeds Noto Sans fonts for full Unicode support.

use super::options::*;
use printpdf::deserialize::PdfWarnMsg;
use printpdf::font::{ParsedFont, PdfFont, PdfFontParseWarning};
use printpdf::graphics::Point;
use printpdf::ops::{Op, PdfFontHandle, PdfPage};
use printpdf::serialize::PdfSaveOptions;
use printpdf::text::TextItem;
use printpdf::units::{Mm, Pt};
use printpdf::{FontId, PdfDocument};

/// Embedded Noto Sans Regular font bytes
const NOTO_SANS_REGULAR: &[u8] = include_bytes!("../../fonts/NotoSans-Regular.ttf");
/// Embedded Noto Sans Bold font bytes  
const NOTO_SANS_BOLD: &[u8] = include_bytes!("../../fonts/NotoSans-Bold.ttf");

/// mm to points conversion
const MM_TO_PT: f32 = 2.834645669;

/// Result type for PDF operations
pub type PdfResult<T> = Result<T, PdfError>;

/// PDF compilation errors
#[derive(Debug)]
pub enum PdfError {
    FontLoading(String),
}

impl std::fmt::Display for PdfError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            PdfError::FontLoading(msg) => write!(f, "Font loading error: {}", msg),
        }
    }
}

impl std::error::Error for PdfError {}

/// Font IDs for reference
const NOTO_REGULAR_ID: &str = "NotoSansRegular";
const NOTO_BOLD_ID: &str = "NotoSansBold";

/// PDF Compiler using printpdf 0.9 with Unicode fonts
pub struct PdfCompiler {
    options: PdfCompileOptions,
    pages: Vec<PdfPage>,
    current_ops: Vec<Op>,
    y_position: f32,
    page_number: u32,
    toc_entries: Vec<TocEntry>,
    page_width_mm: f32,
    page_height_mm: f32,
    margin_left: f32,
    _margin_right: f32,
    margin_top: f32,
    margin_bottom: f32,
    content_width: f32,
    font_regular: PdfFont,
    font_bold: PdfFont,
}

impl PdfCompiler {
    /// Create a new PDF compiler with embedded fonts
    pub fn new(options: PdfCompileOptions) -> PdfResult<Self> {
        let (width_mm, height_mm) = options.page_size.dimensions_mm();

        let margin_left = (options.margins.left + options.margins.gutter) * MM_TO_PT;
        let margin_right = options.margins.right * MM_TO_PT;
        let margin_top = options.margins.top * MM_TO_PT;
        let margin_bottom = options.margins.bottom * MM_TO_PT;
        let content_width = (width_mm * MM_TO_PT) - margin_left - margin_right;

        // Load embedded fonts
        let mut warnings = Vec::<PdfFontParseWarning>::new();

        let parsed_regular = ParsedFont::from_bytes(NOTO_SANS_REGULAR, 0, &mut warnings)
            .ok_or_else(|| {
                PdfError::FontLoading("Failed to parse Noto Sans Regular".to_string())
            })?;

        let parsed_bold = ParsedFont::from_bytes(NOTO_SANS_BOLD, 0, &mut warnings)
            .ok_or_else(|| PdfError::FontLoading("Failed to parse Noto Sans Bold".to_string()))?;

        Ok(Self {
            options,
            pages: Vec::new(),
            current_ops: Vec::new(),
            y_position: height_mm * MM_TO_PT - margin_top,
            page_number: 0,
            toc_entries: Vec::new(),
            page_width_mm: width_mm,
            page_height_mm: height_mm,
            margin_left,
            _margin_right: margin_right,
            margin_top,
            margin_bottom,
            content_width,
            font_regular: PdfFont::new(parsed_regular),
            font_bold: PdfFont::new(parsed_bold),
        })
    }

    /// Compile documents to PDF
    pub fn compile(&mut self, documents: &[CompileDocument]) -> PdfResult<()> {
        self.add_page();

        if self.options.include_title {
            self.render_title_page();
            self.add_page();
        }

        for doc in documents {
            if self.options.chapter_break && self.page_number > 1 {
                self.add_page();
            }

            let title = doc.title.clone();
            let level = doc.level.unwrap_or(1);
            self.render_document_title(&title, level);

            let content = doc.content.clone();
            self.render_content(&content);
        }

        if self.options.generate_toc && !self.toc_entries.is_empty() {
            self.render_toc();
        }

        self.finalize_current_page();
        Ok(())
    }

    /// Export PDF to bytes
    pub fn export(self) -> PdfResult<Vec<u8>> {
        let mut doc = PdfDocument::new(&self.options.title);

        // Add fonts to resources
        let regular_id = FontId(NOTO_REGULAR_ID.to_string());
        let bold_id = FontId(NOTO_BOLD_ID.to_string());

        doc.resources
            .fonts
            .map
            .insert(regular_id, self.font_regular);
        doc.resources.fonts.map.insert(bold_id, self.font_bold);

        doc.pages = self.pages;

        let opts = PdfSaveOptions::default();
        let mut warnings = Vec::<PdfWarnMsg>::new();
        let bytes = doc.save(&opts, &mut warnings);
        Ok(bytes)
    }

    fn finalize_current_page(&mut self) {
        if !self.current_ops.is_empty() {
            let page = PdfPage::new(
                Mm(self.page_width_mm),
                Mm(self.page_height_mm),
                std::mem::take(&mut self.current_ops),
            );
            self.pages.push(page);
        }
    }

    fn add_page(&mut self) {
        self.finalize_current_page();
        self.y_position = self.page_height_mm * MM_TO_PT - self.margin_top;
        self.page_number += 1;

        if self.page_number >= self.options.header_start_page {
            self.render_header_footer();
        }
    }

    fn check_page_break(&mut self, needed_height: f32) {
        if self.y_position - needed_height < self.margin_bottom {
            self.add_page();
        }
    }

    /// Add text using embedded Unicode fonts
    fn add_text(&mut self, text: &str, x: f32, y: f32, font_size: f32, bold: bool) {
        let font_id = if bold {
            FontId(NOTO_BOLD_ID.to_string())
        } else {
            FontId(NOTO_REGULAR_ID.to_string())
        };

        self.current_ops.push(Op::StartTextSection);
        self.current_ops.push(Op::SetTextCursor {
            pos: Point { x: Pt(x), y: Pt(y) },
        });
        self.current_ops.push(Op::SetFont {
            font: PdfFontHandle::External(font_id),
            size: Pt(font_size),
        });
        self.current_ops.push(Op::ShowText {
            items: vec![TextItem::Text(text.to_string())],
        });
        self.current_ops.push(Op::EndTextSection);
    }

    fn render_title_page(&mut self) {
        let title = self
            .options
            .metadata
            .title
            .clone()
            .unwrap_or_else(|| self.options.title.clone());

        let center_x = self.page_width_mm * MM_TO_PT / 2.0;
        let title_y = self.page_height_mm * MM_TO_PT * 0.6;

        self.add_text(&title, center_x, title_y, 28.0, true);

        if let Some(author) = self.options.metadata.author.clone() {
            let author_y = self.page_height_mm * MM_TO_PT * 0.5;
            self.add_text(&author, center_x, author_y, 18.0, false);
        }

        if let Some(publisher) = self.options.metadata.publisher.clone() {
            let pub_y = self.margin_bottom + 30.0;
            self.add_text(&publisher, center_x, pub_y, 12.0, false);
        }
    }

    fn render_document_title(&mut self, title: &str, level: u8) {
        if level <= self.options.toc_depth {
            self.toc_entries.push(TocEntry {
                title: title.to_string(),
                level,
                page: self.page_number,
            });
        }

        let base_size = self.options.font_size;
        let font_size = match level {
            1 => base_size * 2.0,
            2 => base_size * 1.5,
            3 => base_size * 1.25,
            _ => base_size * 1.1,
        };

        if level > 1 && self.options.section_ornament != SectionOrnament::None {
            self.render_ornament();
        }

        let line_spacing = self.options.line_height * self.options.font_size;
        self.check_page_break(font_size + line_spacing * 2.0);
        self.y_position -= line_spacing * 1.5;

        self.add_text(title, self.margin_left, self.y_position, font_size, true);
        self.y_position -= font_size + line_spacing;
    }

    fn render_ornament(&mut self) {
        let ornament = match self.options.section_ornament {
            SectionOrnament::Asterisk | SectionOrnament::Dinkus => "* * *",
            SectionOrnament::Fleuron => "❧",
            SectionOrnament::Line => "———",
            SectionOrnament::None => return,
        };

        let line_spacing = self.options.line_height * self.options.font_size;
        self.y_position -= line_spacing;

        let center_x = self.page_width_mm * MM_TO_PT / 2.0;
        self.add_text(
            ornament,
            center_x,
            self.y_position,
            self.options.font_size,
            false,
        );
        self.y_position -= line_spacing;
    }

    fn render_content(&mut self, html: &str) {
        let plain = strip_html_tags(html);
        let line_spacing = self.options.line_height * self.options.font_size;
        let char_width = self.options.font_size * 0.5;
        let lines = wrap_text(&plain, self.content_width, char_width);

        for line in lines {
            self.check_page_break(line_spacing * 2.0);

            if line.trim().is_empty() {
                self.y_position -= line_spacing;
                continue;
            }

            self.add_text(
                &line,
                self.margin_left,
                self.y_position,
                self.options.font_size,
                false,
            );
            self.y_position -= line_spacing;
        }
    }

    fn render_header_footer(&mut self) {
        if let Some(footer) = &self.options.footer_template {
            let text = parse_template(footer, &self.options, self.page_number);
            let center_x = self.page_width_mm * MM_TO_PT / 2.0;
            let footer_y = self.margin_bottom / 2.0;
            self.add_text(&text, center_x, footer_y, 10.0, false);
        }

        if let Some(header) = &self.options.header_template {
            let text = parse_template(header, &self.options, self.page_number);
            let center_x = self.page_width_mm * MM_TO_PT / 2.0;
            let header_y = self.page_height_mm * MM_TO_PT - self.margin_top / 2.0;
            self.add_text(&text, center_x, header_y, 10.0, false);
        }
    }

    fn render_toc(&mut self) {
        self.add_page();
        self.add_text(
            "Tabla de Contenidos",
            self.margin_left,
            self.y_position,
            18.0,
            true,
        );
        self.y_position -= 30.0;

        for entry in &self.toc_entries.clone() {
            let indent = (entry.level as f32 - 1.0) * 20.0;
            let text = format!("{}......{}", entry.title, entry.page);
            self.add_text(
                &text,
                self.margin_left + indent,
                self.y_position,
                12.0,
                false,
            );
            self.y_position -= 18.0;
        }
    }
}

fn strip_html_tags(html: &str) -> String {
    let mut result = String::new();
    let mut in_tag = false;

    for c in html.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => result.push(c),
            _ => {}
        }
    }
    result
}

fn wrap_text(text: &str, max_width: f32, char_width: f32) -> Vec<String> {
    let max_chars = (max_width / char_width) as usize;
    let mut lines = Vec::new();
    let mut current_line = String::new();

    for word in text.split_whitespace() {
        if current_line.is_empty() {
            current_line = word.to_string();
        } else if current_line.len() + word.len() + 1 <= max_chars {
            current_line.push(' ');
            current_line.push_str(word);
        } else {
            lines.push(current_line);
            current_line = word.to_string();
        }
    }

    if !current_line.is_empty() {
        lines.push(current_line);
    }
    lines
}

fn parse_template(template: &str, options: &PdfCompileOptions, page_number: u32) -> String {
    template
        .replace("{pageNumber}", &page_number.to_string())
        .replace(
            "{title}",
            options.metadata.title.as_deref().unwrap_or(&options.title),
        )
        .replace("{author}", options.metadata.author.as_deref().unwrap_or(""))
}

/// Main entry point
pub fn compile_to_pdf_bytes(
    documents: &[CompileDocument],
    options: PdfCompileOptions,
) -> PdfResult<Vec<u8>> {
    let mut compiler = PdfCompiler::new(options)?;
    compiler.compile(documents)?;
    compiler.export()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_strip_html_tags() {
        assert_eq!(strip_html_tags("<p>Hello</p>"), "Hello");
    }

    #[test]
    fn test_font_loading() {
        let mut warnings = Vec::new();
        let font = ParsedFont::from_bytes(NOTO_SANS_REGULAR, 0, &mut warnings);
        assert!(font.is_some(), "Noto Sans Regular should load");
    }

    #[test]
    fn test_page_size() {
        assert_eq!(PageSize::A4.dimensions_mm(), (210.0, 297.0));
    }
}
