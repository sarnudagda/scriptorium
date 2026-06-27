/**
 * Scriptorium Collaboration Server
 * ================================
 * - WebSocket hub for real-time multi-author editing
 * - REST proxy to local Ollama for story scanning
 * - Serves the static front-end
 *
 * Usage:
 *   node server.js
 *   node server.js --port 3737 --ollama http://localhost:11434
 *
 * Then open:
 *   http://localhost:3737  (or expose via ngrok / Tailscale for remote collaborators)
 */

import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import express from 'express';
import cors from 'cors';
import { v4 as uuid } from 'uuid';
import path from 'path';
import { fileURLToPath } from 'url';

// ── Config ──────────────────────────────────────────────────────────────────
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT      = path.join(__dirname, '..');

const PORT        = parseInt(process.env.PORT  || '3737');
const OLLAMA_URL  = process.env.OLLAMA_URL     || 'http://localhost:11434';
const OLLAMA_MODEL= process.env.OLLAMA_MODEL   || 'llama3.2';

// ── In-memory session store ──────────────────────────────────────────────────
const sessions = new Map();
/*
  session = {
    id:        string,
    storyText: string,
    lexicon:   LexEntry[],
    segments:  Segment[],
    clients:   Map<ws, { name, color, id }>
  }
*/

function getOrCreateSession(sessionId) {
  if (!sessions.has(sessionId)) {
    sessions.set(sessionId, {
      id: sessionId,
      storyText: '',
      lexicon:   [],
      segments:  [],
      clients:   new Map(),
    });
  }
  return sessions.get(sessionId);
}

// ── Express app ──────────────────────────────────────────────────────────────
const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.static(ROOT));

// Health check
app.get('/api/health', (_, res) => res.json({ ok: true, model: OLLAMA_MODEL }));

// Ollama proxy — scan endpoint
app.post('/api/scan', async (req, res) => {
  const { text, sessionId } = req.body;
  if (!text) return res.status(400).json({ error: 'text required' });

  const prompt = `You are a literary analysis assistant. Analyze the following story text and extract named entities.

Return ONLY a JSON array. Each object has:
- "name": string
- "type": "character" | "place" | "artifact" | "event" | "concept"
- "description": 1-2 sentences from context
- "traits": string[] (2-4 adjectives)
- "mentions": number

No markdown, no preamble, just the JSON array.

Story:
${text.slice(0, 4000)}`;

  try {
    const upstream = await fetch(`${OLLAMA_URL}/api/generate`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ model: OLLAMA_MODEL, prompt, stream: false }),
      signal:  AbortSignal.timeout(45_000),
    });

    if (!upstream.ok) throw new Error(`Ollama ${upstream.status}`);
    const data = await upstream.json();
    const raw  = (data.response || '').replace(/```json|```/g, '').trim();
    const entities = JSON.parse(raw);

    // Optionally persist to session
    if (sessionId && sessions.has(sessionId)) {
      const sess = sessions.get(sessionId);
      broadcastToSession(sess, { type: 'lexicon_sync', lexicon: entities });
    }

    res.json({ entities });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// Save / load session state
app.get('/api/session/:id', (req, res) => {
  const sess = sessions.get(req.params.id);
  if (!sess) return res.status(404).json({ error: 'session not found' });
  const { clients, ...rest } = sess;   // don't serialise socket handles
  res.json(rest);
});

app.put('/api/session/:id', (req, res) => {
  const sess = getOrCreateSession(req.params.id);
  const { storyText, lexicon, segments } = req.body;
  if (storyText !== undefined) sess.storyText = storyText;
  if (lexicon   !== undefined) sess.lexicon   = lexicon;
  if (segments  !== undefined) sess.segments  = segments;
  res.json({ ok: true });
});

// ── HTTP server ──────────────────────────────────────────────────────────────
const httpServer = createServer(app);

// ── WebSocket server ─────────────────────────────────────────────────────────
const wss = new WebSocketServer({ server: httpServer });

wss.on('connection', (ws) => {
  let currentSession = null;
  let clientMeta     = null;

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    switch (msg.type) {

      case 'join': {
        const sess  = getOrCreateSession(msg.session || uuid());
        currentSession = sess;
        clientMeta = { id: uuid(), name: msg.name || 'Anonymous', color: msg.color || '#888888', ws };
        sess.clients.set(ws, clientMeta);

        // Send current state to newcomer
        ws.send(JSON.stringify({
          type:      'init',
          storyText: sess.storyText,
          lexicon:   sess.lexicon,
          segments:  sess.segments,
          peers:     peersOf(sess, ws),
        }));

        // Notify others
        broadcast(sess, ws, { type: 'peer_joined', name: clientMeta.name, color: clientMeta.color });
        console.log(`[join]  "${clientMeta.name}" → session ${sess.id} (${sess.clients.size} writers)`);
        break;
      }

      case 'text_update': {
        if (!currentSession) break;
        currentSession.storyText = msg.text || '';
        broadcast(currentSession, ws, { type: 'text_update', text: msg.text, authorName: clientMeta?.name });
        break;
      }

      case 'lexicon_sync': {
        if (!currentSession) break;
        currentSession.lexicon = msg.lexicon || [];
        broadcastToSession(currentSession, { type: 'lexicon_sync', lexicon: msg.lexicon });
        break;
      }

      case 'cursor': {
        if (!currentSession) break;
        broadcast(currentSession, ws, { type: 'cursor', name: clientMeta?.name, position: msg.position });
        break;
      }

      case 'ping':
        ws.send(JSON.stringify({ type: 'pong' }));
        break;
    }
  });

  ws.on('close', () => {
    if (currentSession && clientMeta) {
      currentSession.clients.delete(ws);
      broadcast(currentSession, ws, { type: 'peer_left', name: clientMeta.name });
      console.log(`[leave] "${clientMeta.name}" left session ${currentSession.id}`);
      if (currentSession.clients.size === 0) {
        // Keep session in memory for 30 min, then purge
        setTimeout(() => {
          if (currentSession.clients.size === 0) sessions.delete(currentSession.id);
        }, 30 * 60 * 1000);
      }
    }
  });

  ws.on('error', console.error);
});

// ── Helpers ──────────────────────────────────────────────────────────────────
function broadcast(session, excludeWs, msg) {
  const payload = JSON.stringify(msg);
  session.clients.forEach((_, client) => {
    if (client !== excludeWs && client.readyState === 1) client.send(payload);
  });
}

function broadcastToSession(session, msg) {
  const payload = JSON.stringify(msg);
  session.clients.forEach((_, client) => {
    if (client.readyState === 1) client.send(payload);
  });
}

function peersOf(session, excludeWs) {
  return [...session.clients.entries()]
    .filter(([ws]) => ws !== excludeWs)
    .map(([, meta]) => ({ name: meta.name, color: meta.color }));
}

// ── Start ────────────────────────────────────────────────────────────────────
httpServer.listen(PORT, () => {
  console.log(`
  ╔══════════════════════════════════════════════╗
  ║          Scriptorium Server — Live           ║
  ╠══════════════════════════════════════════════╣
  ║  HTTP  : http://localhost:${PORT}              ║
  ║  WS    : ws://localhost:${PORT}                ║
  ║  Ollama: ${OLLAMA_URL.padEnd(34)}║
  ║  Model : ${OLLAMA_MODEL.padEnd(34)}║
  ╚══════════════════════════════════════════════╝
  
  Share your local URL or tunnel with:
    npx ngrok http ${PORT}
    tailscale serve ${PORT}
`);
});
