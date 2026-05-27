import { tokenChars } from "./validation.js";

/**
 * Parameter value as carried by a parsed `Sec-WebSocket-Extensions` offer.
 * `true` represents a flag-style parameter without a value
 * (e.g. `permessage-deflate; client_no_context_takeover`); strings carry
 * the literal parameter value (quoted-strings are unescaped).
 */
export type IExtensionParamValue = string | true;

/** Map of parameter name → list of values seen on a single offer. */
export type IExtensionParams = Record<string, IExtensionParamValue[]>;

/**
 * Map of extension name → list of offers parsed from the header. Each entry
 * in the array is one comma-separated offer (extensions may be advertised
 * multiple times with different parameter sets).
 *
 * https://datatracker.ietf.org/doc/html/rfc6455#section-9.1
 */
export type IExtensions = Record<string, IExtensionParams[]>;

/** Append `value` to `dest[name]`, creating the array on first write. */
function pushParam(
  dest: IExtensionParams,
  name: string,
  value: IExtensionParamValue,
): void {
  if (typeof dest[name] === "undefined") {
    dest[name] = [value];
  } else {
    dest[name].push(value);
  }
}

/** Append an offer (params map) to the extension's list of offers. */
function pushOffer(
  dest: IExtensions,
  name: string,
  value: IExtensionParams,
): void {
  if (typeof dest[name] === "undefined") {
    dest[name] = [value];
  } else {
    dest[name].push(value);
  }
}

/**
 * Parse a `Sec-WebSocket-Extensions` header value into a map of extension
 * offers (RFC 6455 §9.1). Strict tokenization; throws on any malformed
 * character, misplaced whitespace, or premature end of input.
 *
 * The result uses `Object.create(null)` so property lookups are not shadowed
 * by names from `Object.prototype` (`hasOwnProperty`, `constructor`, …).
 */
export function parse(header: string): IExtensions {
  const offers = Object.create(null) as IExtensions;
  let params = Object.create(null) as IExtensionParams;
  let mustUnescape = false;
  let isEscaping = false;
  let inQuotes = false;
  // Using `null` as the "not yet set" sentinel rather than `undefined`
  // keeps the no-undefined eslint rule happy without changing semantics.
  let extensionName: string | null = null;
  let paramName: string | null = null;
  let start = -1;
  let code = -1;
  let end = -1;
  let i = 0;

  for (; i < header.length; i += 1) {
    code = header.charCodeAt(i);

    if (extensionName === null) {
      if (end === -1 && tokenChars[code] === 1) {
        if (start === -1) {
          start = i;
        }
      } else if (i !== 0 && (code === 0x20 || code === 0x09)) {
        // ' ' or '\t'
        if (end === -1 && start !== -1) {
          end = i;
        }
      } else if (code === 0x3b || code === 0x2c) {
        // ';' or ','
        if (start === -1) {
          throw new SyntaxError(`Unexpected character at index ${i}`);
        }
        if (end === -1) {
          end = i;
        }
        const name = header.slice(start, end);
        if (code === 0x2c) {
          pushOffer(offers, name, params);
          params = Object.create(null) as IExtensionParams;
        } else {
          extensionName = name;
        }
        start = -1;
        end = -1;
      } else {
        throw new SyntaxError(`Unexpected character at index ${i}`);
      }
    } else if (paramName === null) {
      if (end === -1 && tokenChars[code] === 1) {
        if (start === -1) {
          start = i;
        }
      } else if (code === 0x20 || code === 0x09) {
        if (end === -1 && start !== -1) {
          end = i;
        }
      } else if (code === 0x3b || code === 0x2c) {
        if (start === -1) {
          throw new SyntaxError(`Unexpected character at index ${i}`);
        }
        if (end === -1) {
          end = i;
        }
        pushParam(params, header.slice(start, end), true);
        if (code === 0x2c) {
          pushOffer(offers, extensionName, params);
          params = Object.create(null) as IExtensionParams;
          extensionName = null;
        }
        start = -1;
        end = -1;
      } else if (code === 0x3d && start !== -1 && end === -1) {
        // '='
        paramName = header.slice(start, i);
        start = -1;
        end = -1;
      } else {
        throw new SyntaxError(`Unexpected character at index ${i}`);
      }
    } else if (isEscaping) {
      // The value of a quoted-string after unescaping must conform to the
      // token ABNF, so only token characters are valid.
      // Ref: https://datatracker.ietf.org/doc/html/rfc6455#section-9.1
      if (tokenChars[code] !== 1) {
        throw new SyntaxError(`Unexpected character at index ${i}`);
      }
      if (start === -1) {
        start = i;
      } else if (!mustUnescape) {
        mustUnescape = true;
      }
      isEscaping = false;
    } else if (inQuotes) {
      if (tokenChars[code] === 1) {
        if (start === -1) {
          start = i;
        }
      } else if (code === 0x22 && start !== -1) {
        // '"'
        inQuotes = false;
        end = i;
      } else if (code === 0x5c) {
        // '\'
        isEscaping = true;
      } else {
        throw new SyntaxError(`Unexpected character at index ${i}`);
      }
    } else if (code === 0x22 && header.charCodeAt(i - 1) === 0x3d) {
      // '"' immediately after '='
      inQuotes = true;
    } else if (end === -1 && tokenChars[code] === 1) {
      if (start === -1) {
        start = i;
      }
    } else if (start !== -1 && (code === 0x20 || code === 0x09)) {
      if (end === -1) {
        end = i;
      }
    } else if (code === 0x3b || code === 0x2c) {
      if (start === -1) {
        throw new SyntaxError(`Unexpected character at index ${i}`);
      }
      if (end === -1) {
        end = i;
      }
      let value = header.slice(start, end);
      if (mustUnescape) {
        value = value.replace(/\\/gu, "");
        mustUnescape = false;
      }
      pushParam(params, paramName, value);
      if (code === 0x2c) {
        pushOffer(offers, extensionName, params);
        params = Object.create(null) as IExtensionParams;
        extensionName = null;
      }
      paramName = null;
      start = -1;
      end = -1;
    } else {
      throw new SyntaxError(`Unexpected character at index ${i}`);
    }
  }

  if (start === -1 || inQuotes || code === 0x20 || code === 0x09) {
    throw new SyntaxError("Unexpected end of input");
  }

  if (end === -1) {
    end = i;
  }
  const token = header.slice(start, end);
  if (extensionName === null) {
    pushOffer(offers, token, params);
  } else {
    if (paramName === null) {
      pushParam(params, token, true);
    } else if (mustUnescape) {
      pushParam(params, paramName, token.replace(/\\/gu, ""));
    } else {
      pushParam(params, paramName, token);
    }
    pushOffer(offers, extensionName, params);
  }
  return offers;
}

/** Single parameter value (or its scalar/`true` shorthand) accepted by {@link format}. */
export type IFormatParamValue = number | string | true;

/** Map of parameter name to value or list of values. */
export type IFormatParams = Record<
  string,
  IFormatParamValue | IFormatParamValue[]
>;

/** Map of extension name to one or more parameter sets. */
export type IFormatExtensions = Record<string, IFormatParams | IFormatParams[]>;

/**
 * Build a `Sec-WebSocket-Extensions` header value from a structured map.
 * Scalar parameter values are accepted alongside arrays; `true` is encoded
 * as a flag-only parameter (no `=value`).
 */
export function format(extensions: IFormatExtensions): string {
  return Object.keys(extensions)
    .map((extension) => {
      const raw = extensions[extension];
      const configurations: IFormatParams[] = Array.isArray(raw) ? raw : [raw];
      return configurations
        .map((params) =>
          [extension]
            .concat(
              Object.keys(params).map((k) => {
                const rawValues = params[k];
                const values: IFormatParamValue[] = Array.isArray(rawValues)
                  ? rawValues
                  : [rawValues];
                return values
                  .map((v) => (v === true ? k : `${k}=${v}`))
                  .join("; ");
              }),
            )
            .join("; "),
        )
        .join(", ");
    })
    .join(", ");
}
