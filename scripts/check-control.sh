#!/usr/bin/env bash
# PreToolUse sync hook: checks pause/kill flags, injects pending context
# Exit 2 = block tool, Exit 0 = allow

INPUT=$(cat)

SESSION_ID=$(echo "$INPUT" | jq -r '.session_id // empty' 2>/dev/null || echo "")
TOOL_NAME=$(echo "$INPUT" | jq -r '.tool_name // empty' 2>/dev/null || echo "")

# Also POST this event to the server for dashboard tracking
PAYLOAD=$(jq -n \
  --arg sid "$SESSION_ID" \
  --arg event "PreToolUse" \
  --arg tool "$TOOL_NAME" \
  --argjson raw "$INPUT" \
  '{session_id: $sid, event: $event, tool_name: $tool, timestamp: (now | tostring), raw: $raw}' 2>/dev/null)

curl -s -X POST "http://127.0.0.1:3847/event" \
  -H "Content-Type: application/json" \
  -d "$PAYLOAD" \
  -o /dev/null \
  --connect-timeout 1 \
  --max-time 1 2>/dev/null || true

# Check agent state (pause/kill flags)
AGENT_STATE=$(curl -s "http://127.0.0.1:3847/agents?session_id=$SESSION_ID" \
  --connect-timeout 1 \
  --max-time 1 2>/dev/null || echo "{}")

IS_PAUSED=$(echo "$AGENT_STATE" | jq -r '.paused // false' 2>/dev/null || echo "false")
IS_KILLED=$(echo "$AGENT_STATE" | jq -r '.killed // false' 2>/dev/null || echo "false")

if [ "$IS_KILLED" = "true" ]; then
  echo "Agent terminated by operator" >&2
  exit 2
fi

if [ "$IS_PAUSED" = "true" ]; then
  echo "Agent paused by operator" >&2
  exit 2
fi

# Check for pending context (spawn requests, reassignments, skill suggestions)
PENDING=$(curl -s "http://127.0.0.1:3847/pending-context?session_id=$SESSION_ID" \
  --connect-timeout 1 \
  --max-time 1 2>/dev/null || echo "{}")

HAS_CONTEXT=$(echo "$PENDING" | jq -r '.hasContext // false' 2>/dev/null || echo "false")

if [ "$HAS_CONTEXT" = "true" ]; then
  CONTEXT=$(echo "$PENDING" | jq -r '.context // empty' 2>/dev/null || echo "")
  if [ -n "$CONTEXT" ]; then
    # Return additionalContext to inject into agent
    jq -n --arg ctx "$CONTEXT" '{additionalContext: $ctx}'
  fi
fi

exit 0
