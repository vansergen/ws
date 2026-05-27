/* eslint-disable @typescript-eslint/no-floating-promises, @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-confusing-void-expression, @typescript-eslint/method-signature-style, no-empty-function, no-inline-comments, line-comment-position, curly, no-promise-executor-return */
import { deepStrictEqual, ok, strictEqual } from "node:assert";
import type { AddressInfo } from "node:net";
import { describe, test } from "node:test";
import type { WebSocket as OurWebSocket } from "../src/websocket.js";
import {
  WebSocketServer,
  type IWebSocketServerOptions,
} from "../src/websocket-server.js";

/**
 * Interop tests: connect the runtime's built-in `globalThis.WebSocket`
 * (Node ≥ 22 / browsers) against our `WebSocketServer` and verify the
 * handshake, framing, and close behavior.
 */

/** Native WebSocket constructor — same shape as the DOM API. */
const NativeWebSocket = globalThis.WebSocket;

async function listen(
  options: Omit<IWebSocketServerOptions, "port"> = {},
): Promise<{ wss: WebSocketServer; url: string; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const wss = new WebSocketServer({ port: 0, ...options }, () => {
      const addr = wss.address() as AddressInfo;
      resolve({
        wss,
        url: `ws://127.0.0.1:${addr.port}`,
        close: () =>
          new Promise<void>((res) => {
            wss.close(() => res());
          }),
      });
    });
    wss.once("error", reject);
  });
}

function once<T extends string>(
  emitter: { once(e: T, l: (...args: any[]) => void): void },
  event: T,
): Promise<unknown[]> {
  return new Promise((resolve) => {
    emitter.once(event, (...args) => resolve(args));
  });
}

function nativeEvent(
  ws: WebSocket,
  event: "open" | "message" | "close" | "error",
): Promise<any> {
  return new Promise((resolve) => {
    ws.addEventListener(event, (e) => resolve(e), { once: true });
  });
}

describe("native WebSocket → our WebSocketServer", () => {
  test("native client opens against our server", async () => {
    const server = await listen();
    const serverConn = once(server.wss, "connection");

    const client = new NativeWebSocket(server.url);
    const opened = nativeEvent(client, "open");
    await opened;
    strictEqual(client.readyState, NativeWebSocket.OPEN);

    const [serverWs] = (await serverConn) as [OurWebSocket];
    strictEqual(serverWs.readyState, 1); // OPEN

    client.close();
    await once(serverWs, "close");
    await server.close();
  });

  test("native client → server text message", async () => {
    const server = await listen();
    const serverConn = once(server.wss, "connection");

    const client = new NativeWebSocket(server.url);
    await nativeEvent(client, "open");

    const [serverWs] = (await serverConn) as [OurWebSocket];
    const messagePromise = once(serverWs, "message");

    client.send("hello from native");
    const [data, isBinary] = (await messagePromise) as [Buffer, boolean];
    strictEqual(data.toString(), "hello from native");
    strictEqual(isBinary, false);

    client.close();
    await once(serverWs, "close");
    await server.close();
  });

  test("server → native client text message", async () => {
    const server = await listen();
    server.wss.on("connection", (ws) => {
      ws.send("hi from server");
    });

    const client = new NativeWebSocket(server.url);
    // Set binaryType so we get a known shape for the data field.
    client.binaryType = "arraybuffer";

    const message = await nativeEvent(client, "message");
    strictEqual(message.data, "hi from server");

    client.close();
    await once(client as any, "close").catch(() => {});
    await server.close();
  });

  test("native client → server binary (arraybuffer)", async () => {
    const server = await listen();
    const serverConn = once(server.wss, "connection");

    const client = new NativeWebSocket(server.url);
    await nativeEvent(client, "open");

    const [serverWs] = (await serverConn) as [OurWebSocket];
    const messagePromise = once(serverWs, "message");

    const payload = new Uint8Array([1, 2, 3, 4, 5]);
    client.send(payload);
    const [data, isBinary] = (await messagePromise) as [Buffer, boolean];
    deepStrictEqual(data, Buffer.from(payload));
    strictEqual(isBinary, true);

    client.close();
    await once(serverWs, "close");
    await server.close();
  });

  test("server → native client binary (arraybuffer)", async () => {
    const server = await listen();
    server.wss.on("connection", (ws) => {
      ws.send(Buffer.from([7, 8, 9]));
    });

    const client = new NativeWebSocket(server.url);
    client.binaryType = "arraybuffer";

    const message = await nativeEvent(client, "message");
    ok(message.data instanceof ArrayBuffer);
    deepStrictEqual(new Uint8Array(message.data), new Uint8Array([7, 8, 9]));

    client.close();
    await server.close();
  });

  test("close handshake delivers code and reason both directions", async () => {
    const server = await listen();
    const serverConn = once(server.wss, "connection");

    const client = new NativeWebSocket(server.url);
    await nativeEvent(client, "open");
    const [serverWs] = (await serverConn) as [OurWebSocket];

    const serverClose = once(serverWs, "close");
    const clientClose = nativeEvent(client, "close");

    client.close(4002, "thanks");

    const [code, reason] = (await serverClose) as [number, Buffer];
    strictEqual(code, 4002);
    strictEqual(reason.toString(), "thanks");

    const closeEvent = await clientClose;
    strictEqual(closeEvent.code, 4002);
    strictEqual(closeEvent.reason, "thanks");
    strictEqual(closeEvent.wasClean, true);

    await server.close();
  });

  test("server-initiated close reaches native client with code+reason", async () => {
    const server = await listen();
    server.wss.on("connection", (ws) => {
      ws.close(4010, "go away");
    });

    const client = new NativeWebSocket(server.url);
    const closeEvent = await nativeEvent(client, "close");
    strictEqual(closeEvent.code, 4010);
    strictEqual(closeEvent.reason, "go away");

    await server.close();
  });

  test("subprotocol negotiated by handleProtocols", async () => {
    const server = await listen({
      handleProtocols: (offered) => {
        // Pick a deterministic value rather than `protocols.values().next()`.
        if (offered.has("chat.v2")) return "chat.v2";
        return false;
      },
    });
    const serverConn = once(server.wss, "connection");

    const client = new NativeWebSocket(server.url, ["chat.v1", "chat.v2"]);
    await nativeEvent(client, "open");
    strictEqual(client.protocol, "chat.v2");

    const [serverWs] = (await serverConn) as [OurWebSocket];
    strictEqual(serverWs.protocol, "chat.v2");

    client.close();
    await once(serverWs, "close");
    await server.close();
  });

  test("ping from server is acked by native client (transparent)", async () => {
    const server = await listen();
    const serverConn = once(server.wss, "connection");

    const client = new NativeWebSocket(server.url);
    await nativeEvent(client, "open");
    const [serverWs] = (await serverConn) as [OurWebSocket];

    const pong = once(serverWs, "pong");
    serverWs.ping("ping-payload");
    const [data] = (await pong) as [Buffer];
    // Native WebSocket auto-replies to ping with pong containing the same
    // payload; this round-trip exercises both the server's framing and the
    // native client's transparent control-frame handling.
    strictEqual(data.toString(), "ping-payload");

    client.close();
    await once(serverWs, "close");
    await server.close();
  });

  test("permessage-deflate round-trip with native client", async () => {
    const server = await listen({ perMessageDeflate: true });
    server.wss.on("connection", (ws) => {
      ws.on("message", (data: Buffer, isBinary: boolean) => {
        // Preserve text/binary opcode so the native client sees a string
        // for what it sent as a string.
        ws.send(isBinary ? data : data.toString(), { compress: true });
      });
    });

    const client = new NativeWebSocket(server.url);
    await nativeEvent(client, "open");

    ok(server.wss.clients);

    const payload = "compressible-".repeat(40);
    const echoed = nativeEvent(client, "message");
    client.send(payload);
    const event = await echoed;
    strictEqual(event.data, payload);

    client.close();
    // Allow the close handshake to finish before tearing down the server.
    await new Promise<void>((r) => setTimeout(r, 20));
    await server.close();
  });

  test("two native clients can talk to the same server", async () => {
    const server = await listen();
    const seen: string[] = [];
    server.wss.on("connection", (ws) => {
      ws.on("message", (data: Buffer) => {
        seen.push(data.toString());
        ws.send(`ack:${data.toString()}`);
      });
    });

    const a = new NativeWebSocket(server.url);
    const b = new NativeWebSocket(server.url);
    await Promise.all([nativeEvent(a, "open"), nativeEvent(b, "open")]);

    const aReply = nativeEvent(a, "message");
    const bReply = nativeEvent(b, "message");
    a.send("from-a");
    b.send("from-b");
    const [aMsg, bMsg] = await Promise.all([aReply, bReply]);

    strictEqual(aMsg.data, "ack:from-a");
    strictEqual(bMsg.data, "ack:from-b");
    deepStrictEqual([...seen].sort(), ["from-a", "from-b"]);

    a.close();
    b.close();
    await server.close();
  });
});
