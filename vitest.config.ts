import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["apps/**/*.test.ts", "packages/**/*.test.ts"],
    exclude: ["**/*.postgres.test.ts", "**/node_modules/**", "**/dist/**"],
    coverage: {
      reporter: ["text", "json-summary"],
    },
  },
});
