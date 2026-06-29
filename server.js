/**
 * Scriptorium Server
 * ==================
 * - Disk-backed library: workspaces → stories (one server instance = one user)
 * - REST CRUD for workspaces & stories
 * - WebSocket hub for real-time multi-author editing (rooms keyed by storyId)
 * - REST proxy to local Ollama for story scanning
 * - Serves the static front-end
 *
 * Usage:
 *   npm start                 # then open http://localhost:3737
 *   PORT=8080 npm start
 *   OLLAMA_URL=http://localhost:11434 OLLAMA_MODEL=llama3.2 npm start
 *
 * Runs identically locally or on a gruve node — the front-end derives its
 * API/WebSocket URL from window.location, so there is nothing host-specific here.
 */

import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import express from 'express';
import cors from 'cors';
import { v4 as uuid } from 'uuid';
import path from 'path';
import { promises as fs } from 'fs';
import { fileURLToPath } from 'url';

// ── Config ──────────────────────────────────────────────────────────────────
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT       = __dirname;                                  // front-end lives beside this file
const DATA_DIR   = process.env.DATA_DIR || path.join(__dirname, 'data');
const STORE_FILE = path.join(DATA_DIR, 'store.json');

const PORT        = parseInt(process.env.PORT || '3737');
const OLLAMA_URL  = process.env.OLLAMA_URL    || 'http://localhost:11434';
const OLLAMA_MODEL= process.env.OLLAMA_MODEL  || 'ornstein-hermes-q4';

const genId = (prefix) => `${prefix}_${uuid().slice(0, 8)}`;
const now   = () => new Date().toISOString();

// ── Gruve mesh integration (optional — no-ops silently if not installed) ─────
// When the gruve agent is running, Scriptorium appears in the lobby and is
// reachable over the tailnet. Works perfectly without gruve installed.
let gruveAnnounce = () => ({ stop: () => {} });
try {
  const sdk = await import('gruve-sdk');
  gruveAnnounce = sdk.announce;
} catch { /* gruve-sdk not installed — standalone mode */ }

// ── Persistent store ─────────────────────────────────────────────────────────
// store = { workspaces: { [id]: {id,name,createdAt,updatedAt,storyOrder:[]} },
//           stories:    { [id]: {id,workspaceId,title,text,lexicon:[],segments:[],createdAt,updatedAt} } }
let store = { workspaces: {}, stories: {} };

async function loadStore() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(STORE_FILE, 'utf8');
    store = JSON.parse(raw);
    if (!store.workspaces) store.workspaces = {};
    if (!store.stories)    store.stories = {};
  } catch {
    seedStore();
    await flushNow();
  }
}

let saveTimer = null, dirty = false;
function scheduleSave() {
  dirty = true;
  if (saveTimer) return;
  saveTimer = setTimeout(flushNow, 400);
}
async function flushNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (!dirty && (await exists(STORE_FILE))) return;
  dirty = false;
  const tmp = STORE_FILE + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(store, null, 2));
  await fs.rename(tmp, STORE_FILE);          // atomic replace
}
async function exists(p) { try { await fs.access(p); return true; } catch { return false; } }

// ── First-run seed: one workspace + the demo story, so the UI is never empty ──
function seedStore() {
  const wsId = genId('ws');
  const stId = genId('st');
  store = {
    workspaces: {
      [wsId]: { id: wsId, name: 'My First Workspace', createdAt: now(), updatedAt: now(), storyOrder: [stId] },
    },
    stories: {
      [stId]: {
        id: stId, workspaceId: wsId, title: 'The Amber Chronicle', createdAt: now(), updatedAt: now(),
        text: `Chapter I — The Amber Gate

Elenara Dawnmantle pulled her cloak tighter as the Thornmere fog rolled in from the eastern fen. Three days she had ridden from Caldervast, and still the Amber Gate eluded her. The Codex of Sigils, wrapped in oilskin across her saddlebag, felt heavier with every mile.

"We follow the river," said Ossian, her guide — a half-blind tracker who claimed to have crossed the Thornmere seven times and survived six of them. He would not speak of the seventh.

Above them, the Twin Moons were already rising, casting Vaelthorn shadows across the sodden earth. Somewhere in that darkness, the Pale Conclave waited.`,
        lexicon: [
          { id:'lex-1', name:'Elenara Dawnmantle', type:'character', description:'The protagonist. A scholar-knight dispatched by the High Archive to retrieve the Codex of Sigils from the Thornmere.', traits:['Determined','Scholarly','Wary of magic'], relations:[{id:'lex-2',label:'employs'},{id:'lex-5',label:'seeks'}], appearances:[1,2], mentions:8 },
          { id:'lex-2', name:'Ossian', type:'character', description:'A half-blind tracker and guide, taciturn but unnervingly competent. His seventh crossing of the Thornmere is a source of quiet dread.', traits:['Cryptic','Skilled','Scarred'], relations:[{id:'lex-1',label:'guides'},{id:'lex-3',label:'knows'}], appearances:[1], mentions:4 },
          { id:'lex-3', name:'Thornmere', type:'place', description:'A vast, fog-choked fenland east of Caldervast. Legends hold it as a liminal space where the living world bleeds into something older.', traits:['Treacherous','Fog-bound','Haunted'], relations:[{id:'lex-4',label:'contains'},{id:'lex-6',label:'borders'}], appearances:[1], mentions:5 },
          { id:'lex-4', name:'Amber Gate', type:'place', description:'A ruined archway somewhere deep in the Thornmere. Said to mark the threshold between the mortal realm and the Pale Conclave\'s domain.', traits:['Ancient','Liminal','Sought'], relations:[{id:'lex-3',label:'within'},{id:'lex-7',label:'guarded by'}], appearances:[1], mentions:3 },
          { id:'lex-5', name:'Codex of Sigils', type:'artifact', description:'A grimoire of binding signs, wrapped in oilskin, whose contents are classified by the High Archive. The object of Elenara\'s quest.', traits:['Dangerous','Ancient','Sought'], relations:[{id:'lex-1',label:'carried by'}], appearances:[1], mentions:3 },
          { id:'lex-6', name:'Caldervast', type:'place', description:'The city from which Elenara departed — seat of the High Archive and center of scholarly authority in the realm.', traits:['Powerful','Distant','Institutional'], relations:[{id:'lex-1',label:'origin of'}], appearances:[1], mentions:2 },
          { id:'lex-7', name:'Pale Conclave', type:'concept', description:'A secretive organization that dwells beyond the Amber Gate. Their motives and nature are unknown, but they are clearly aware of Elenara\'s approach.', traits:['Mysterious','Threatening','Ancient'], relations:[{id:'lex-4',label:'controls'},{id:'lex-1',label:'watching'}], appearances:[1], mentions:2 },
          { id:'lex-8', name:'Twin Moons Rising', type:'event', description:'The nightly event when both moons appear simultaneously — said to be an omen of great consequence in Thornmere folklore.', traits:['Ominous','Recurring','Symbolic'], relations:[{id:'lex-3',label:'occurs over'}], appearances:[1], mentions:1 },
        ],
        segments: [
          { id:'seg-1', title:'Chapter I — The Amber Gate', author:'The Chronicler', color:'#c8762a', timestamp:'Today, 09:14', excerpt:'Elenara Dawnmantle pulled her cloak tighter as the Thornmere fog rolled in from the eastern fen…', tags:['lex-1','lex-2','lex-3','lex-4'], active: true },
          { id:'seg-2', title:'Chapter II — coming soon', author:'', color:'#3f6597', timestamp:'', excerpt:'', tags:[], active: false },
        ],
      },
    },
  };
}

// ── Store helpers ─────────────────────────────────────────────────────────────
function storySummary(s) { return { id: s.id, title: s.title, updatedAt: s.updatedAt }; }

function workspacePayload(ws) {
  const stories = (ws.storyOrder || [])
    .map(id => store.stories[id])
    .filter(s => s && !s.deletedAt)        // hide trashed stories
    .map(storySummary);
  return { id: ws.id, name: ws.name, createdAt: ws.createdAt, updatedAt: ws.updatedAt, stories };
}

// ── Express app ────────────────────────────────────────────────────────────────
const app = express();
app.use(cors());
app.use(express.json({ limit: '4mb' }));

app.get('/api/health', (_, res) => res.json({ ok: true, model: OLLAMA_MODEL }));

// ── Workspaces ──
app.get('/api/workspaces', (_, res) => {
  const list = Object.values(store.workspaces)
    .filter(w => !w.deletedAt)             // hide trashed workspaces
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map(workspacePayload);
  res.json({ workspaces: list });
});

// Trash: soft-deleted workspaces, plus soft-deleted stories whose workspace is still live.
app.get('/api/trash', (_, res) => {
  const workspaces = Object.values(store.workspaces)
    .filter(w => w.deletedAt)
    .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))
    .map(w => ({
      id: w.id, name: w.name, deletedAt: w.deletedAt,
      storyCount: (w.storyOrder || []).filter(id => store.stories[id] && !store.stories[id].deletedAt).length,
    }));
  const stories = Object.values(store.stories)
    .filter(s => s.deletedAt && store.workspaces[s.workspaceId] && !store.workspaces[s.workspaceId].deletedAt)
    .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))
    .map(s => ({ id: s.id, title: s.title, deletedAt: s.deletedAt, workspaceId: s.workspaceId, workspaceName: store.workspaces[s.workspaceId]?.name }));
  res.json({ workspaces, stories });
});

app.post('/api/workspaces', (req, res) => {
  const name = (req.body.name || 'Untitled Workspace').trim();
  const id = genId('ws');
  store.workspaces[id] = { id, name, createdAt: now(), updatedAt: now(), storyOrder: [] };
  scheduleSave();
  res.json(workspacePayload(store.workspaces[id]));
});

app.patch('/api/workspaces/:id', (req, res) => {
  const ws = store.workspaces[req.params.id];
  if (!ws) return res.status(404).json({ error: 'workspace not found' });
  if (typeof req.body.name === 'string') ws.name = req.body.name.trim() || ws.name;
  ws.updatedAt = now();
  scheduleSave();
  res.json(workspacePayload(ws));
});

app.delete('/api/workspaces/:id', (req, res) => {
  const ws = store.workspaces[req.params.id];
  if (!ws) return res.status(404).json({ error: 'workspace not found' });
  if (req.query.purge === 'true') {                  // permanent
    (ws.storyOrder || []).forEach(sid => delete store.stories[sid]);
    delete store.workspaces[req.params.id];
  } else {                                            // soft delete → Trash
    ws.deletedAt = now();
  }
  scheduleSave();
  res.json({ ok: true });
});

app.post('/api/workspaces/:id/restore', (req, res) => {
  const ws = store.workspaces[req.params.id];
  if (!ws) return res.status(404).json({ error: 'workspace not found' });
  delete ws.deletedAt;
  ws.updatedAt = now();
  scheduleSave();
  res.json(workspacePayload(ws));
});

// ── Stories ──
app.get('/api/stories/:id', (req, res) => {
  const s = store.stories[req.params.id];
  if (!s) return res.status(404).json({ error: 'story not found' });
  res.json(s);
});

app.post('/api/stories', (req, res) => {
  const ws = store.workspaces[req.body.workspaceId];
  if (!ws) return res.status(404).json({ error: 'workspace not found' });
  const id = genId('st');
  const s = {
    id, workspaceId: ws.id, title: (req.body.title || 'Untitled Story').trim(),
    text: '', lexicon: [], segments: [], createdAt: now(), updatedAt: now(),
  };
  store.stories[id] = s;
  ws.storyOrder.push(id);
  ws.updatedAt = now();
  scheduleSave();
  res.json(s);
});

app.patch('/api/stories/:id', (req, res) => {
  const s = store.stories[req.params.id];
  if (!s) return res.status(404).json({ error: 'story not found' });
  applyStoryPatch(s, req.body);
  scheduleSave();
  res.json(storySummary(s));
});

app.delete('/api/stories/:id', (req, res) => {
  const s = store.stories[req.params.id];
  if (!s) return res.status(404).json({ error: 'story not found' });
  if (req.query.purge === 'true') {                  // permanent
    const ws = store.workspaces[s.workspaceId];
    if (ws) ws.storyOrder = ws.storyOrder.filter(x => x !== s.id);
    delete store.stories[req.params.id];
  } else {                                            // soft delete → Trash (kept in storyOrder)
    s.deletedAt = now();
  }
  scheduleSave();
  res.json({ ok: true });
});

app.post('/api/stories/:id/restore', (req, res) => {
  const s = store.stories[req.params.id];
  if (!s) return res.status(404).json({ error: 'story not found' });
  delete s.deletedAt;
  s.updatedAt = now();
  const ws = store.workspaces[s.workspaceId];
  if (ws && !ws.storyOrder.includes(s.id)) ws.storyOrder.push(s.id);
  scheduleSave();
  res.json(storySummary(s));
});

function applyStoryPatch(s, patch) {
  if (typeof patch.title === 'string') s.title = patch.title;
  if (typeof patch.text  === 'string') s.text  = patch.text;
  if (Array.isArray(patch.lexicon))    s.lexicon  = patch.lexicon;
  if (Array.isArray(patch.segments))   s.segments = patch.segments;
  s.updatedAt = now();
  const ws = store.workspaces[s.workspaceId];
  if (ws) ws.updatedAt = s.updatedAt;
}

// ── Ollama proxy — scan endpoint ──
app.post('/api/scan', async (req, res) => {
  const { text } = req.body;
  if (!text) return res.status(400).json({ error: 'text required' });

  const prompt = `You are a literary analysis assistant. Extract ONLY genuine named entities from the story text — proper nouns that refer to specific people, places, objects, or named events in the story world.

Entity types:
- "character": named people or beings with a story role (e.g. "Father Bernard", "Elenara Dawnmantle")
- "place": named locations (e.g. "Thornmere", "Amber Gate", "Caldervast")
- "artifact": named objects of significance (e.g. "Codex of Sigils", "Ember Blade")
- "event": named historical or current events (e.g. "Pale Conclave", "Battle of Iron Bridge")
- "concept": named factions, doctrines, or forces (e.g. "the Weaving", "Order of the Silver Veil")

Do NOT extract:
- Words capitalized only because they start a sentence (e.g. "Despite", "Reaching", "Standing", "Damn", "Bundle")
- Common verbs, adjectives, adverbs, or conjunctions regardless of capitalization
- Pronouns, articles, or prepositions

Return ONLY a valid JSON array — no markdown fences, no explanation, no trailing text:
[{"name":"...","type":"...","description":"1-2 sentence description from context","traits":["adj1","adj2"],"mentions":N}]

Story text:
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
    res.json({ entities });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// ── Static front-end (served last so /api/* wins) ──
app.use(express.static(ROOT));

// ── HTTP + WebSocket server ─────────────────────────────────────────────────
const httpServer = createServer(app);
const wss = new WebSocketServer({ server: httpServer });

// Live presence rooms, keyed by storyId (separate from the persisted store).
const rooms = new Map();   // storyId -> Map<ws, { id, name, color }>
function getRoom(storyId) {
  if (!rooms.has(storyId)) rooms.set(storyId, new Map());
  return rooms.get(storyId);
}

wss.on('connection', (ws) => {
  let storyId    = null;
  let clientMeta = null;

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    switch (msg.type) {
      case 'join': {
        storyId = msg.storyId;
        if (!storyId) break;
        const room = getRoom(storyId);
        clientMeta = { id: uuid(), name: msg.name || 'Anonymous', color: msg.color || '#888888' };
        room.set(ws, clientMeta);
        ws.send(JSON.stringify({ type: 'init', peers: peersOf(room, ws) }));
        broadcast(room, ws, { type: 'peer_joined', name: clientMeta.name, color: clientMeta.color });
        console.log(`[join]  "${clientMeta.name}" → story ${storyId} (${room.size} writers)`);
        break;
      }

      case 'text_update': {
        if (!storyId) break;
        const s = store.stories[storyId];
        if (s && typeof msg.text === 'string') { s.text = msg.text; s.updatedAt = now(); scheduleSave(); }
        broadcast(getRoom(storyId), ws, { type: 'text_update', text: msg.text, authorName: clientMeta?.name });
        break;
      }

      case 'lexicon_sync': {
        if (!storyId) break;
        const s = store.stories[storyId];
        if (s && Array.isArray(msg.lexicon)) { s.lexicon = msg.lexicon; s.updatedAt = now(); scheduleSave(); }
        broadcast(getRoom(storyId), ws, { type: 'lexicon_sync', lexicon: msg.lexicon });
        break;
      }

      case 'cursor': {
        if (!storyId) break;
        broadcast(getRoom(storyId), ws, { type: 'cursor', name: clientMeta?.name, position: msg.position });
        break;
      }

      case 'ping':
        ws.send(JSON.stringify({ type: 'pong' }));
        break;
    }
  });

  ws.on('close', () => {
    if (storyId && clientMeta) {
      const room = getRoom(storyId);
      room.delete(ws);
      broadcast(room, ws, { type: 'peer_left', name: clientMeta.name });
      console.log(`[leave] "${clientMeta.name}" left story ${storyId}`);
      if (room.size === 0) rooms.delete(storyId);
    }
  });

  ws.on('error', console.error);
});

// ── WS helpers ──
function broadcast(room, excludeWs, msg) {
  const payload = JSON.stringify(msg);
  room.forEach((_, client) => {
    if (client !== excludeWs && client.readyState === 1) client.send(payload);
  });
}
function peersOf(room, excludeWs) {
  return [...room.entries()]
    .filter(([client]) => client !== excludeWs)
    .map(([, meta]) => ({ name: meta.name, color: meta.color }));
}

// ── Start ────────────────────────────────────────────────────────────────────
await loadStore();
process.on('SIGINT',  async () => { await flushNow(); process.exit(0); });
process.on('SIGTERM', async () => { await flushNow(); process.exit(0); });

httpServer.listen(PORT, () => {
  const storyCount = Object.keys(store.stories).length;
  const wsCount    = Object.keys(store.workspaces).length;
  console.log(`
  ╔══════════════════════════════════════════════╗
  ║          Scriptorium Server — Live           ║
  ╠══════════════════════════════════════════════╣
  ║  HTTP  : http://localhost:${PORT}              ║
  ║  WS    : ws://localhost:${PORT}                ║
  ║  Data  : ${DATA_DIR.slice(-34).padEnd(34)}║
  ║  Ollama: ${OLLAMA_URL.padEnd(34)}║
  ║  Library: ${String(wsCount + ' workspace(s), ' + storyCount + ' story(ies)').padEnd(33)}║
  ╚══════════════════════════════════════════════╝

  Open http://localhost:${PORT}
`);

  // Announce to the local gruve agent (no-ops if agent isn't running)
  gruveAnnounce({
    id:       'scriptorium',
    name:     'Scriptorium',
    port:     PORT,
    hue:      30,                // warm amber hue
    blurb:    'Collaborative world-builder — stories, characters & lore',
    icon:     'whiteboard',
    ttl:      30,
    // "server" upstream routes /__gruve/server/* → http://127.0.0.1:PORT/*
    // The client uses this to reach both the REST API and the WebSocket.
    upstreams: { server: PORT },
  });
});
