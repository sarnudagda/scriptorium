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

## Running locally vs. on gruve

The **same build runs both ways** — the front-end derives its API and WebSocket URLs from `window.location`, so there is nothing host-specific to edit.

- **Locally:** `npm start`, open `http://localhost:3737`.
- **On a gruve node:** run the same server on the node; it serves the front-end and the API/WS on the node's host. Because scanning goes through the server's `/api/scan` proxy, the browser never needs to reach your Ollama directly — the server (running where Ollama is) does.

```
Browser ──HTTP/WS──► Scriptorium server (local machine or gruve node)
                          │
                          ├── data/store.json   (workspaces + stories)
                          └── /api/scan ──HTTP──► Ollama (localhost:11434)
```

For remote collaborators on a local server, expose it with a tunnel:
```bash
npx ngrok http 3737      # or:  tailscale serve 3737
```
Share a story link via the **Invite Writers** button (it carries `?story=<id>`).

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
