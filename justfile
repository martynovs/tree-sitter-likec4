default:
    @just --list

# Regenerate grammar.js and src/parser.c from likec4/likec4 at <commit>, and verify all upstream .c4/.likec4 files.
sync commit:
    scripts/sync-likec4.sh {{ commit }}

# Run Rust crate tests.
test:
    cargo test

# Verify the crate packages cleanly for crates.io.
publish-dry-run:
    cargo publish --dry-run --allow-dirty
