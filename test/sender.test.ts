/* eslint-disable @typescript-eslint/no-floating-promises, curly, @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-confusing-void-expression, no-undefined, class-methods-use-this */
import {
  deepStrictEqual,
  notStrictEqual,
  strictEqual,
  throws,
} from "node:assert";
import { describe, test } from "node:test";
import { EMPTY_BUFFER } from "../src/constants.js";
import { parse } from "../src/extension.js";
import { PerMessageDeflate } from "../src/permessage-deflate.js";
import { Sender } from "../src/sender.js";

/** Minimal Duplex-like socket that captures writes via a callback. */
class MockSocket {
  public readable = true;
  public writable = true;
  public destroyed = false;
  public write: (chunk: any, cb?: (err?: Error | null) => void) => boolean;

  public constructor(
    write?: (chunk: any, cb?: (err?: Error | null) => void) => void,
  ) {
    if (typeof write === "function") {
      this.write = (chunk, cb): boolean => {
        write(chunk, cb);
        return true;
      };
    } else {
      this.write = (): boolean => true;
    }
  }

  public cork(): void {
    /* noop */
  }
  public uncork(): void {
    /* noop */
  }
}

function mockSender(
  write?: (chunk: any, cb?: (err?: Error | null) => void) => void,
  extensions?: Record<string, PerMessageDeflate>,
): { socket: MockSocket; sender: Sender } {
  const socket = new MockSocket(write);
  const sender = new Sender(socket as any, extensions);
  return { socket, sender };
}

describe("Sender", () => {
  describe(".frame", () => {
    test("does not mutate the input buffer if data is `readOnly`", () => {
      const buf = Buffer.from([1, 2, 3, 4, 5]);

      Sender.frame(buf, {
        readOnly: true,
        rsv1: false,
        mask: true,
        opcode: 2,
        fin: true,
      });

      deepStrictEqual(buf, Buffer.from([1, 2, 3, 4, 5]));
    });

    test("honors the `rsv1` option", () => {
      const list = Sender.frame(EMPTY_BUFFER, {
        readOnly: false,
        mask: false,
        rsv1: true,
        opcode: 1,
        fin: true,
      });

      strictEqual((list[0] as Buffer)[0] & 0x40, 0x40);
    });

    test("accepts a string as first argument", () => {
      const list = Sender.frame("€", {
        readOnly: false,
        rsv1: false,
        mask: false,
        opcode: 1,
        fin: true,
      });

      deepStrictEqual(list[0], Buffer.from("8103", "hex"));
      deepStrictEqual(list[1], Buffer.from("e282ac", "hex"));
    });
  });

  describe("#send", () => {
    test("compresses data if compress option is enabled", async () => {
      const chunks: Buffer[] = [];
      const perMessageDeflate = new PerMessageDeflate();
      const done = new Promise<void>((resolve) => {
        const { sender } = mockSender(
          (chunk) => {
            chunks.push(chunk);
            if (chunks.length !== 6) return;

            strictEqual(chunks[0].length, 2);
            strictEqual(chunks[0][0] & 0x40, 0x40);

            strictEqual(chunks[2].length, 2);
            strictEqual(chunks[2][0] & 0x40, 0x40);

            strictEqual(chunks[4].length, 2);
            strictEqual(chunks[4][0] & 0x40, 0x40);
            resolve();
          },
          { "permessage-deflate": perMessageDeflate },
        );

        perMessageDeflate.accept([{}]);

        const options = { compress: true, fin: true };
        const array = new Uint8Array([0x68, 0x69]);

        sender.send(array.buffer, options);
        sender.send(array, options);
        sender.send("hi", options);
      });
      await done;
    });

    describe("when context takeover is disabled", () => {
      test("honors the compression threshold", async () => {
        const chunks: (Buffer | string)[] = [];
        const perMessageDeflate = new PerMessageDeflate();
        const done = new Promise<void>((resolve) => {
          const { sender } = mockSender(
            (chunk) => {
              chunks.push(chunk);
              if (chunks.length !== 2) return;

              strictEqual((chunks[0] as Buffer).length, 2);
              notStrictEqual((chunks[0] as Buffer)[0] & 0x40, 0x40);
              strictEqual(chunks[1], "hi");
              resolve();
            },
            { "permessage-deflate": perMessageDeflate },
          );

          perMessageDeflate.accept(
            parse("permessage-deflate; client_no_context_takeover")[
              "permessage-deflate"
            ],
          );

          sender.send("hi", { compress: true, fin: true });
        });
        await done;
      });

      test("compresses all fragments of a fragmented message", async () => {
        const chunks: Buffer[] = [];
        const perMessageDeflate = new PerMessageDeflate({ threshold: 3 });
        const done = new Promise<void>((resolve) => {
          const { sender } = mockSender(
            (chunk) => {
              chunks.push(chunk);
              if (chunks.length !== 4) return;

              strictEqual(chunks[0].length, 2);
              strictEqual(chunks[0][0] & 0x40, 0x40);
              strictEqual(chunks[1].length, 9);

              strictEqual(chunks[2].length, 2);
              strictEqual(chunks[2][0] & 0x40, 0x00);
              strictEqual(chunks[3].length, 4);
              resolve();
            },
            { "permessage-deflate": perMessageDeflate },
          );

          perMessageDeflate.accept(
            parse("permessage-deflate; client_no_context_takeover")[
              "permessage-deflate"
            ],
          );

          sender.send("123", { compress: true, fin: false });
          sender.send("12", { compress: true, fin: true });
        });
        await done;
      });

      test("does not compress any fragments of a fragmented message", async () => {
        const chunks: Buffer[] = [];
        const perMessageDeflate = new PerMessageDeflate({ threshold: 3 });
        const done = new Promise<void>((resolve) => {
          const { sender } = mockSender(
            (chunk) => {
              chunks.push(chunk);
              if (chunks.length !== 4) return;

              strictEqual(chunks[0].length, 2);
              strictEqual(chunks[0][0] & 0x40, 0x00);
              strictEqual(chunks[1].length, 2);

              strictEqual(chunks[2].length, 2);
              strictEqual(chunks[2][0] & 0x40, 0x00);
              strictEqual(chunks[3].length, 3);
              resolve();
            },
            { "permessage-deflate": perMessageDeflate },
          );

          perMessageDeflate.accept(
            parse("permessage-deflate; client_no_context_takeover")[
              "permessage-deflate"
            ],
          );

          sender.send("12", { compress: true, fin: false });
          sender.send("123", { compress: true, fin: true });
        });
        await done;
      });

      test("compresses empty buffer as first fragment", async () => {
        const chunks: Buffer[] = [];
        const perMessageDeflate = new PerMessageDeflate({ threshold: 0 });
        const done = new Promise<void>((resolve) => {
          const { sender } = mockSender(
            (chunk) => {
              chunks.push(chunk);
              if (chunks.length !== 4) return;

              strictEqual(chunks[0].length, 2);
              strictEqual(chunks[0][0] & 0x40, 0x40);
              strictEqual(chunks[1].length, 5);

              strictEqual(chunks[2].length, 2);
              strictEqual(chunks[2][0] & 0x40, 0x00);
              strictEqual(chunks[3].length, 6);
              resolve();
            },
            { "permessage-deflate": perMessageDeflate },
          );

          perMessageDeflate.accept(
            parse("permessage-deflate; client_no_context_takeover")[
              "permessage-deflate"
            ],
          );

          sender.send(Buffer.alloc(0), { compress: true, fin: false });
          sender.send("data", { compress: true, fin: true });
        });
        await done;
      });

      test("compresses empty buffer as last fragment", async () => {
        const chunks: Buffer[] = [];
        const perMessageDeflate = new PerMessageDeflate({ threshold: 0 });
        const done = new Promise<void>((resolve) => {
          const { sender } = mockSender(
            (chunk) => {
              chunks.push(chunk);
              if (chunks.length !== 4) return;

              strictEqual(chunks[0].length, 2);
              strictEqual(chunks[0][0] & 0x40, 0x40);
              strictEqual(chunks[1].length, 10);

              strictEqual(chunks[2].length, 2);
              strictEqual(chunks[2][0] & 0x40, 0x00);
              strictEqual(chunks[3].length, 1);
              resolve();
            },
            { "permessage-deflate": perMessageDeflate },
          );

          perMessageDeflate.accept(
            parse("permessage-deflate; client_no_context_takeover")[
              "permessage-deflate"
            ],
          );

          sender.send("data", { compress: true, fin: false });
          sender.send(Buffer.alloc(0), { compress: true, fin: true });
        });
        await done;
      });
    });
  });

  describe("#ping", () => {
    test("can send a string as ping payload", async () => {
      const perMessageDeflate = new PerMessageDeflate();
      let count = 0;
      const done = new Promise<void>((resolve) => {
        const { sender } = mockSender(
          (data) => {
            count += 1;
            if (count < 3) return;
            if (count === 3) {
              deepStrictEqual(data, Buffer.from([0x89, 0x02]));
            } else {
              strictEqual(data, "hi");
              resolve();
            }
          },
          { "permessage-deflate": perMessageDeflate },
        );

        perMessageDeflate.accept([{}]);

        sender.send("foo", { compress: true, fin: true });
        sender.ping("hi", false);
      });
      await done;
    });

    test("can send a `TypedArray` as ping payload", async () => {
      let count = 0;
      const done = new Promise<void>((resolve) => {
        const { sender } = mockSender((data) => {
          count += 1;
          if (count === 1) {
            deepStrictEqual(data, Buffer.from([0x89, 0x02]));
          } else {
            deepStrictEqual(data, Buffer.from([0x68, 0x69]));
            resolve();
          }
        });
        const array = new Uint8Array([0x68, 0x69]);
        sender.ping(array, false);
      });
      await done;
    });

    test("can send an `ArrayBuffer` as ping payload", async () => {
      let count = 0;
      const done = new Promise<void>((resolve) => {
        const { sender } = mockSender((data) => {
          count += 1;
          if (count === 1) {
            deepStrictEqual(data, Buffer.from([0x89, 0x02]));
          } else {
            deepStrictEqual(data, Buffer.from([0x68, 0x69]));
            resolve();
          }
        });
        const array = new Uint8Array([0x68, 0x69]);
        sender.ping(array.buffer, false);
      });
      await done;
    });

    test("can send a `Blob` as ping payload", async () => {
      let count = 0;
      const done = new Promise<void>((resolve) => {
        const { sender } = mockSender((data) => {
          count += 1;
          if (count % 2 === 1) {
            deepStrictEqual(data, Buffer.from([0x89, 0x02]));
          } else {
            deepStrictEqual(data, Buffer.from([0x68, 0x69]));
            if (count === 4) resolve();
          }
        });
        const blob = new Blob(["hi"]);
        sender.ping(blob, false);
        sender.ping(blob, false);
      });
      await done;
    });
  });

  describe("#pong", () => {
    test("can send a string as pong payload", async () => {
      const perMessageDeflate = new PerMessageDeflate();
      let count = 0;
      const done = new Promise<void>((resolve) => {
        const { sender } = mockSender(
          (data) => {
            count += 1;
            if (count < 3) return;
            if (count === 3) {
              deepStrictEqual(data, Buffer.from([0x8a, 0x02]));
            } else {
              strictEqual(data, "hi");
              resolve();
            }
          },
          { "permessage-deflate": perMessageDeflate },
        );

        perMessageDeflate.accept([{}]);

        sender.send("foo", { compress: true, fin: true });
        sender.pong("hi", false);
      });
      await done;
    });

    test("can send a `TypedArray` as pong payload", async () => {
      let count = 0;
      const done = new Promise<void>((resolve) => {
        const { sender } = mockSender((data) => {
          count += 1;
          if (count === 1) {
            deepStrictEqual(data, Buffer.from([0x8a, 0x02]));
          } else {
            deepStrictEqual(data, Buffer.from([0x68, 0x69]));
            resolve();
          }
        });
        const array = new Uint8Array([0x68, 0x69]);
        sender.pong(array, false);
      });
      await done;
    });

    test("can send an `ArrayBuffer` as pong payload", async () => {
      let count = 0;
      const done = new Promise<void>((resolve) => {
        const { sender } = mockSender((data) => {
          count += 1;
          if (count === 1) {
            deepStrictEqual(data, Buffer.from([0x8a, 0x02]));
          } else {
            deepStrictEqual(data, Buffer.from([0x68, 0x69]));
            resolve();
          }
        });
        const array = new Uint8Array([0x68, 0x69]);
        sender.pong(array.buffer, false);
      });
      await done;
    });

    test("can send a `Blob` as pong payload", async () => {
      let count = 0;
      const done = new Promise<void>((resolve) => {
        const { sender } = mockSender((data) => {
          count += 1;
          if (count % 2 === 1) {
            deepStrictEqual(data, Buffer.from([0x8a, 0x02]));
          } else {
            deepStrictEqual(data, Buffer.from([0x68, 0x69]));
            if (count === 4) resolve();
          }
        });
        const blob = new Blob(["hi"]);
        sender.pong(blob, false);
        sender.pong(blob, false);
      });
      await done;
    });
  });

  describe("#close", () => {
    test("throws an error if the first argument is invalid", () => {
      const { sender } = mockSender();

      throws(
        () => sender.close("error" as any),
        /^TypeError: First argument must be a valid error code number$/u,
      );

      throws(
        () => sender.close(1004),
        /^TypeError: First argument must be a valid error code number$/u,
      );
    });

    test("throws an error if the second argument is invalid", () => {
      const { sender } = mockSender();

      throws(
        () => sender.close(1000, new Float32Array(20) as any),
        /^TypeError: Second argument must be a string or a Uint8Array$/u,
      );
    });

    test("throws an error if the message is greater than 123 bytes", () => {
      const { sender } = mockSender();

      throws(
        () => sender.close(1000, "a".repeat(124)),
        /^RangeError: The message must not be greater than 123 bytes$/u,
      );
    });

    test("should consume all data before closing", async () => {
      const perMessageDeflate = new PerMessageDeflate();
      let count = 0;
      const done = new Promise<void>((resolve) => {
        const { sender } = mockSender(
          (_data, cb) => {
            count += 1;
            if (typeof cb === "function") cb();
          },
          { "permessage-deflate": perMessageDeflate },
        );

        perMessageDeflate.accept([{}]);

        sender.send("foo", { compress: true, fin: true });
        sender.send("bar", { compress: true, fin: true });
        sender.send("baz", { compress: true, fin: true });

        sender.close(1000, undefined, false, () => {
          strictEqual(count, 8);
          resolve();
        });
      });
      await done;
    });
  });
});
