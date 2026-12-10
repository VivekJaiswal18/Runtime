import { defineConfig } from "tsup";
export default defineConfig({
    entry: ["src/index.ts"], format: ["cjs"], target: "node22",
    noExternal: [/.*/],
    minify: false, clean: true,
});
//# sourceMappingURL=tsup.config.js.map