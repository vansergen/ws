/**
 * Ambient type shim for the optional native `utf-8-validate` add-on.
 *
 * The package itself does not ship `.d.ts` files. Declare the minimal CJS
 * default-export signature we rely on so that the dynamic `import()` in
 * `src/validation.ts` type-checks without pulling in `any`.
 */
declare module "utf-8-validate" {
  function isValidUTF8(buf: Buffer): boolean;
  export default isValidUTF8;
}
