import { build } from "esbuild";

await build({
  entryPoints: {
    gateway: "apps/gateway-worker/src/docker.ts",
    user: "apps/user-worker/src/docker.ts",
    hub: "apps/hub-worker/src/docker.ts",
    ai: "apps/ai-worker/src/docker.ts",
    oss: "apps/oss-worker/src/docker.ts",
  },
  outdir: "docker-dist",
  entryNames: "[name]",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  sourcemap: true,
  banner: {
    js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
  },
  external: ["pg-native"],
});
