//! # Rayuela WASM - PDF Compiler
//!
//! WebAssembly bindings for Rayuela PDF Compiler.
//! This module provides PDF generation capabilities for browser use.
//!
//! ## Usage in JavaScript
//!
//! ```javascript
//! import init, { compile_pdf } from 'rayuela-wasm';
//!
//! async function main() {
//!     await init();
//!     
//!     // Compile to PDF
//!     const pdfBytes = compile_pdf(documents, options);
//!     const blob = new Blob([pdfBytes], { type: 'application/pdf' });
//!     const url = URL.createObjectURL(blob);
//!     window.open(url);
//! }
//! ```

mod pdf;

use pdf::{compile_to_pdf_bytes, CompileDocument, PdfCompileOptions};
use wasm_bindgen::prelude::*;

/// Initialize panic hook for better error messages in browser console.
#[wasm_bindgen(start)]
pub fn init() {
    console_error_panic_hook::set_once();
}

/// Compile documents to PDF
///
/// # Arguments
/// * `documents` - Array of documents with id, title, content, and level
/// * `options` - PDF compile options (pageSize, margins, fonts, etc.)
///
/// # Returns
/// PDF file as bytes (Uint8Array in JS)
#[wasm_bindgen(js_name = compilePdf)]
pub fn compile_pdf(documents: JsValue, options: JsValue) -> Result<Vec<u8>, JsError> {
    // Parse documents
    let docs: Vec<CompileDocument> = serde_wasm_bindgen::from_value(documents)
        .map_err(|e| JsError::new(&format!("Invalid documents: {}", e)))?;

    // Parse options
    let opts: PdfCompileOptions = serde_wasm_bindgen::from_value(options)
        .map_err(|e| JsError::new(&format!("Invalid options: {}", e)))?;

    // Compile
    compile_to_pdf_bytes(&docs, opts)
        .map_err(|e| JsError::new(&format!("PDF compilation failed: {}", e)))
}

/// Get default PDF compile options
#[wasm_bindgen(js_name = getDefaultPdfOptions)]
pub fn get_default_pdf_options() -> Result<JsValue, JsError> {
    let opts = PdfCompileOptions::default();
    serde_wasm_bindgen::to_value(&opts)
        .map_err(|e| JsError::new(&format!("Serialization failed: {}", e)))
}

/// Library version
#[wasm_bindgen(js_name = getVersion)]
pub fn get_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}
