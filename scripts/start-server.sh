#!/usr/bin/env bash
# SessionStart sync hook: launches server if not running, discovers skills/hooks

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

INPUT=$(cat)

# Check if server is already running
if curl -s "http://127.0.0.1:3847/health" --connect-timeout 1 --max-time 1 >/dev/null 2>&1; then
  echo "Agent Office server already running" >&2
else
  # Launch server in background
  cd "$PROJECT_DIR"
  node server/index.js &
  SERVER_PID=$!
  disown $SERVER_PID 2>/dev/null || true

  # Wait for server to be ready (up to 5 seconds)
  for i in $(seq 1 10); do
    if curl -s "http://127.0.0.1:3847/health" --connect-timeout 1 --max-time 1 >/dev/null 2>&1; then
      echo "Agent Office server started (PID $SERVER_PID)" >&2
      break
    fi
    sleep 0.5
  done
fi

# Discover installed skills
SKILLS="[]"
for SKILL_DIR in ~/.claude/skills .claude/skills; do
  if [ -d "$SKILL_DIR" ]; then
    while IFS= read -r -d '' skill_file; do
      SKILL_NAME=$(basename "$(dirname "$skill_file")")
      # Extract description from YAML frontmatter if present
      SKILL_DESC=$(head -20 "$skill_file" | sed -n '/^---$/,/^---$/p' | grep -i 'description:' | sed 's/^[^:]*: *//' || echo "")
      SKILLS=$(echo "$SKILLS" | jq --arg name "$SKILL_NAME" --arg desc "$SKILL_DESC" --arg path "$skill_file" \
        '. + [{name: $name, description: $desc, path: $path}]' 2>/dev/null || echo "$SKILLS")
    done < <(find "$SKILL_DIR" -name "SKILL.md" -print0 2>/dev/null)
  fi
done

# POST discovery events
SESSION_ID=$(echo "$INPUT" | jq -r '.session_id // empty' 2>/dev/null || echo "")

curl -s -X POST "http://127.0.0.1:3847/event" \
  -H "Content-Type: application/json" \
  -d "$(jq -n \
    --arg sid "$SESSION_ID" \
    --argjson skills "$SKILLS" \
    '{session_id: $sid, event: "discovery", type: "skills", data: $skills, timestamp: (now | tostring)}')" \
  -o /dev/null \
  --connect-timeout 1 \
  --max-time 2 2>/dev/null || true

exit 0
