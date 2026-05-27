/* eslint-disable @typescript-eslint/no-floating-promises, @typescript-eslint/no-non-null-assertion, @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-confusing-void-expression, @typescript-eslint/method-signature-style, prefer-template, no-new, @typescript-eslint/no-unnecessary-type-assertion, no-underscore-dangle, no-empty-function, init-declarations */
import { deepStrictEqual, ok, strictEqual } from "node:assert";
import type { IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { WebSocket } from "../src/websocket.js";
import {
  WebSocketServer,
  type IWebSocketServerOptions,
} from "../src/websocket-server.js";

/** Spin up a WebSocketServer on a random localhost port. */
async function listen(
  options: Omit<IWebSocketServerOptions, "port"> = {},
): Promise<{
  wss: WebSocketServer;
  url: string;
  close: () => Promise<void>;
}> {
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

/** Wait for a single event, returning its argument tuple. */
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

/** Connect a fresh client, resolve once it's OPEN. */
async function connect(
  url: string,
  protocols?: string[],
  options?: ConstructorParameters<typeof WebSocket>[2],
): Promise<WebSocket> {
  const client = new WebSocket(url, protocols, options);
  await once(client, "open");
  return client;
}

describe("WebSocket e2e", () => {
  describe("DOM-style API", () => {
    test("addEventListener/removeEventListener live on the prototype", () => {
      const ws = new WebSocket(null);
      ws.on("error", () => {});
      strictEqual(typeof ws.addEventListener, "function");
      strictEqual(typeof ws.removeEventListener, "function");
      // No own-property shadowing: must resolve through the prototype.
      strictEqual(
        Object.getOwnPropertyDescriptor(ws, "addEventListener"),
        // eslint-disable-next-line no-undefined
        undefined,
      );
      strictEqual(
        Object.getOwnPropertyDescriptor(ws, "removeEventListener"),
        // eslint-disable-next-line no-undefined
        undefined,
      );
    });

    test("on* setters wire up listeners via EventTarget", async () => {
      const server = await listen();
      server.wss.on("connection", (ws) => {
        ws.send("hi");
      });

      const client = new WebSocket(server.url);
      const opened = new Promise<unknown>((resolve) => {
        client.onopen = (event): void => resolve(event);
      });
      const messaged = new Promise<{ data: unknown }>((resolve) => {
        client.onmessage = (event): void => resolve(event);
      });

      const openEvent = (await opened) as { type: string; target: unknown };
      strictEqual(openEvent.type, "open");
      strictEqual(openEvent.target, client);

      const msgEvent = await messaged;
      strictEqual(msgEvent.data, "hi");

      client.close();
      await once(client, "close");
      await server.close();
    });

    test("reassigning on* replaces the previous listener", () => {
      const ws = new WebSocket(null);
      ws.on("error", () => {});
      const a = (): void => {};
      const b = (): void => {};
      ws.onopen = a;
      ws.onopen = b;
      // The `'open'` event emitter must hold exactly one wrapper, and its
      // `kListener` must point at the most recent handler.
      strictEqual(ws.listenerCount("open"), 1);
    });

    test("setting on* to null removes the handler", () => {
      const ws = new WebSocket(null);
      ws.on("error", () => {});
      ws.onopen = (): void => {};
      strictEqual(ws.listenerCount("open"), 1);
      ws.onopen = null;
      strictEqual(ws.listenerCount("open"), 0);
    });
  });

  describe("handshake", () => {
    test("client connects and both ends emit 'open'", async () => {
      const server = await listen();
      const connArgs = once(server.wss, "connection");

      const client = await connect(server.url);
      const [serverWs] = (await connArgs) as [WebSocket];

      strictEqual(client.readyState, WebSocket.OPEN);
      strictEqual(serverWs.readyState, WebSocket.OPEN);
      strictEqual(client.url, server.url + "/");

      client.close();
      await once(client, "close");
      await server.close();
    });

    test("client throws on invalid URL", () => {
      try {
        new WebSocket("not-a-url");
        ok(false, "should have thrown");
      } catch (err) {
        ok(err instanceof SyntaxError);
        ok((err as Error).message.includes("Invalid URL"));
      }
    });

    test("http:// is silently coerced to ws://", async () => {
      const server = await listen();
      const httpUrl = server.url.replace("ws://", "http://");

      const client = await connect(httpUrl);
      ok(client.url.startsWith("ws://"));

      client.close();
      await once(client, "close");
      await server.close();
    });

    test("subprotocol negotiation succeeds", async () => {
      const server = await listen();
      const connArgs = once(server.wss, "connection");

      const client = await connect(server.url, ["chat", "echo"]);
      const [serverWs] = (await connArgs) as [WebSocket];

      strictEqual(client.protocol, "chat");
      strictEqual(serverWs.protocol, "chat");

      client.close();
      await once(client, "close");
      await server.close();
    });

    test("handleProtocols=false → client sees 'Server sent no subprotocol'", async () => {
      const server = await listen({ handleProtocols: () => false });

      const client = new WebSocket(server.url, ["only"]);
      const closePromise = once(client, "close");
      const [err] = (await once(client, "error")) as [Error];
      await closePromise;

      ok(err.message.length > 0);
      strictEqual(client.readyState, WebSocket.CLOSED);
      await server.close();
    });
  });

  describe("messages", () => {
    test("client → server text", async () => {
      const server = await listen();
      const connArgs = once(server.wss, "connection");

      const client = await connect(server.url);
      const [serverWs] = (await connArgs) as [WebSocket];

      const msg = once(serverWs, "message");
      client.send("hello");
      const [data, isBinary] = (await msg) as [Buffer, boolean];
      strictEqual(data.toString(), "hello");
      strictEqual(isBinary, false);

      client.close();
      await once(client, "close");
      await server.close();
    });

    test("server → client binary", async () => {
      const server = await listen();
      server.wss.on("connection", (ws) => {
        ws.send(Buffer.from([1, 2, 3]));
      });

      // The binary frame may arrive in the same TCP packet as the 101
      // response. Attach the listener BEFORE awaiting `open` so the
      // emit can never beat us.
      const client = new WebSocket(server.url);
      const messagePromise = once(client, "message");
      await once(client, "open");
      const [data, isBinary] = (await messagePromise) as [Buffer, boolean];

      deepStrictEqual(data, Buffer.from([1, 2, 3]));
      strictEqual(isBinary, true);

      client.close();
      await once(client, "close");
      await server.close();
    });

    test("number arg coerced to string", async () => {
      const server = await listen();
      server.wss.on("connection", (ws) => {
        ws.on("message", (data: Buffer) => {
          ws.send(data);
        });
      });

      const client = await connect(server.url);
      client.send(42 as any);
      const [echoed] = (await once(client, "message")) as [Buffer];
      strictEqual(echoed.toString(), "42");

      client.close();
      await once(client, "close");
      await server.close();
    });

    test("fragmented send via fin:false then fin:true", async () => {
      const server = await listen();
      server.wss.on("connection", (ws) => {
        ws.on("message", (data: Buffer) => {
          ws.send(data);
        });
      });

      const client = await connect(server.url);
      client.send("Hel", { fin: false });
      client.send("lo", { fin: true });
      const [echoed] = (await once(client, "message")) as [Buffer];
      strictEqual(echoed.toString(), "Hello");

      client.close();
      await once(client, "close");
      await server.close();
    });
  });

  describe("ping/pong", () => {
    test("server pings client; client auto-pongs", async () => {
      const server = await listen();
      const connArgs = once(server.wss, "connection");

      const client = await connect(server.url);
      const [serverWs] = (await connArgs) as [WebSocket];

      const pongPromise = once(serverWs, "pong");
      const pingPromise = once(client, "ping");
      serverWs.ping("hi");

      const [pingData] = (await pingPromise) as [Buffer];
      strictEqual(pingData.toString(), "hi");

      const [pongData] = (await pongPromise) as [Buffer];
      strictEqual(pongData.toString(), "hi");

      client.close();
      await once(client, "close");
      await server.close();
    });

    test("autoPong=false suppresses automatic pong", async () => {
      const server = await listen();
      const connArgs = once(server.wss, "connection");

      const client = await connect(server.url);
      client._autoPong = false;

      const [serverWs] = (await connArgs) as [WebSocket];

      let gotPong = false;
      serverWs.once("pong", () => {
        gotPong = true;
      });

      const pingPromise = once(client, "ping");
      serverWs.ping("nope");
      await pingPromise;

      // Give one event-loop turn for any pong to arrive.
      await new Promise<void>((r) => {
        setTimeout(r, 30);
      });
      strictEqual(gotPong, false);

      client.close();
      await once(client, "close");
      await server.close();
    });
  });

  describe("close", () => {
    test("client close sends code+reason that server sees", async () => {
      const server = await listen();
      const connArgs = once(server.wss, "connection");

      const client = await connect(server.url);
      const [serverWs] = (await connArgs) as [WebSocket];

      const serverClose = once(serverWs, "close");

      client.close(4001, "bye");
      const [code, reason] = (await serverClose) as [number, Buffer];
      strictEqual(code, 4001);
      strictEqual(reason.toString(), "bye");

      await server.close();
    });

    test("terminate() yields code 1006 on the peer", async () => {
      const server = await listen();
      const connArgs = once(server.wss, "connection");

      const client = await connect(server.url);
      const [serverWs] = (await connArgs) as [WebSocket];

      const serverClose = once(serverWs, "close");
      client.terminate();
      const [code] = (await serverClose) as [number];
      strictEqual(code, 1006);

      await server.close();
    });

    test("send() during CONNECTING throws", () => {
      const client = new WebSocket("ws://127.0.0.1:1");
      // Silence the connection refusal that arrives asynchronously.
      client.on("error", () => {});
      try {
        client.send("hi");
        ok(false, "expected throw");
      } catch (err) {
        ok(err instanceof Error);
        ok((err as Error).message.includes("not open"));
      }
      client.terminate();
    });

    test("send() after close calls back with an error", async () => {
      const server = await listen();
      const client = await connect(server.url);
      client.close();
      await once(client, "close");

      const err = await new Promise<Error | null | undefined>((resolve) => {
        client.send("late", (e) => resolve(e));
      });
      ok(err instanceof Error);
      strictEqual(client.readyState, WebSocket.CLOSED);
      await server.close();
    });
  });

  describe("utf-8 validation", () => {
    test("invalid UTF-8 in text frame closes the server-side ws", async () => {
      const server = await listen();
      const connArgs = once(server.wss, "connection");

      const client = await connect(server.url);
      const [serverWs] = (await connArgs) as [WebSocket];

      // The server-side ws will emit `'error'` from the receiver before
      // closing — silence it so the test process doesn't see an unhandled
      // exception.
      const errSeen = once(serverWs, "error");
      const serverClose = once(serverWs, "close");
      // Client may also emit error when the peer closes mid-stream.
      client.on("error", () => {});

      // Smuggle in invalid UTF-8 through the sender directly (regular
      // string would have been encoded via Buffer.byteLength upstream).
      client._sender!.send(Buffer.from([0xc0, 0x28]), {
        binary: false,
        compress: false,
        fin: true,
        mask: true,
      });

      const [err] = (await errSeen) as [Error & { code?: string }];
      strictEqual(err.code, "WS_ERR_INVALID_UTF8");
      // Wait for the close handshake to finish.
      await serverClose;

      client.terminate();
      await server.close();
    });

    test("skipUTF8Validation=true accepts the same bytes", async () => {
      const server = await listen({ skipUTF8Validation: true });
      const connArgs = once(server.wss, "connection");

      const client = await connect(server.url);
      const [serverWs] = (await connArgs) as [WebSocket];

      const messagePromise = once(serverWs, "message");
      client._sender!.send(Buffer.from([0xc0, 0x28]), {
        binary: false,
        compress: false,
        fin: true,
        mask: true,
      });

      const [data] = (await messagePromise) as [Buffer];
      deepStrictEqual(data, Buffer.from([0xc0, 0x28]));

      client.close();
      await once(client, "close");
      await server.close();
    });
  });

  describe("permessage-deflate", () => {
    test("compressed echo round-trip", async () => {
      const server = await listen({ perMessageDeflate: true });
      server.wss.on("connection", (ws) => {
        ws.on("message", (data: Buffer) => {
          ws.send(data, { compress: true });
        });
      });

      const client = await connect(server.url, [], {
        perMessageDeflate: true,
      });
      ok(client.extensions.includes("permessage-deflate"));

      const echo = once(client, "message");
      const payload = "compressible ".repeat(50);
      client.send(payload);
      const [data] = (await echo) as [Buffer];
      strictEqual(data.toString(), payload);

      client.close();
      await once(client, "close");
      await server.close();
    });

    test("client opts out, server enables → no extension negotiated", async () => {
      const server = await listen({ perMessageDeflate: true });
      const client = await connect(server.url, [], {
        perMessageDeflate: false,
      });
      strictEqual(client.extensions, "");

      client.close();
      await once(client, "close");
      await server.close();
    });
  });

  describe("server", () => {
    let server: Awaited<ReturnType<typeof listen>>;

    before(async () => {
      server = await listen();
    });
    after(async () => {
      await server.close();
    });

    test("clientTracking exposes connected sockets", async () => {
      const connArgs = once(server.wss, "connection");
      const client = await connect(server.url);
      // The client's 'open' event fires when the 101 response is received,
      // which is BEFORE the server has added it to `clients`. Wait for the
      // server-side 'connection' event for that.
      const [serverWs] = (await connArgs) as [WebSocket];
      strictEqual(server.wss.clients?.size, 1);

      // Wait for the server-side WebSocket to close — the `clients` set is
      // cleaned up inside that close listener, not on the client's close.
      const serverClosed = once(serverWs, "close");
      client.close();
      await serverClosed;
      strictEqual(server.wss.clients!.size, 0);
    });

    test("verifyClient=false → 401", async () => {
      const rej = await listen({ verifyClient: () => false });
      const client = new WebSocket(rej.url);
      const closePromise = once(client, "close");
      const [err] = (await once(client, "error")) as [Error];
      await closePromise;
      ok((err as Error).message.includes("401"));
      await rej.close();
    });

    test("non-GET upgrade rejected with 405", async () => {
      const { request } = await import("node:http");
      const addr = server.wss.address() as AddressInfo;
      const status = await new Promise<number>((resolve) => {
        const req = request({
          host: "127.0.0.1",
          port: addr.port,
          method: "POST",
          path: "/",
          headers: {
            Connection: "Upgrade",
            Upgrade: "websocket",
            "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
            "Sec-WebSocket-Version": "13",
          },
        });
        req.on("upgrade", (res: IncomingMessage) =>
          resolve(res.statusCode ?? 0),
        );
        req.on("response", (res: IncomingMessage) =>
          resolve(res.statusCode ?? 0),
        );
        req.on("error", () => resolve(-1));
        req.end();
      });
      strictEqual(status, 405);
    });
  });
});
