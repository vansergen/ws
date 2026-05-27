import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { WebSocketServer } from "ws";

const here = dirname(fileURLToPath(import.meta.url));

const app = express();
app.use(express.static(join(here, "public")));

const server = createServer(app);
const wss = new WebSocketServer({ server });

wss.on("connection", (ws) => {
  const id = setInterval(() => {
    ws.send(JSON.stringify(process.memoryUsage()), () => {
      // Ignore write errors — the connection may have closed mid-flight.
    });
  }, 100);
  console.log("started client interval");

  ws.on("error", console.error);

  ws.on("close", () => {
    console.log("stopping client interval");
    clearInterval(id);
  });
});

server.listen(8080, () => {
  console.log("Listening on http://localhost:8080");
});
