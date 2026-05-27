/* eslint-disable @typescript-eslint/no-floating-promises, @typescript-eslint/no-non-null-assertion, curly */
import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { describe, test } from "node:test";
import { EMPTY_BUFFER, kStatusCode } from "../src/constants.js";
import { PerMessageDeflate } from "../src/permessage-deflate.js";
import { Receiver } from "../src/receiver.js";
import { Sender } from "../src/sender.js";

function once<T extends string>(
  emitter: Receiver,
  event: T,
): Promise<unknown[]> {
  return new Promise((resolve) => {
    emitter.once(event, (...args) => {
      resolve(args);
    });
  });
}

describe("Receiver", () => {
  test("parses an unmasked text message", async () => {
    const receiver = new Receiver();
    const result = once(receiver, "message");
    receiver.write(Buffer.from("810548656c6c6f", "hex"));
    const [data, isBinary] = (await result) as [Buffer, boolean];
    deepStrictEqual(data, Buffer.from("Hello"));
    strictEqual(isBinary, false);
  });

  test("parses an empty close message", async () => {
    const receiver = new Receiver();
    const result = once(receiver, "conclude");
    receiver.write(Buffer.from("8800", "hex"));
    const [code, data] = (await result) as [number, Buffer];
    strictEqual(code, 1005);
    strictEqual(data, EMPTY_BUFFER);
  });

  test("parses a close message spanning multiple writes", async () => {
    const receiver = new Receiver();
    const result = once(receiver, "conclude");
    receiver.write(Buffer.from("8806", "hex"));
    receiver.write(Buffer.from("03e8444F4E45", "hex"));
    const [code, data] = (await result) as [number, Buffer];
    strictEqual(code, 1000);
    deepStrictEqual(data, Buffer.from("DONE"));
  });

  test("parses a masked text message", async () => {
    const receiver = new Receiver({ isServer: true });
    const result = once(receiver, "message");
    receiver.write(
      Buffer.from("81933483a86801b992524fa1c60959e68a5216e6cb005ba1d5", "hex"),
    );
    const [data, isBinary] = (await result) as [Buffer, boolean];
    deepStrictEqual(data, Buffer.from('5:::{"name":"echo"}'));
    strictEqual(isBinary, false);
  });

  test("parses a masked text message longer than 125 bytes", async () => {
    const receiver = new Receiver({ isServer: true });
    const msg = Buffer.from("A".repeat(200));
    const list = Sender.frame(msg, {
      fin: true,
      rsv1: false,
      opcode: 0x01,
      mask: true,
      readOnly: true,
    });
    const frame = Buffer.concat(list as Buffer[]);

    const result = once(receiver, "message");
    receiver.write(frame.subarray(0, 2));
    await new Promise<void>((resolve) => {
      setImmediate(() => {
        receiver.write(frame.subarray(2));
        resolve();
      });
    });
    const [data] = (await result) as [Buffer, boolean];
    deepStrictEqual(data, msg);
  });

  test("parses a fragmented message", async () => {
    const receiver = new Receiver();
    const result = once(receiver, "message");
    // FIN=0, opcode=1 (text), len=2, "He"
    receiver.write(Buffer.from("01024865", "hex"));
    // FIN=0, opcode=0 (continuation), len=2, "ll"
    receiver.write(Buffer.from("00026c6c", "hex"));
    // FIN=1, opcode=0 (continuation), len=1, "o"
    receiver.write(Buffer.from("80016f", "hex"));
    const [data, isBinary] = (await result) as [Buffer, boolean];
    deepStrictEqual(data, Buffer.from("Hello"));
    strictEqual(isBinary, false);
  });

  test("parses a ping message", async () => {
    const receiver = new Receiver();
    const result = once(receiver, "ping");
    receiver.write(Buffer.from("89046162636f", "hex"));
    const [data] = (await result) as [Buffer];
    deepStrictEqual(data, Buffer.from("abco"));
  });

  test("parses a pong message", async () => {
    const receiver = new Receiver();
    const result = once(receiver, "pong");
    receiver.write(Buffer.from("8a046162636f", "hex"));
    const [data] = (await result) as [Buffer];
    deepStrictEqual(data, Buffer.from("abco"));
  });

  test("emits an error if RSV2 or RSV3 is set", async () => {
    const receiver = new Receiver();
    const err = once(receiver, "error");
    receiver.write(Buffer.from([0xa2, 0x00]));
    const [error] = (await err) as [
      Error & { code?: string; [kStatusCode]?: number },
    ];
    ok(error instanceof RangeError);
    strictEqual(
      error.message,
      "Invalid WebSocket frame: RSV2 and RSV3 must be clear",
    );
    strictEqual(error.code, "WS_ERR_UNEXPECTED_RSV_2_3");
    strictEqual(error[kStatusCode], 1002);
  });

  test("emits an error if RSV1 is set and no extensions are negotiated", async () => {
    const receiver = new Receiver();
    const err = once(receiver, "error");
    receiver.write(Buffer.from([0xc2, 0x00]));
    const [error] = (await err) as [
      Error & { code?: string; [kStatusCode]?: number },
    ];
    ok(error instanceof RangeError);
    strictEqual(error.code, "WS_ERR_UNEXPECTED_RSV_1");
    strictEqual(error[kStatusCode], 1002);
  });

  test("emits an error if a control frame is fragmented", async () => {
    const receiver = new Receiver();
    const err = once(receiver, "error");
    receiver.write(Buffer.from([0x09, 0x00]));
    const [error] = (await err) as [
      Error & { code?: string; [kStatusCode]?: number },
    ];
    ok(error instanceof RangeError);
    strictEqual(error.code, "WS_ERR_EXPECTED_FIN");
    strictEqual(error[kStatusCode], 1002);
  });

  test("emits an error on invalid opcode", async () => {
    const receiver = new Receiver();
    const err = once(receiver, "error");
    receiver.write(Buffer.from([0x83, 0x00]));
    const [error] = (await err) as [
      Error & { code?: string; [kStatusCode]?: number },
    ];
    ok(error instanceof RangeError);
    strictEqual(error.code, "WS_ERR_INVALID_OPCODE");
    strictEqual(error[kStatusCode], 1002);
  });

  test("emits an error on too-large control frame", async () => {
    const receiver = new Receiver();
    const err = once(receiver, "error");
    receiver.write(Buffer.from([0x89, 0x7e]));
    const [error] = (await err) as [
      Error & { code?: string; [kStatusCode]?: number },
    ];
    ok(error instanceof RangeError);
    strictEqual(error.code, "WS_ERR_INVALID_CONTROL_PAYLOAD_LENGTH");
    strictEqual(error[kStatusCode], 1002);
  });

  test("emits an error if a server receives an unmasked frame", async () => {
    const receiver = new Receiver({ isServer: true });
    const err = once(receiver, "error");
    receiver.write(Buffer.from([0x81, 0x05]));
    const [error] = (await err) as [
      Error & { code?: string; [kStatusCode]?: number },
    ];
    ok(error instanceof RangeError);
    strictEqual(error.code, "WS_ERR_EXPECTED_MASK");
  });

  test("emits an error if a client receives a masked frame", async () => {
    const receiver = new Receiver();
    const err = once(receiver, "error");
    receiver.write(Buffer.from([0x81, 0x85]));
    const [error] = (await err) as [
      Error & { code?: string; [kStatusCode]?: number },
    ];
    ok(error instanceof RangeError);
    strictEqual(error.code, "WS_ERR_UNEXPECTED_MASK");
  });

  test("emits an error on invalid UTF-8 in text frame", async () => {
    const receiver = new Receiver();
    const err = once(receiver, "error");
    // FIN=1, opcode=1, len=2, payload=0xc0 0x28 (invalid UTF-8)
    receiver.write(Buffer.from([0x81, 0x02, 0xc0, 0x28]));
    const [error] = (await err) as [
      Error & { code?: string; [kStatusCode]?: number },
    ];
    ok(error instanceof Error);
    strictEqual(error.code, "WS_ERR_INVALID_UTF8");
    strictEqual(error[kStatusCode], 1007);
  });

  test("skips UTF-8 validation when configured", async () => {
    const receiver = new Receiver({ skipUTF8Validation: true });
    const result = once(receiver, "message");
    receiver.write(Buffer.from([0x81, 0x02, 0xc0, 0x28]));
    const [data, isBinary] = (await result) as [Buffer, boolean];
    deepStrictEqual(data, Buffer.from([0xc0, 0x28]));
    strictEqual(isBinary, false);
  });

  test("emits an error on invalid close code", async () => {
    const receiver = new Receiver();
    const err = once(receiver, "error");
    // FIN=1, opcode=0x08, len=2, code=1004 (reserved)
    receiver.write(Buffer.from([0x88, 0x02, 0x03, 0xec]));
    const [error] = (await err) as [Error & { code?: string }];
    ok(error instanceof RangeError);
    strictEqual(error.code, "WS_ERR_INVALID_CLOSE_CODE");
  });

  test("honors maxPayload", async () => {
    const receiver = new Receiver({ maxPayload: 5 });
    const err = once(receiver, "error");
    receiver.write(
      Buffer.from([0x81, 0x06, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41]),
    );
    const [error] = (await err) as [
      Error & { code?: string; [kStatusCode]?: number },
    ];
    ok(error instanceof RangeError);
    strictEqual(error.code, "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH");
    strictEqual(error[kStatusCode], 1009);
  });

  test("decompresses a permessage-deflate message", async () => {
    const perMessageDeflate = new PerMessageDeflate();
    perMessageDeflate.accept([{}]);

    const receiver = new Receiver({
      extensions: { "permessage-deflate": perMessageDeflate },
    });

    const result = once(receiver, "message");
    const buf = Buffer.from("Hello");
    perMessageDeflate.compress(buf, true, (err, compressed) => {
      if (err) throw err;
      const list = Sender.frame(compressed!, {
        fin: true,
        rsv1: true,
        opcode: 0x01,
        mask: false,
        readOnly: false,
      });
      for (const part of list) receiver.write(part);
    });
    const [data, isBinary] = (await result) as [Buffer, boolean];
    deepStrictEqual(data, buf);
    strictEqual(isBinary, false);
  });

  test("emits binary frames as arraybuffer", async () => {
    const receiver = new Receiver({ binaryType: "arraybuffer" });
    const result = once(receiver, "message");
    // FIN=1, opcode=2, len=3, payload=01 02 03
    receiver.write(Buffer.from([0x82, 0x03, 0x01, 0x02, 0x03]));
    const [data, isBinary] = (await result) as [ArrayBuffer, boolean];
    ok(data instanceof ArrayBuffer);
    deepStrictEqual(new Uint8Array(data), new Uint8Array([1, 2, 3]));
    strictEqual(isBinary, true);
  });

  test("emits binary frames as blob", async () => {
    const receiver = new Receiver({ binaryType: "blob" });
    const result = once(receiver, "message");
    receiver.write(Buffer.from([0x82, 0x03, 0x01, 0x02, 0x03]));
    const [data, isBinary] = (await result) as [Blob, boolean];
    ok(data instanceof Blob);
    strictEqual(data.size, 3);
    strictEqual(isBinary, true);
  });

  test("emits binary frames as fragments", async () => {
    const receiver = new Receiver({ binaryType: "fragments" });
    const result = once(receiver, "message");
    receiver.write(Buffer.from([0x82, 0x03, 0x01, 0x02, 0x03]));
    const [data, isBinary] = (await result) as [Buffer[], boolean];
    ok(Array.isArray(data));
    deepStrictEqual(data, [Buffer.from([1, 2, 3])]);
    strictEqual(isBinary, true);
  });
});
