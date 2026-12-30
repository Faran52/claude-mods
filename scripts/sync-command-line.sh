#!/bin/sh
# Writes the files the command-line and context-ceiling mods take from linteljs, their one hand-written source.
#   sync-command-line.sh [linteljs folder]          regenerate
#   sync-command-line.sh --check [linteljs folder]  fail when a generated file differs from linteljs
set -eu
check=false
[ "${1:-}" = --check ] && { check=true; shift; }
here=$(cd "$(dirname "$0")/.." && pwd)
src="${1:-${LINTELJS_DIR:-$HOME/Projects/linteljs}}/packages/create/templates/project/plugins/linteljs/hooks"
status=0

# generate <source file> <target file>: the header, then the source with imports made extensionless and the
# state's plugin name set to the target mod's.
generate() {
  from="$src/$1"
  to="$here/$2"
  mod="${2%%/*}"
  [ -f "$from" ] || { echo "sync: $from not found" >&2; exit 2; }
  tmp=$(mktemp)
  { printf '// Generated from linteljs %s by scripts/sync-command-line.sh. Do not edit: change linteljs and sync.\n' "$1"
    sed -e "s#from '\(\./[A-Za-z]*\)\.tsx\{0,1\}'#from '\1'#" -e "s#from '\.\./command-parser/constants\.ts'#from './commandParserConstants'#" -e "s#from '\.\./types/index\.d\.ts'#from '../../types'#" -e "s#plugin: 'linteljs'#plugin: '$mod'#" "$from"; } > "$tmp"
  if $check; then
    cmp -s "$tmp" "$to" || { echo "sync: $2 differs from linteljs $1; run scripts/sync-command-line.sh" >&2; status=1; }
    rm -f "$tmp"
  else
    mkdir -p "$(dirname "$to")"
    mv "$tmp" "$to"
  fi
}

generate command-parser/constants.ts command-line/hooks/generated/commandParserConstants.ts
generate utils/commandParserUtils.ts command-line/hooks/generated/commandParserUtils.ts
generate utils/gitSafetyUtils.ts command-line/hooks/generated/gitSafetyUtils.ts
generate contextCeiling.tsx context-ceiling/hooks/generated/contextCeiling.tsx
generate constants.ts context-ceiling/hooks/generated/constants.ts
exit $status
