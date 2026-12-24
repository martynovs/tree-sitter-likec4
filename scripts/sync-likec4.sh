#!/usr/bin/env bash
# Regenerate grammar.js and src/parser.c from likec4/likec4's like-c4.langium, and verify against all
# .c4/.likec4 files in that commit.
#   scripts/sync-likec4.sh <commit>
set -euo pipefail
commit=${1:?commit in https://github.com/likec4/likec4}
repository="https://github.com/likec4/likec4"
scratch="tmp/likec4"

mkdir -p tmp
if [ ! -d "$scratch/.git" ]; then git clone --depth 1 -q "$repository" "$scratch"; fi
git -C "$scratch" fetch --depth 1 -q origin "$commit"
git -C "$scratch" checkout -q "$commit"

node scripts/langium-to-treesitter.mjs "$scratch/packages/language-server/src/like-c4.langium" grammar.js
tree-sitter generate
cp "$scratch/LICENSE" LICENSE

short=$(git -C "$scratch" rev-parse --short "$commit")
printf 'repository: %s\ncommit: %s\nlicense: MIT\nrefresh: just sync %s\n' \
    "$repository" "$short" "$commit" > UPSTREAM

files=$(git -C "$scratch" ls-files "*.c4" "*.likec4" | sed "s|^|$scratch/|")
tree-sitter parse -q --stat $files
rm -f src/grammar.json
echo "synced tree-sitter-likec4 from $repository@$short"
