//! PDF Compiler Module
//!
//! Compiles documents to PDF using printpdf, with full Unicode support
//! through embedded Noto Sans fonts.

mod compiler;
mod options;

pub use compiler::*;
pub use options::*;
