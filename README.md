# Agent Office

A Claude Code plugin that visualises and manages your entire session — agents, subagents, skills, hooks, and Ralph Wiggum loops — as **animated stick figures in a virtual office**.

Browser dashboard at `localhost:3847`. Zero API calls — operates entirely within your Claude Code subscription.

## What It Does

- **Live office SVG**: Stick figures move between desks (coding), filing cabinets (research), terminals (building), paired up (debugging), circled (planning), idle with coffee
- **Ralph Wiggum**: Security guard at the office door. IDLE (leaning, bored), BLOCKING (arms crossed), RELEASING (tips hat)
- **Management panel**: Pause/resume/kill agents, reassign tasks, spawn new agents
- **Session history**: Browse and replay past sessions from JSONL transcripts
- **Skills & hooks panels**: Discovered skills, registered hooks with live fire counters
- **Cost tracking**: Running token count and estimated cost

## Quick Start

```bash
cd ralph-manager
npm install
node server/index.js
# Open http://localhost:3847
```

## Test

```bash
# In one terminal:
node server/index.js

# In another:
./test-session.sh
```

## Plugin Structure

```
.claude-plugin/plugin.json    # Plugin manifest
hooks/hooks.json              # Hook registrations
scripts/
  emit-event.sh               # Posts hook events to server
  check-control.sh             # PreToolUse: pause/kill check
  start-server.sh              # SessionStart: launches server
server/
  index.js                     # Express + WebSocket server
  history.js                   # JSONL transcript parser
public/
  index.html                   # Single-file React dashboard
commands/
  office.md                    # /office slash command
test-session.sh                # Full simulation with Ralph blocking
```

## Architecture

```
Claude Code session
  |
  +-- hooks/ capture events (PreToolUse, PostToolUse, Stop, etc.)
  |     |
  |     +-> scripts/emit-event.sh -> POST localhost:3847/event
  |
  +-- /office -> opens browser dashboard
        |
        +-> WebSocket <- live SVG office animation
```

## Ralph Wiggum States

| State | Trigger | Visual |
|-------|---------|--------|
| IDLE | Default / SessionStart | Leaning on wall, bored |
| BLOCKING | Stop event, session continues | Arms crossed blocking door |
| RELEASING | Stop + SessionEnd | Steps aside, tips hat |

## Server API

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/event` | POST | Receive hook events |
| `/health` | GET | Server alive check |
| `/status` | GET | Session overview |
| `/agents` | GET | Agent states |
| `/agent/:id/pause` | POST | Pause agent |
| `/agent/:id/resume` | POST | Resume agent |
| `/agent/:id/kill` | POST | Kill agent |
| `/agent/:id/reassign` | POST | Reassign with message |
| `/agent/spawn` | POST | Queue new agent |
| `/pending-context` | GET | Get/clear pending instructions |
| `/history/sessions` | GET | List past sessions |
| `/history/:id/messages` | GET | Paginated transcript |
| `/history/:id/replay` | GET | Replay events |

## Tech Stack

- Express + ws (two dependencies)
- React 18 + ReactDOM + Babel standalone (CDN, no build step)
- JetBrains Mono font
- Dark theme `#0f0f1a`
