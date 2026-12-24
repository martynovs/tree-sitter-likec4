# tree-sitter-likec4

A [tree-sitter](https://tree-sitter.github.io/) grammar and Rust crate for [LikeC4](https://github.com/likec4/likec4), generated directly from LikeC4's official Langium grammar (`packages/language-server/src/like-c4.langium`).

## Usage (Rust)

```rust
let mut parser = tree_sitter::Parser::new();
parser.set_language(&tree_sitter_likec4::LANGUAGE.into()).unwrap();
let tree = parser.parse("model { a = component 'A' }", None).unwrap();
assert!(!tree.root_node().has_error());
```

## Refreshing from upstream `likec4/likec4`

Tools are pinned in `mise.toml` (`mise install`):

```sh
just sync <likec4-commit>
just test
just publish-dry-run
```

`just sync` translates `like-c4.langium` into `grammar.js`, runs `tree-sitter generate`, updates `UPSTREAM` and `LICENSE`, and verifies that every `.c4` and `.likec4` file in `likec4/likec4` parses without errors.

## Licence

MIT (matching upstream [likec4/likec4](https://github.com/likec4/likec4)). See [LICENSE](LICENSE) and [UPSTREAM](UPSTREAM).
