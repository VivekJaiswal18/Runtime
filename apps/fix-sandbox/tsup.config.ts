import { defineConfig } from "tsup";
export default defineConfig({
  entry: ["src/index.ts"], format: ["cjs"], target: "node22",
  noExternal: [/.*/],          // bundle express, zod, @runtime/sandbox-protocol into dist/index.cjs
  minify: false, clean: true,
});