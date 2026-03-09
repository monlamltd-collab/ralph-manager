const fs = require('fs');
const path = require('path');
const readline = require('readline');
const os = require('os');

// Cache line indexes for paginated access
const lineIndexCache = new Map();

function getProjectsDir() {
  return path.join(os.homedir(), '.claude', 'projects');
}

// List all sessions from JSONL files
async function listSessions() {
  const projectsDir = getProjectsDir();
  const sessions = [];

  if (!fs.existsSync(projectsDir)) return sessions;

  const projectDirs = fs.readdirSync(projectsDir, { withFileTypes: true })
    .filter(d => d.isDirectory());

  for (const projDir of projectDirs) {
    const projPath = path.join(projectsDir, projDir.name);
    const files = fs.readdirSync(projPath).filter(f => f.endsWith('.jsonl'));

    for (const file of files) {
      const filePath = path.join(projPath, file);
      const sessionId = file.replace('.jsonl', '');
      const stat = fs.statSync(filePath);

      // Quick scan: count lines and estimate cost from first/last few lines
      let messageCount = 0;
      let estimatedCost = 0;
      let firstTimestamp = null;

      try {
        const content = fs.readFileSync(filePath, 'utf8');
        const lines = content.split('\n').filter(l => l.trim());
        messageCount = lines.length;

        // Parse first line for timestamp
        if (lines.length > 0) {
          try {
            const first = JSON.parse(lines[0]);
            firstTimestamp = first.timestamp || stat.mtime.toISOString();
          } catch (e) { /* ignore */ }
        }

        // Estimate cost from usage fields
        for (const line of lines) {
          try {
            const msg = JSON.parse(line);
            if (msg.usage) {
              const inp = msg.usage.input_tokens || 0;
              const out = msg.usage.output_tokens || 0;
              const cache = msg.usage.cache_read_input_tokens || 0;
              estimatedCost += (inp * 3 / 1e6) + (out * 15 / 1e6) + (cache * 0.3 / 1e6);
            }
          } catch (e) { /* skip malformed lines */ }
        }
      } catch (e) { /* ignore read errors */ }

      sessions.push({
        sessionId,
        project: projDir.name,
        date: firstTimestamp || stat.mtime.toISOString(),
        messageCount,
        estimatedCost: Math.round(estimatedCost * 10000) / 10000,
        filePath
      });
    }
  }

  // Sort by date descending
  sessions.sort((a, b) => new Date(b.date) - new Date(a.date));
  return sessions;
}

// Build line index for a file (byte offsets for each line)
async function getLineIndex(filePath) {
  if (lineIndexCache.has(filePath)) {
    const cached = lineIndexCache.get(filePath);
    const stat = fs.statSync(filePath);
    if (stat.mtimeMs === cached.mtimeMs) return cached.offsets;
  }

  const offsets = [0];
  const stream = fs.createReadStream(filePath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  let byteOffset = 0;
  for await (const line of rl) {
    byteOffset += Buffer.byteLength(line, 'utf8') + 1; // +1 for newline
    offsets.push(byteOffset);
  }

  const stat = fs.statSync(filePath);
  lineIndexCache.set(filePath, { offsets, mtimeMs: stat.mtimeMs });
  return offsets;
}

// Get paginated messages from a session
async function getMessages(filePath, offset = 0, limit = 50) {
  const messages = [];
  const stream = fs.createReadStream(filePath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  let lineNum = 0;
  for await (const line of rl) {
    if (lineNum >= offset && lineNum < offset + limit) {
      try {
        messages.push(JSON.parse(line));
      } catch (e) {
        messages.push({ raw: line, parseError: true });
      }
    }
    if (lineNum >= offset + limit) break;
    lineNum++;
  }

  return { messages, offset, limit, hasMore: lineNum >= offset + limit };
}

// Get replay events (chronological tool events)
async function getReplayEvents(filePath) {
  const events = [];
  const stream = fs.createReadStream(filePath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  for await (const line of rl) {
    try {
      const msg = JSON.parse(line);
      // Extract tool use events for replay
      if (msg.type === 'assistant' && msg.content) {
        const contents = Array.isArray(msg.content) ? msg.content : [msg.content];
        for (const block of contents) {
          if (block.type === 'tool_use') {
            events.push({
              type: 'tool_use',
              tool: block.name,
              input: block.input,
              timestamp: msg.timestamp,
              id: block.id
            });
          }
        }
      }
      if (msg.type === 'tool_result' || msg.tool_use_id) {
        events.push({
          type: 'tool_result',
          timestamp: msg.timestamp,
          id: msg.tool_use_id
        });
      }
    } catch (e) { /* skip */ }
  }

  return events;
}

// List subagents for a session
async function getSubagents(filePath) {
  const sessionDir = filePath.replace('.jsonl', '');
  const subagentsDir = path.join(sessionDir, 'subagents');
  const agents = [];

  if (!fs.existsSync(subagentsDir)) return agents;

  const files = fs.readdirSync(subagentsDir).filter(f => f.endsWith('.jsonl'));
  for (const file of files) {
    const agentId = file.replace('.jsonl', '');
    const stat = fs.statSync(path.join(subagentsDir, file));
    agents.push({
      agentId,
      file,
      date: stat.mtime.toISOString(),
      size: stat.size
    });
  }

  return agents;
}

module.exports = { listSessions, getMessages, getReplayEvents, getSubagents };
