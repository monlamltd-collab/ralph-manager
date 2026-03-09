#!/usr/bin/env bash
# Reads hook JSON from stdin, POSTs to agent-office server
# Always exits 0 (never blocks)

set -e

INPUT=$(cat)

# Extract fields with jq (fallback to empty strings)
SESSION_ID=$(echo "$INPUT" | jq -r '.session_id // empty' 2>/dev/null || echo "")
HOOK_EVENT=$(echo "$INPUT" | jq -r '.hook_event_name // empty' 2>/dev/null || echo "")
TOOL_NAME=$(echo "$INPUT" | jq -r '.tool_name // empty' 2>/dev/null || echo "")

# Build JSON payload
PAYLOAD=$(jq -n \
  --arg sid "$SESSION_ID" \
  --arg event "$HOOK_EVENT" \
  --arg tool "$TOOL_NAME" \
  --argjson raw "$INPUT" \
  '{session_id: $sid, event: $event, tool_name: $tool, timestamp: (now | tostring), raw: $raw}' 2>/dev/null)

# POST to server (fire and forget, ignore errors)
curl -s -X POST "http://127.0.0.1:3847/event" \
  -H "Content-Type: application/json" \
  -d "$PAYLOAD" \
  -o /dev/null \
  --connect-timeout 1 \
  --max-time 2 2>/dev/null || true

exit 0
