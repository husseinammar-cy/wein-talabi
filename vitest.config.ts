import { defineConfig } from "vitest/config";
import path from "path";
export default defineConfig({
  test: { include: ["tests/unit/**/*.test.ts", "tests/db/**/*.test.ts"], testTimeout: 60000, hookTimeout: 120000 },
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
});
