#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
BIN_DIR="${WFR_BIN_DIR:-"$HOME/.local/bin"}"
WFR_BIN="$BIN_DIR/wfr"
WORKFLOW_RADAR_BIN="$BIN_DIR/workflow-radar"

mkdir -p "$BIN_DIR"

cat > "$WFR_BIN" <<EOF
#!/usr/bin/env bash
set -euo pipefail
cd "$PROJECT_ROOT"

if [ ! -x "./node_modules/.bin/tsx" ]; then
  echo "Workflow Radar dependencies are not installed." >&2
  echo "Run: pnpm install" >&2
  exit 1
fi

exec ./node_modules/.bin/tsx scripts/workflow-radar/src/index.ts "\$@"
EOF

chmod +x "$WFR_BIN"
ln -sf "$WFR_BIN" "$WORKFLOW_RADAR_BIN"

echo "Installed:"
echo "  $WFR_BIN"
echo "  $WORKFLOW_RADAR_BIN -> $WFR_BIN"

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    echo
    echo "Warning: $BIN_DIR is not in PATH."
    echo "Add this to your shell profile, then restart your terminal:"
    echo "  export PATH=\"$BIN_DIR:\$PATH\""
    ;;
esac

echo
echo "Start Workflow Radar with:"
echo "  wfr"
