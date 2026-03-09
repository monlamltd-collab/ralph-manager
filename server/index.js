const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');
const path = require('path');
const history = require('./history');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const PORT = 3847;
const HOST = '127.0.0.1';

// --- State ---
const eventBuffer = []; // Last 200 events
const MAX_BUFFER = 200;

const agents = new Map(); // id -> agent state
const pendingContext = new Map(); // session_id -> [{type, message}]

let sessionStart = Date.now();
let toolCount = 0;
let errorCount = 0;
let totalInputTokens = 0;
let totalOutputTokens = 0;
let totalCacheTokens = 0;
let ralphState = 'IDLE'; // IDLE | BLOCKING | RELEASING
let lastStopTime = 0;
let discoveredSkills = [];
let discoveredHooks = [];

// --- Middleware ---
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

// --- Ralph State Machine ---
function updateRalphState(event) {
  const now = Date.now();

  if (event.event === 'Stop') {
    lastStopTime = now;
    ralphState = 'BLOCKING';
    broadcast({ type: 'ralph', state: 'BLOCKING' });
  } else if (event.event === 'SessionEnd') {
    if (ralphState === 'BLOCKING') {
      ralphState = 'RELEASING';
      broadcast({ type: 'ralph', state: 'RELEASING' });
      // After 3 seconds, go back to IDLE
      setTimeout(() => {
        ralphState = 'IDLE';
        broadcast({ type: 'ralph', state: 'IDLE' });
      }, 3000);
    }
  } else if (event.event === 'SessionStart') {
    ralphState = 'IDLE';
    sessionStart = now;
    toolCount = 0;
    errorCount = 0;
    totalInputTokens = 0;
    totalOutputTokens = 0;
    totalCacheTokens = 0;
    broadcast({ type: 'ralph', state: 'IDLE' });
  } else if (ralphState === 'BLOCKING' && event.event !== 'Stop') {
    // Tool events after Stop means Ralph is still blocking (session continues)
    // Ralph stays BLOCKING — the loop continues
  }
}

// --- Agent Tracking ---
function updateAgentState(event) {
  const id = event.session_id || 'lead';
  const tool = event.tool_name || '';

  if (!agents.has(id)) {
    agents.set(id, {
      id,
      name: id === 'lead' ? 'Lead' : `Agent-${id.slice(0, 6)}`,
      role: 'general',
      status: 'active',
      paused: false,
      killed: false,
      currentActivity: '',
      currentTool: '',
      lastSeen: Date.now(),
      startTime: Date.now()
    });
  }

  const agent = agents.get(id);
  agent.lastSeen = Date.now();
  agent.currentTool = tool;

  // Determine activity from tool
  if (['Write', 'Edit', 'NotebookEdit'].includes(tool)) {
    agent.currentActivity = 'coding';
  } else if (['Read', 'Grep', 'Glob'].includes(tool)) {
    agent.currentActivity = 'researching';
  } else if (tool === 'Bash') {
    agent.currentActivity = 'building';
  } else if (tool === 'Agent') {
    agent.currentActivity = 'delegating';
  } else if (event.event === 'PostToolUseFailure') {
    agent.currentActivity = 'debugging';
    errorCount++;
  } else if (event.event === 'UserPromptSubmit') {
    agent.currentActivity = 'planning';
  }

  if (['PostToolUse', 'PostToolUseFailure'].includes(event.event)) {
    toolCount++;
  }

  // Track token usage from raw event data
  if (event.raw && event.raw.usage) {
    totalInputTokens += event.raw.usage.input_tokens || 0;
    totalOutputTokens += event.raw.usage.output_tokens || 0;
    totalCacheTokens += event.raw.usage.cache_read_input_tokens || 0;
  }

  // SubagentStop → mark agent as departed
  if (event.event === 'SubagentStop') {
    const agentId = event.raw?.agent_id || event.session_id;
    if (agents.has(agentId)) {
      agents.get(agentId).status = 'departed';
    }
  }

  // Discovery events
  if (event.event === 'discovery') {
    if (event.type === 'skills') {
      discoveredSkills = event.data || [];
    } else if (event.type === 'hooks') {
      discoveredHooks = event.data || [];
    }
  }
}

// --- WebSocket ---
function broadcast(data) {
  const msg = JSON.stringify(data);
  wss.clients.forEach(client => {
    if (client.readyState === 1) { // WebSocket.OPEN
      client.send(msg);
    }
  });
}

wss.on('connection', (ws) => {
  // Send catch-up: recent events
  ws.send(JSON.stringify({
    type: 'catchup',
    events: eventBuffer,
    agents: Object.fromEntries(agents),
    ralph: ralphState,
    skills: discoveredSkills,
    hooks: discoveredHooks,
    status: getStatus()
  }));
});

function getStatus() {
  const elapsed = Date.now() - sessionStart;
  const estimatedCost =
    (totalInputTokens * 3 / 1e6) +
    (totalOutputTokens * 15 / 1e6) +
    (totalCacheTokens * 0.3 / 1e6);

  return {
    elapsed,
    elapsedFormatted: formatDuration(elapsed),
    toolCount,
    errorCount,
    activeAgents: [...agents.values()].filter(a => a.status === 'active').length,
    totalAgents: agents.size,
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
    cacheTokens: totalCacheTokens,
    estimatedCost: Math.round(estimatedCost * 10000) / 10000,
    ralph: ralphState
  };
}

function formatDuration(ms) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  if (h > 0) return `${h}h ${m % 60}m`;
  if (m > 0) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

// --- Routes ---

// POST /event — receive hook events
app.post('/event', (req, res) => {
  const event = { ...req.body, receivedAt: Date.now() };

  eventBuffer.push(event);
  if (eventBuffer.length > MAX_BUFFER) eventBuffer.shift();

  updateRalphState(event);
  updateAgentState(event);

  broadcast({ type: 'event', data: event });
  res.json({ ok: true });
});

// GET /health
app.get('/health', (req, res) => {
  res.json({ status: 'ok', uptime: Date.now() - sessionStart });
});

// GET /status
app.get('/status', (req, res) => {
  res.json(getStatus());
});

// GET /agents
app.get('/agents', (req, res) => {
  const sessionId = req.query.session_id;
  if (sessionId && agents.has(sessionId)) {
    return res.json(agents.get(sessionId));
  }
  // Check lead agent for the session
  if (sessionId) {
    // Return default (not paused, not killed)
    return res.json({ paused: false, killed: false });
  }
  res.json(Object.fromEntries(agents));
});

// POST /agent/:id/pause
app.post('/agent/:id/pause', (req, res) => {
  const id = req.params.id;
  if (agents.has(id)) {
    agents.get(id).paused = true;
    broadcast({ type: 'agent_control', action: 'paused', agentId: id });
    return res.json({ ok: true });
  }
  // Pause by short ID match
  for (const [key, agent] of agents) {
    if (key.startsWith(id) || agent.name === id) {
      agent.paused = true;
      broadcast({ type: 'agent_control', action: 'paused', agentId: key });
      return res.json({ ok: true });
    }
  }
  res.status(404).json({ error: 'Agent not found' });
});

// POST /agent/:id/resume
app.post('/agent/:id/resume', (req, res) => {
  const id = req.params.id;
  if (agents.has(id)) {
    agents.get(id).paused = false;
    broadcast({ type: 'agent_control', action: 'resumed', agentId: id });
    return res.json({ ok: true });
  }
  for (const [key, agent] of agents) {
    if (key.startsWith(id) || agent.name === id) {
      agent.paused = false;
      broadcast({ type: 'agent_control', action: 'resumed', agentId: key });
      return res.json({ ok: true });
    }
  }
  res.status(404).json({ error: 'Agent not found' });
});

// POST /agent/:id/kill
app.post('/agent/:id/kill', (req, res) => {
  const id = req.params.id;
  if (agents.has(id)) {
    agents.get(id).killed = true;
    agents.get(id).status = 'killed';
    broadcast({ type: 'agent_control', action: 'killed', agentId: id });
    return res.json({ ok: true });
  }
  for (const [key, agent] of agents) {
    if (key.startsWith(id) || agent.name === id) {
      agent.killed = true;
      agent.status = 'killed';
      broadcast({ type: 'agent_control', action: 'killed', agentId: key });
      return res.json({ ok: true });
    }
  }
  res.status(404).json({ error: 'Agent not found' });
});

// POST /agent/:id/reassign
app.post('/agent/:id/reassign', (req, res) => {
  const { message } = req.body;
  if (!message) return res.status(400).json({ error: 'message required' });

  const sessionId = req.params.id;
  if (!pendingContext.has(sessionId)) pendingContext.set(sessionId, []);
  pendingContext.get(sessionId).push({ type: 'reassign', message });
  broadcast({ type: 'agent_control', action: 'reassigned', agentId: sessionId, message });
  res.json({ ok: true });
});

// POST /agent/spawn
app.post('/agent/spawn', (req, res) => {
  const { description } = req.body;
  if (!description) return res.status(400).json({ error: 'description required' });

  // Queue spawn request as pending context for the lead agent
  const leadId = [...agents.keys()][0] || 'lead';
  if (!pendingContext.has(leadId)) pendingContext.set(leadId, []);
  pendingContext.get(leadId).push({ type: 'spawn', message: `Spawn a new agent for: ${description}` });
  broadcast({ type: 'agent_control', action: 'spawn_queued', description });
  res.json({ ok: true });
});

// GET /pending-context
app.get('/pending-context', (req, res) => {
  const sessionId = req.query.session_id || 'lead';

  // Check all context sources
  const contexts = [];

  // Direct session context
  if (pendingContext.has(sessionId)) {
    contexts.push(...pendingContext.get(sessionId));
    pendingContext.delete(sessionId);
  }

  // Lead agent context (if this is any agent)
  if (pendingContext.has('lead')) {
    contexts.push(...pendingContext.get('lead'));
    pendingContext.delete('lead');
  }

  if (contexts.length === 0) {
    return res.json({ hasContext: false });
  }

  const contextStr = contexts.map(c => `[${c.type}] ${c.message}`).join('\n');
  res.json({ hasContext: true, context: contextStr });
});

// --- History Routes ---

app.get('/history/sessions', async (req, res) => {
  try {
    const sessions = await history.listSessions();
    res.json(sessions.slice(0, 50)); // Cap at 50 most recent
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/history/:sessionId', async (req, res) => {
  try {
    const sessions = await history.listSessions();
    const session = sessions.find(s => s.sessionId === req.params.sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found' });
    res.json(session);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/history/:sessionId/messages', async (req, res) => {
  try {
    const sessions = await history.listSessions();
    const session = sessions.find(s => s.sessionId === req.params.sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found' });

    const offset = parseInt(req.query.offset) || 0;
    const limit = parseInt(req.query.limit) || 50;
    const result = await history.getMessages(session.filePath, offset, limit);
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/history/:sessionId/replay', async (req, res) => {
  try {
    const sessions = await history.listSessions();
    const session = sessions.find(s => s.sessionId === req.params.sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found' });

    const events = await history.getReplayEvents(session.filePath);
    res.json(events);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/history/:sessionId/agents', async (req, res) => {
  try {
    const sessions = await history.listSessions();
    const session = sessions.find(s => s.sessionId === req.params.sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found' });

    const subagents = await history.getSubagents(session.filePath);
    res.json(subagents);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// --- Start Server ---
server.listen(PORT, HOST, () => {
  console.log(`Agent Office running at http://${HOST}:${PORT}`);
});
