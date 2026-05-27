/* eslint-disable @typescript-eslint/no-floating-promises, @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-confusing-void-expression, @typescript-eslint/method-signature-style, @typescript-eslint/no-unnecessary-boolean-literal-compare */
import { deepStrictEqual, ok, strictEqual } from "node:assert";
import type { AddressInfo } from "node:net";
import { describe, test } from "node:test";
import { createWebSocketStream } from "../src/stream.js";
import { WebSocket } from "../src/websocket.js";
import {
  WebSocketServer,
  type IWebSocketServerOptions,
} from "../src/websocket-server.js";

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
    emitter.once(event, (...args) => {
      resolve(args);
    });
  });
}

describe("createWebSocketStream", () => {
  test("write on the duplex sends a frame to the peer", async () => {
    const server = await listen();
    const connArgs = once(server.wss, "connection");

    const client = new WebSocket(server.url);
    const stream = createWebSocketStream(client);
    await once(client, "open");
    const [serverWs] = (await connArgs) as [WebSocket];

    const msg = once(serverWs, "message");
    stream.write("hello");
    const [data] = (await msg) as [Buffer];
    strictEqual(data.toString(), "hello");

    // Tear down both sides cleanly: end writable, drain readable, then
    // wait for the duplex's 'close' (which is gated on both sides).
    stream.resume();
    stream.on("end", () => stream.end());
    stream.end();
    await once(stream, "close");
    await server.close();
  });

  test("read returns peer messages as Buffer", async () => {
    const server = await listen();
    server.wss.on("connection", (ws) => {
      ws.send("from-server");
    });

    const client = new WebSocket(server.url);
    const stream = createWebSocketStream(client);

    // The frame may land in the same TCP packet as the 101 response — wait
    // on a data listener registered before `open` is awaited.
    const dataPromise = new Promise<Buffer>((resolve) => {
      stream.once("data", (chunk: Buffer) => resolve(chunk));
    });
    await once(client, "open");

    const data = await dataPromise;
    deepStrictEqual(data, Buffer.from("from-server"));

    stream.end();
    stream.on("end", () => stream.end());
    stream.resume();
    await once(stream, "close");
    await server.close();
  });

  test("end() on duplex closes the WebSocket cleanly", async () => {
    const server = await listen();
    const connArgs = once(server.wss, "connection");

    const client = new WebSocket(server.url);
    const stream = createWebSocketStream(client);
    await once(client, "open");
    const [serverWs] = (await connArgs) as [WebSocket];

    const serverClose = once(serverWs, "close");
    stream.end();

    const [code] = (await serverClose) as [number];
    // Stream `end()` triggers a normal close handshake with no explicit
    // code — peer should see 1005 (no code received).
    strictEqual(code, 1005);

    await server.close();
  });

  test("peer close emits 'end' on the duplex", async () => {
    const server = await listen();
    server.wss.on("connection", (ws) => {
      ws.close(1000, "bye");
    });

    const client = new WebSocket(server.url);
    const stream = createWebSocketStream(client);
    // Drain any pre-close frames so the duplex can transition to ended.
    stream.resume();

    await once(stream, "end");
    ok(stream.readable === false);
    // Writable side is still open until we close it ourselves.
    stream.end();
    await once(stream, "close");
    await server.close();
  });

  test("binary frame from peer arrives as Buffer", async () => {
    const server = await listen();
    server.wss.on("connection", (ws) => {
      ws.send(Buffer.from([1, 2, 3]));
    });

    const client = new WebSocket(server.url);
    const stream = createWebSocketStream(client);
    const dataPromise = new Promise<Buffer>((resolve) => {
      stream.once("data", (chunk: Buffer) => resolve(chunk));
    });
    await once(client, "open");

    const data = await dataPromise;
    ok(Buffer.isBuffer(data));
    deepStrictEqual(data, Buffer.from([1, 2, 3]));

    stream.on("end", () => stream.end());
    stream.resume();
    stream.end();
    await once(stream, "close");
    await server.close();
  });

  test("write during CONNECTING is buffered until OPEN", async () => {
    const server = await listen();
    const connArgs = once(server.wss, "connection");

    const client = new WebSocket(server.url);
    const stream = createWebSocketStream(client);

    // Write immediately, before 'open'.
    stream.write("buffered");

    const [serverWs] = (await connArgs) as [WebSocket];
    const msg = once(serverWs, "message");
    const [data] = (await msg) as [Buffer];
    strictEqual(data.toString(), "buffered");

    stream.on("end", () => stream.end());
    stream.resume();
    stream.end();
    await once(stream, "close");
    await server.close();
  });

  test("connection failure destroys the duplex", async () => {
    // Point at a closed port to force a connection error.
    const client = new WebSocket("ws://127.0.0.1:1");
    const stream = createWebSocketStream(client);
    stream.on("error", () => {
      /* swallow */
    });
    await once(stream, "close");
    strictEqual(stream.destroyed, true);
  });
});
