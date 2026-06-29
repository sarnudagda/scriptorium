# Scriptorium — Collaborative World Builder

A multi-author story-writing platform with AI-assisted lexicon extraction, relationship graphs, and story-flow tracking. Organize your work into **workspaces** of multiple **stories**, all persisted server-side. Runs identically on your own machine or on a gruve node.

---

## Features

| Panel | What it does |
|---|---|
| **The Library** | Sidebar of workspaces, each holding many stories. Create, rename, delete, and switch between them; everything auto-saves. |
| **Story Editor** | Real-time collaborative writing with co-author cursor indicators. |
| **Lexicon** | Dictionary of characters, places, artifacts, events & concepts — auto-extracted via your local LLM. |
| **Relationship Graph** | D3 force-directed network. **Layerable** — toggle each entity type on/off from the legend. |
| **Story Flow** | Chronological arc showing chapters, scenes, and who wrote what. |

- **One server instance = one user's library.** Workspaces and stories live in `data/store.json` (written atomically). Nothing is lost on refresh.
- **Scanning** routes through the server's `/api/scan` proxy to your Ollama instance (`llama3.2` by default). If Ollama is unreachable, a built-in heuristic NER fallback runs in-browser.
- **Collaboration** is per-story: each story is its own live WebSocket room. Share a story link and co-authors join that room.
- **Export** the active story to **PDF**, **Word (.docx)**, or **JSON** — manuscript followed by a worldbook appendix (lexicon grouped by type, with traits and relationships).

---

## Quick Start

```bash
npm install
npm start
```

Then open **http://localhost:3737**. A demo workspace + story is seeded on first run.

**Environment variables:**
```
PORT=3737                         # HTTP + WebSocket port
OLLAMA_URL=http://localhost:11434 # where the scan proxy looks for Ollama
OLLAMA_MODEL=llama3.2             # model used for scanning
DATA_DIR=./data                   # where the library is persisted
```

To enable LLM scanning, run Ollama alongside the server:
```bash
ollama pull llama3.2
```
Without it, **Scan Story** still works via the in-browser fallback.

---

## Running locally

```bash
npm install
npm start        # → http://localhost:3737
```

## Running on gruve

Scriptorium registers with the local gruve agent on startup — no extra configuration needed.

```bash
npm install
npm run gruve    # same binary; server announces itself to the agent automatically
```

Scriptorium then appears in the gruve lobby as **"Scriptorium"**. The agent serves it at `/apps/scriptorium/` and over the tailnet for anyone on your network. Because scanning goes through the server's `/api/scan` proxy, the browser never needs to reach Ollama directly — the server (on the same machine as Ollama) does.

### How the routing works

```
Browser (via gruve agent)
  GET  /apps/scriptorium/*                    →  static front-end (index.html)
  *    /apps/scriptorium/__gruve/server/api/* →  Scriptorium REST API
  WS   /apps/scriptorium/__gruve/server       →  Scriptorium WebSocket (collaboration)

Scriptorium server (127.0.0.1:3737)
  ├── data/store.json   (workspaces + stories, atomic writes)
  └── /api/scan ──► Ollama (localhost:11434)
```

The client auto-detects a gruve context from `location.pathname` (looks for `/apps/<id>/`) and routes all API and WebSocket traffic through the gruve upstream proxy. No build step, no env vars, no config files to change.

---

## Architecture

```
index.html  (single-page front-end)
├── The Library          workspace → story switcher (server-backed, auto-save)
├── Story Editor         textarea + formatting helpers
├── Lexicon Panel        card grid with type filters + search
│   └── Detail Drawer    entry editor with relationship pills
├── Relationship Graph   D3 v7 force simulation, draggable nodes, layer toggles
├── Story Flow           chronological segment timeline
└── Export               jsPDF + docx → manuscript + worldbook appendix

server.js  (Node.js + Express + ws)
├── GET    /api/health           ping
├── GET    /api/workspaces       list workspaces with story summaries
├── POST   /api/workspaces       create        PATCH/DELETE /api/workspaces/:id
├── GET    /api/stories/:id      load full story
├── POST   /api/stories          create        PATCH/DELETE /api/stories/:id
├── POST   /api/scan             Ollama proxy → returns entity JSON
└── WS     /                     live rooms keyed by storyId
    ├── join                     peer registers, receives peer list
    ├── text_update              broadcast + persist story text
    ├── lexicon_sync             broadcast + persist lexicon
    ├── cursor                   broadcast cursor position
    └── peer_joined/left         presence events

data/store.json  ← persisted library (atomic writes; git-ignored)
```

---

## Roadmap / Extension Ideas

- **CRDT text sync** (Yjs or Automerge) for true conflict-free co-editing
- **Per-user accounts** to move beyond one-library-per-server
- **EPUB export** alongside PDF/Word
- **Semantic similarity** clustering in the lexicon (embeddings via Ollama)
- **Image generation** per lexicon entry (via local Stable Diffusion)
- **Markdown rendering** toggle for the editor

---

## License

MIT — build your world.
