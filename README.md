# Chat App (Postgres)

Real-time chat: **backend** = Express + Socket.IO + Prisma (Postgres), **frontend** = Next.js.

## Run locally

### 1. Database (Docker)
```bash
cd backend
docker compose up -d          # Postgres on localhost:5433 (container: chat-pg)
```
> ⚠️ Never run `docker compose down -v` — `-v` deletes the database volume (all data).

### 2. Backend
```bash
cd backend
cp .env.example .env          # then fill in JWT_SECRET + Cloudinary keys
npm install                   # also runs `prisma generate`
npm run db:migrate            # create/update tables
npm run dev                   # http://localhost:5000
```
Check: `curl localhost:5000/` → `API is running`. Type check: `npm run typecheck`.

### 3. Frontend
```bash
cd frontend
cp .env.example .env.local
npm install
npm run dev                   # http://localhost:3000
```

## How the API is split
- **REST** (`/api/...`): auth, load rooms & message history, uploads, group/DM actions (these also broadcast live).
- **Socket.IO** (same port): live actions — `message:send/edit/delete/hide`, `room:read`, `room:delivered`;
  server pushes `message:new/updated/hidden`, `room:new/updated/removed/read/delivered`, `user:delivered`.
  Every socket joins its personal channel `user:<userId>`.
- REST message routes (send/edit/delete/read) are kept on purpose for practice; they don't broadcast.

## Socket test client
```bash
cd backend
npx tsx --env-file=scripts/<user>.env scripts/test-socket.ts
# optional: ROOM=<roomId> (send), EDIT=1, DEL=1, HIDE=1, READ=<roomId>
```
`scripts/*.env` hold test tokens and are git-ignored.

## Deploy on Railway
One project, 3 services: **Postgres** (+ New → Database → PostgreSQL), **backend** (root dir `backend`), **frontend** (root dir `frontend`).

**backend** variables (`backend/railway.json` already runs `prisma migrate deploy` before each deploy and starts with `npm start`):
```
DATABASE_URL=${{Postgres.DATABASE_URL}}
JWT_SECRET=<new long random string>
CORS_ORIGINS=https://<frontend>.up.railway.app
CLOUDINARY_CLOUD_NAME=...
CLOUDINARY_API_KEY=...
CLOUDINARY_API_SECRET=...
```
Don't set `PORT` (Railway sets it) or `VERCEL` (it would turn off the socket server).

**frontend** variables (baked in at build time → redeploy after changing):
```
NEXT_PUBLIC_BACKEND_URL=https://<backend>.up.railway.app
```

Order: Postgres → backend (generate a domain) → frontend with that URL → put the frontend domain in the backend's `CORS_ORIGINS` and redeploy the backend.
# chat-app-Postgress-
