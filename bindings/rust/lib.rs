//! This crate provides LikeC4 language support for the [tree-sitter] parsing library.
//!
//! The grammar is generated directly from `likec4/likec4`'s Langium grammar (`like-c4.langium`);
//! see `UPSTREAM` for the exact upstream commit.
//!
//! [tree-sitter]: https://tree-sitter.github.io/

use tree_sitter_language::LanguageFn;

extern "C" {
    fn tree_sitter_likec4() -> *const ();
}

/// The tree-sitter [`LanguageFn`] for LikeC4.
pub const LANGUAGE: LanguageFn = unsafe { LanguageFn::from_raw(tree_sitter_likec4) };

/// The content of the [`node-types.json`] file for this grammar.
///
/// [`node-types.json`]: https://tree-sitter.github.io/tree-sitter/using-parsers/6-static-node-types
pub const NODE_TYPES: &str = include_str!("../../src/node-types.json");

#[cfg(test)]
mod tests {
    use super::LANGUAGE;

    #[test]
    fn can_load_and_parse_likec4() {
        let mut parser = tree_sitter::Parser::new();
        parser
            .set_language(&LANGUAGE.into())
            .expect("Error loading LikeC4 parser");

        let source = r#"
            specification {
              element service
              tag core
            }
            model {
              cloud = service 'Cloud' {
                backend = service 'Backend'
              }
            }
            views {
              view overview {
                include *
              }
            }
            diff rfc1 'Add fraud check' {
              add {
                fraud = service 'Fraud'
              }
            }
        "#;
        let tree = parser.parse(source, None).expect("Failed to parse LikeC4");
        assert!(
            !tree.root_node().has_error(),
            "Parse error: {}",
            tree.root_node().to_sexp()
        );
    }
}
