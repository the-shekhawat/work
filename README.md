# Sketchboard

A real-time collaborative whiteboard with built-in video calls and chat. Sign in, create a board, share the link, and draw, talk and share your screen together.

**Stack:** React (Vite) · Express · MongoDB (Mongoose) · WebSockets (`ws`) · JWT auth

```
sketchboard/
├── server/   Express API (+ optional WebSocket server), port 4000
│   └── src/  index.js · socket.js · routes/ · models/ · middleware/
└── client/   React app (port 5173 in dev)
    └── src/  App.jsx · pages/ (Auth, Rooms, Whiteboard) · draw.js
              components/ (CallPanel, Chat) · call/useCall.js (WebRTC)
```

## Run it locally

You need **Node.js 18+** and **MongoDB** (local install, Docker, or a free MongoDB Atlas cluster).

1. **Start MongoDB.** With Docker: `docker run -d -p 27017:27017 --name mongo mongo:7`
   (or skip this and use an Atlas connection string).
2. **Configure the server:**
   ```bash
   cd server
   cp .env.example .env      # on Windows: copy .env.example .env
   ```
   Open `.env` and set `MONGODB_URI` and a long random `JWT_SECRET`.
3. **Install and start the server:**
   ```bash
   npm install
   npm run dev
   ```
   You should see `MongoDB connected` and `Server running on http://localhost:4000`.
4. **In a second terminal, start the client:**
   ```bash
   cd client
   npm install
   npm run dev
   ```
5. Open **http://localhost:5173**, create an account, and make a board.
   To test collaboration, open the invite link in a second browser (or a private window) signed in as another user.

## How it works

- **Auth:** `POST /api/auth/signup` and `/signin` return a JWT (7 days). Passwords are hashed with bcrypt.
- **Boards:** `POST /api/rooms` creates a board with a 6-character code. `GET /api/rooms` lists your boards.
- **Drawing:** the client connects to `/ws?token=<jwt>`. The server verifies the token (signature checked), then:

  | Client sends | Server does |
  |---|---|
  | `{type:"join", code}` | replies `init` with the board's saved shapes; announces presence |
  | `{type:"add_shape", shape}` | validates, saves to MongoDB, broadcasts `shape_added` |
  | `{type:"update_shape", shape}` | validates, replaces the stored shape (moving a shape, editing text), broadcasts `shape_updated` |
  | `{type:"delete_shape", id}` | deletes, broadcasts `shape_deleted` (used by eraser and undo) |
  | `{type:"clear"}` | owner only: deletes all shapes, broadcasts `cleared` |
  | `{type:"chat", text}` | saves the message, broadcasts `chat` to everyone on the board (history comes with `init`) |
  | `{type:"call_join"}` | replies `call_peers` with who is already in the call; refused when 6 are in it |
  | `{type:"call_leave"}` | leaves the call, broadcasts `call_peer_left` |
  | `{type:"signal", to, data}` | relays a WebRTC offer, answer or ICE candidate to one person in the call |

- **Chat:** messages are stored in MongoDB (`Message` model), so the last 200 are there when someone joins late. Limited to 5 messages per 5 seconds per connection.
- **Video calls and screen sharing:** open the board's side panel and press **Join call**. Video and audio go directly between browsers (WebRTC); the WebSocket above only relays the connection setup. People can join without a camera or mic and still see and hear everyone. If the connection drops, the client reconnects and rejoins the call.
- **Shapes** are stored one per document (`Shape` model), so boards persist and late joiners see everything.
- The board has a fixed 1600×900 coordinate space, so every screen shows the same drawing.
- The client reconnects automatically if the connection drops, and reloads the board on reconnect.

**Tools:** select/move, pen, highlighter, line, arrow, rectangle, ellipse (optionally filled), text, eraser.

- **Text:** pick the Text tool, click the board and type. `Enter` adds a new line; click elsewhere, `Esc` or `Ctrl/Cmd+Enter` finishes. Click (or double-click) existing text to edit it; empty it out to remove it. Choose S/M/L size before placing.
- **Move:** with the Select tool, drag any shape or text to move it. `Delete` removes the selected item.

Shortcuts: `V` move, `P` pen, `H` highlighter, `L` line, `A` arrow, `R` rectangle, `O` ellipse, `T` text, `E` eraser, `Ctrl/Cmd+Z` undo your last action (add, move or text edit). Shortcuts are ignored while you type in chat or a text box.

## Video call notes

- Camera and mic need HTTPS, except on `localhost`.
- Each person connects to every other person (mesh). That works well up to about 6 people, which is the limit the server enforces. For bigger calls, use an SFU such as LiveKit.
- The default setup uses Google's free STUN server. Some strict networks also need a TURN server. Set `VITE_TURN_URL` (comma-separated for several), `VITE_TURN_USERNAME` and `VITE_TURN_CREDENTIAL` when building the client.

## Deploy on Vercel

Everything runs on Vercel: the React app is served statically and the API is one serverless function (`api/index.js`).
Vercel can't keep WebSocket connections open, so the board uses an HTTP transport instead: the client sends changes with
`POST /api/rt/send` and polls `GET /api/rt/poll` about once a second (faster during a video call). Events are kept in
MongoDB for 5 minutes. Drawing, chat, presence and video-call setup all work this way; video itself is still peer-to-peer.

1. Create a free **MongoDB Atlas** cluster. Under *Network Access* allow `0.0.0.0/0` (Vercel has no fixed IP addresses).
2. Push this folder to GitHub and **Import** it in Vercel. Leave the framework preset alone; `vercel.json` sets the build.
3. Add environment variables: `MONGODB_URI` and `JWT_SECRET` (see `.env.example`).
4. Deploy. Open `https://<your-app>.vercel.app/api/health` to check the API, then sign up and make a board.

Or with the CLI: `npm i -g vercel && vercel --prod`.

Optional build variables: `VITE_TURN_URL`, `VITE_TURN_USERNAME`, `VITE_TURN_CREDENTIAL` for calls behind strict networks.

### Other hosts (Render, Railway, Fly.io)

`npm run install:all && npm run build`, then `npm start`. The server also serves the app and opens a real WebSocket at `/ws`,
which you can use by building the client with `VITE_WS_URL=wss://your-host/ws`. Without it, the client uses the HTTP transport everywhere.

## Ideas to extend

Live cursors, resize handles, redo, board sharing permissions, image export of the full board history, a TURN server for calls, an SFU for larger calls.
