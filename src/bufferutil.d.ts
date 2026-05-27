/**
 * Ambient type shim for the optional native `bufferutil` add-on.
 *
 * The package itself does not ship `.d.ts` files. Declare the minimal CJS
 * surface we rely on so that the dynamic `import()` in `src/buffer-util.ts`
 * type-checks without pulling in `any`.
 */
declare module "bufferutil" {
  export function mask(
    source: Buffer,
    mask: Buffer,
    output: Buffer,
    offset: number,
    length: number,
  ): void;
  export function unmask(buffer: Buffer, mask: Buffer): void;
}
