import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { WebSocket, WebSocketServer } from "ws";

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(here, "..", "test", "fixtures");

const server = createServer({
  cert: readFileSync(resolve(fixtures, "certificate.pem")),
  key: readFileSync(resolve(fixtures, "key.pem")),
});

const wss = new WebSocketServer({ server });

wss.on("connection", (ws) => {
  ws.on("error", console.error);

  ws.on("message", (msg) => {
    console.log(msg.toString());
  });
});

server.listen(() => {
  //
  // The certificate used here is self-signed, so `rejectUnauthorized` is
  // disabled. In a real client connecting to a public server, leave it on
  // (the default) so the certificate chain is verified.
  //
  const { port } = server.address();
  const ws = new WebSocket(`wss://localhost:${port}`, {
    rejectUnauthorized: false,
  });

  ws.on("error", console.error);

  ws.on("open", () => {
    ws.send("All glory to WebSockets!");
  });
});
