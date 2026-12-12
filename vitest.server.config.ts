import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/server/**/*.test.ts"],
    fileParallelism: false,
    hookTimeout: 60_000,
    testTimeout: 30_000,
    setupFiles: ["./tests/server/testcontainers-setup.ts"],
    poolOptions: {
      threads: {
        singleThread: true,
      },
    },
  },
});
