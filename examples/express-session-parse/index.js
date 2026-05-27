import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import express from "express";
import session from "express-session";
import { WebSocketServer } from "ws";

function onSocketError(err) {
  console.error(err);
}

const app = express();
const map = new Map();

// We need the same instance of the session parser in express and the
// WebSocket server.
const sessionParser = session({
  saveUninitialized: false,
  secret: "$eCuRiTy",
  resave: false,
});

// Serve static files from the 'public' folder.
app.use(express.static("public"));
app.use(sessionParser);

app.post("/login", (req, res) => {
  // "Log in" the user and stash a userId on the session.
  const id = randomUUID();
  console.log(`Updating session for user ${id}`);
  req.session.userId = id;
  res.send({ result: "OK", message: "Session updated" });
});

app.delete("/logout", (request, response) => {
  const ws = map.get(request.session.userId);
  console.log("Destroying session");
  request.session.destroy(() => {
    if (ws) ws.close();
    response.send({ result: "OK", message: "Session destroyed" });
  });
});

const server = createServer(app);

// WebSocket server completely detached from the HTTP server's upgrade path.
const wss = new WebSocketServer({ clientTracking: false, noServer: true });

server.on("upgrade", (request, socket, head) => {
  socket.on("error", onSocketError);

  console.log("Parsing session from request...");

  sessionParser(request, {}, () => {
    if (!request.session.userId) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }

    console.log("Session is parsed!");
    socket.removeListener("error", onSocketError);

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request);
    });
  });
});

wss.on("connection", (ws, request) => {
  const { userId } = request.session;
  map.set(userId, ws);

  ws.on("error", console.error);

  ws.on("message", (message) => {
    // Session parameters are accessible here via the captured `userId`.
    console.log(`Received message ${message} from user ${userId}`);
  });

  ws.on("close", () => {
    map.delete(userId);
  });
});

server.listen(8080, () => {
  console.log("Listening on http://localhost:8080");
});
