import { kForOnEventAttribute, kListener } from "./constants.js";
const kCode = Symbol("kCode");
const kData = Symbol("kData");
const kError = Symbol("kError");
const kMessage = Symbol("kMessage");
const kReason = Symbol("kReason");
const kTarget = Symbol("kTarget");
const kType = Symbol("kType");
const kWasClean = Symbol("kWasClean");
/** DOM-style `Event` carrying just the event type and a back-reference to its dispatcher. */
export class Event {
  [kTarget];
  [kType];
  constructor(type) {
    this[kTarget] = null;
    this[kType] = type;
  }
  get target() {
    return this[kTarget];
  }
  get type() {
    return this[kType];
  }
}
// Make accessors enumerable to match the upstream introspection behavior.
Object.defineProperty(Event.prototype, "target", { enumerable: true });
Object.defineProperty(Event.prototype, "type", { enumerable: true });
/** DOM-style `CloseEvent`: status code + reason that closed the connection. */
export class CloseEvent extends Event {
  [kCode];
  [kReason];
  [kWasClean];
  constructor(type, options = {}) {
    super(type);
    this[kCode] = options.code ?? 0;
    this[kReason] = options.reason ?? "";
    this[kWasClean] = options.wasClean ?? false;
  }
  get code() {
    return this[kCode];
  }
  get reason() {
    return this[kReason];
  }
  get wasClean() {
    return this[kWasClean];
  }
}
Object.defineProperty(CloseEvent.prototype, "code", { enumerable: true });
Object.defineProperty(CloseEvent.prototype, "reason", { enumerable: true });
Object.defineProperty(CloseEvent.prototype, "wasClean", { enumerable: true });
/** DOM-style `ErrorEvent`: wraps an underlying error with a human-readable message. */
export class ErrorEvent extends Event {
  [kError];
  [kMessage];
  constructor(type, options = {}) {
    super(type);
    this[kError] = options.error ?? null;
    this[kMessage] = options.message ?? "";
  }
  get error() {
    return this[kError];
  }
  get message() {
    return this[kMessage];
  }
}
Object.defineProperty(ErrorEvent.prototype, "error", { enumerable: true });
Object.defineProperty(ErrorEvent.prototype, "message", { enumerable: true });
/** DOM-style `MessageEvent`: arbitrary `data` payload received from the peer. */
export class MessageEvent extends Event {
  [kData];
  constructor(type, options = {}) {
    super(type);
    this[kData] = options.data ?? null;
  }
  get data() {
    return this[kData];
  }
}
Object.defineProperty(MessageEvent.prototype, "data", { enumerable: true });
function isHandleEventListener(listener) {
  return typeof listener === "object" && "handleEvent" in listener;
}
function callListener(listener, thisArg, event) {
  if (isHandleEventListener(listener)) {
    listener.handleEvent(event);
  } else {
    listener.call(thisArg, event);
  }
}
/**
 * Mixin that emulates the DOM `EventTarget` interface on top of Node's
 * `EventEmitter`. The host must implement {@link IEventTargetMixinHost}
 * (`listeners`, `on`, `once`, `removeListener`).
 */
export const EventTarget = {
  /** Register a listener. Mirrors `EventTarget.addEventListener`. */
  addEventListener(type, handler, options = {}) {
    for (const existing of this.listeners(type)) {
      if (
        options[kForOnEventAttribute] !== true &&
        existing[kListener] === handler &&
        existing[kForOnEventAttribute] !== true
      ) {
        return;
      }
    }
    // eslint-disable-next-line init-declarations
    let wrapper;
    if (type === "message") {
      wrapper = function (...args) {
        const [data, isBinary] = args;
        const event = new MessageEvent("message", {
          data: isBinary ? data : data.toString(),
        });
        event[kTarget] = this;
        callListener(handler, this, event);
      };
    } else if (type === "close") {
      wrapper = function (...args) {
        const [code, message] = args;
        const event = new CloseEvent("close", {
          code,
          reason: message.toString(),
          wasClean:
            this._closeFrameReceived === true && this._closeFrameSent === true,
        });
        event[kTarget] = this;
        callListener(handler, this, event);
      };
    } else if (type === "error") {
      wrapper = function (...args) {
        const [error] = args;
        const event = new ErrorEvent("error", {
          error,
          message: error.message,
        });
        event[kTarget] = this;
        callListener(handler, this, event);
      };
    } else if (type === "open") {
      wrapper = function () {
        const event = new Event("open");
        event[kTarget] = this;
        callListener(handler, this, event);
      };
    } else {
      return;
    }
    wrapper[kForOnEventAttribute] = options[kForOnEventAttribute] === true;
    wrapper[kListener] = handler;
    if (options.once === true) {
      this.once(type, wrapper);
    } else {
      this.on(type, wrapper);
    }
  },
  /** Remove a listener previously installed via {@link addEventListener}. */
  removeEventListener(type, handler) {
    for (const listener of this.listeners(type)) {
      if (
        listener[kListener] === handler &&
        listener[kForOnEventAttribute] !== true
      ) {
        this.removeListener(type, listener);
        break;
      }
    }
  },
};
