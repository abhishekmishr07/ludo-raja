# Ludo राजा (Ludo Raja)

A polished, mobile-first **2-player online multiplayer Ludo** game built with React, TypeScript, Vite, Framer Motion, Web Audio API, and an authoritative Node.js + Express + Socket.IO server.

## Highlights
- **Private 6-digit Room Codes** with copy button, WhatsApp share, and reconnect support
- **Always Bottom-Left Perspective** — every player always sees their own home yard and card in the bottom-left corner
- **Universal Automatic Capture Detection (Dice 1–6)** — inspects all 4 active gotis after every roll and displays the Capture Opportunity / Multiple Attack Options popup only when a legal capture exists
- **Classic 4-Colour Board & Teardrop Map-Pin Gotis** with smooth box-by-box stride walk, hop physics, ripples, capture shockwave & arc slide-back
- **60fps 3D Ivory Dice** driven by `requestAnimationFrame` physics settled on the server-authoritative result
- **Live Chat + Floating Popup Bubble** (`<Name> wrote: <msg>`) + **Emoji Reactions**
- **Optional Same-Colour Block Protection** toggle (`Classic` / `ON`)
- **Authoritative Match Stats & Idempotency** (event ID deduplication, rolls, sixes, captures, completed gotis, duration)
- **PostgreSQL / Supabase Schema** ready in `db/schema.sql`

## Local Development

```bash
npm install
npm test            # Run all 43 unit tests (rules + universal capture 1-6)
npm run typecheck   # TypeScript strict check
npm run build       # Build production frontend to dist/
```

Run frontend and Socket.IO backend locally in two terminals:

```bash
npm run server      # Authoritative Socket.IO + Express server (http://127.0.0.1:3001)
npm run dev         # Vite dev server with /socket.io proxy (http://127.0.0.1:5173)
```

Or run both from a single port after building:

```bash
npm run build && npm start   # Serves dist/ + Socket.IO at http://127.0.0.1:3001
```

## Deployment

### 1. Frontend → Vercel
- Connect this repository to **Vercel** (uses `vercel.json`).
- **Quick Demo** (2 players on same phone) works out of the box immediately on Vercel.

### 2. Real-Time Socket.IO Backend → Render / Railway / Fly.io
Because Vercel serverless functions do not hold persistent WebSocket rooms in memory, deploy `server/index.ts` to a Node.js host using the included **`render.yaml`** blueprint:
- Build command: `npm install`
- Start command: `npm start`
- Health check: `/api/health`

Then copy your backend URL (e.g. `https://ludo-raja-server.onrender.com`), add **`VITE_SERVER_URL`** to your **Vercel Project Environment Variables**, and redeploy Vercel. Both remote players can now play together across different cities in real time.

## Project Structure
```
db/schema.sql          # Optional PostgreSQL / Supabase persistent schema
public/                # Hero artwork (/hero-ludo-raja.jpg)
server/index.ts        # Authoritative Express + Socket.IO server
src/game/              # Pure TypeScript rules, board, capture & tests
src/shared/protocol.ts # Shared Socket.IO contract types
src/components/        # Board2D, Dice3D, CapturePopup, Chat, Emoji, ResultModal
src/utils/sounds.ts    # Deduplicated Web Audio API sound engine
```
