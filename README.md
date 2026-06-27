# Scriptorium — Collaborative World Builder

A multi-author story writing platform with AI-assisted lexicon extraction, relationship graphs, and story flow tracking. Built to deploy at **https://getgruve.online**.

---

## Features

| Panel | What it does |
|---|---|
| **Story Editor** | Real-time collaborative writing with co-author cursor indicators |
| **Lexicon** | Dictionary of characters, places, artifacts, events & concepts — auto-extracted by your local LLM |
| **Relationship Graph** | D3 force-directed network showing how entities connect |
| **Story Flow** | Chronological arc showing chapters, scenes, and who wrote what |

**Scanning** calls your local Ollama instance (`llama3.2` by default). If Ollama is unavailable, a built-in heuristic NER fallback extracts capitalized proper nouns automatically.

**Collaboration** uses a WebSocket server you run locally. Peers connect via a shareable session URL. Works entirely on your LAN or over a tunnel (ngrok, Tailscale).

---

## Quick Start

### 1. Stand-alone (no collaboration, no LLM)
Just open `index.html` in a browser. Demo data loads automatically. Hit **Scan Story** and the fallback NER runs in-browser.

### 2. With local Ollama
```bash
# Pull a model
ollama pull llama3.2

# Open index.html — Scan Story will call localhost:11434 automatically
```

### 3. With real-time collaboration
```bash
cd server
npm install
node server.js
```
Then open `http://localhost:3737` and share the session link with co-authors.

**Environment variables:**
```
PORT=3737
OLLAMA_URL=http://localhost:11434
OLLAMA_MODEL=llama3.2
```

### 4. Remote access (over the internet)
```bash
# Option A — ngrok
npx ngrok http 3737

# Option B — Tailscale Serve
tailscale serve 3737
```
Share the resulting URL. Co-authors open it in their browsers; they connect back to your machine's WebSocket server.

---

## Deploying to getgruve.online

The **front-end** (`index.html`) is fully static and can be hosted at `https://getgruve.online/index.html` directly.

The **server** (`server/server.js`) must run on the story initiator's local machine. When a co-author visits the hosted `index.html`, they receive a `?session=...` URL parameter pointing back to the initiator's machine via ngrok/Tailscale.

```
Co-author browser  ──────►  getgruve.online/index.html  (static hosting)
       │
       └──WebSocket──►  initiator's machine:3737  (local server)
                                │
                                └──HTTP──►  localhost:11434  (Ollama)
```

### Deployment checklist
- [ ] Upload `index.html` (and optionally `assets/`) to your web host
- [ ] Update `OLLAMA_URL` in `index.html` if needed (line: `ollamaUrl: 'http://localhost:11434'`)
- [ ] Run `node server/server.js` on the host machine before each session
- [ ] Use ngrok/Tailscale to get a public tunnel URL if collaborators are remote
- [ ] Share session link via the **Invite Writers** button

---

## Architecture

```
index.html
├── Story Editor            textarea + formatting helpers
├── Lexicon Panel           card grid with type filters + search
│   └── Detail Drawer       entry editor with relationship pills
├── Relationship Graph      D3 v7 force simulation, draggable nodes
└── Story Flow              chronological segment timeline

server/server.js  (Node.js + Express + ws)
├── GET  /api/health        ping
├── POST /api/scan          Ollama proxy → returns entity JSON
├── GET  /api/session/:id   load persisted session state
├── PUT  /api/session/:id   save session state
└── WS   /                  real-time hub
    ├── join                peer registers, receives init state
    ├── text_update         broadcast story text changes
    ├── lexicon_sync        broadcast lexicon updates
    ├── cursor              broadcast cursor position
    └── peer_joined/left    presence events
```

---

## LLM Prompt

The scan sends this to Ollama:

```
You are a literary analysis assistant. Analyze the following story text and extract named entities.

Return ONLY a JSON array. Each object has:
- "name": string
- "type": "character" | "place" | "artifact" | "event" | "concept"
- "description": 1-2 sentences from context
- "traits": string[] (2-4 adjectives)
- "mentions": number
```

Works well with: `llama3.2`, `mistral`, `phi3`, `qwen2.5`, `gemma2`

---

## Roadmap / Extension Ideas

- **CRDT text sync** (Yjs or Automerge) for true conflict-free co-editing
- **Voice-to-text** dictation in the editor
- **Semantic similarity** clustering in the lexicon (embeddings via Ollama)
- **Timeline view** as an alternative to the flow panel
- **Export to PDF / EPUB** with the lexicon as appendices
- **Image generation** per lexicon entry (via local Stable Diffusion)
- **Markdown rendering** toggle for the editor

---

## License

MIT — build your world.
