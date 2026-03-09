#!/usr/bin/env bash
# Ralph Wiggum loop — feeds PROMPT.md to Claude repeatedly
# Stop with Ctrl+C

ITERATION=0
MAX_ITERATIONS=${1:-30}

while [ $ITERATION -lt $MAX_ITERATIONS ]; do
  ITERATION=$((ITERATION + 1))
  echo "=== Ralph iteration $ITERATION / $MAX_ITERATIONS ==="

  # Check for DONE.md — completion signal
  if [ -f DONE.md ]; then
    echo "DONE.md found — Ralph is releasing! Off you go."
    exit 0
  fi

  cat PROMPT.md | claude --dangerously-skip-permissions -p

done

echo "Max iterations ($MAX_ITERATIONS) reached. Ralph is tired."
