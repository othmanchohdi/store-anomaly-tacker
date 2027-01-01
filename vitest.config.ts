import { defineConfig } from "vitest/config";

// Kept separate from vite.config.ts so the React Router plugin is not loaded in tests.
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
  },
});
