#!/usr/bin/env bash
# Simulates a full Claude Code session with Ralph blocking pattern
# Usage: ./test-session.sh
# Requires: server running at localhost:3847

set -e

BASE="http://127.0.0.1:3847"
SESSION="test-$(date +%s)"

echo "=== Agent Office Test Session ==="
echo "Session ID: $SESSION"
echo ""

# Check server is running
if ! curl -s "$BASE/health" >/dev/null 2>&1; then
  echo "Starting server..."
  cd "$(dirname "$0")"
  node server/index.js &
  sleep 2
fi

post_event() {
  local event="$1"
  local tool="$2"
  local extra="$3"

  curl -s -X POST "$BASE/event" \
    -H "Content-Type: application/json" \
    -d "{
      \"session_id\": \"$SESSION\",
      \"event\": \"$event\",
      \"tool_name\": \"$tool\",
      \"timestamp\": \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",
      \"raw\": {
        \"session_id\": \"$SESSION\",
        \"hook_event_name\": \"$event\",
        \"tool_name\": \"$tool\"
        $extra
      }
    }" -o /dev/null
}

echo "[1/12] SessionStart..."
post_event "SessionStart" ""
sleep 0.5

echo "[2/12] User prompt..."
post_event "UserPromptSubmit" ""
sleep 0.5

echo "[3/12] Agent reads files (researching)..."
post_event "PostToolUse" "Read" ",\"tool_input\":{\"file_path\":\"src/index.js\"}"
sleep 0.3
post_event "PostToolUse" "Grep" ",\"tool_input\":{\"pattern\":\"function\"}"
sleep 0.3
post_event "PostToolUse" "Glob" ",\"tool_input\":{\"pattern\":\"**/*.ts\"}"
sleep 0.5

echo "[4/12] Agent writes code (coding)..."
post_event "PostToolUse" "Write" ",\"tool_input\":{\"file_path\":\"src/new-feature.js\"}"
sleep 0.3
post_event "PostToolUse" "Edit" ",\"tool_input\":{\"file_path\":\"src/index.js\"}"
sleep 0.5

echo "[5/12] Agent runs commands (building)..."
post_event "PostToolUse" "Bash" ",\"tool_input\":{\"command\":\"npm test\"}"
sleep 0.5

echo "[6/12] Tool error (debugging)..."
post_event "PostToolUseFailure" "Bash" ",\"tool_input\":{\"command\":\"npm test\"},\"error\":\"Test failed\"}"
sleep 1

echo "[7/12] Agent spawns subagent..."
post_event "PostToolUse" "Agent" ",\"tool_input\":{\"description\":\"Fix failing tests\"}"
sleep 0.5

# Simulate subagent events
SUBAGENT="sub-$(date +%s)"
post_event "PostToolUse" "Read" ",\"tool_input\":{\"file_path\":\"test/index.test.js\"}"
sleep 0.3
post_event "PostToolUse" "Edit" ",\"tool_input\":{\"file_path\":\"test/index.test.js\"}"
sleep 0.5

echo "[8/12] SubagentStop (departure animation)..."
post_event "SubagentStop" ""
sleep 1

echo "[9/12] RALPH BLOCKING: Stop event but session continues..."
post_event "Stop" ""
sleep 1.5

echo "[10/12] More tool events (Ralph stays blocking)..."
post_event "PostToolUse" "Write" ",\"tool_input\":{\"file_path\":\"src/fix.js\"}"
sleep 0.5
post_event "PostToolUse" "Bash" ",\"tool_input\":{\"command\":\"npm test\"}"
sleep 0.5

echo "[11/12] Another Stop (Ralph still blocking)..."
post_event "Stop" ""
sleep 1

echo "[12/12] Final Stop + SessionEnd (Ralph RELEASING)..."
post_event "Stop" ""
sleep 0.5
post_event "SessionEnd" ""
sleep 1

echo ""
echo "=== Test complete ==="
echo "Open $BASE in your browser to see the office animation."
echo ""

# Verify final state
STATUS=$(curl -s "$BASE/status")
echo "Final status:"
echo "$STATUS" | jq '.' 2>/dev/null || echo "$STATUS"
