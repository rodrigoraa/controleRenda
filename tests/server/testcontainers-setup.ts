import { beforeAll, afterAll } from "vitest";
import { createPool, migrate } from "../../server/db";
import { execSync } from "node:child_process";

let databaseUrl: string;

// Check if Docker is available
function isDockerAvailable(): boolean {
  try {
    execSync("docker version", { stdio: "ignore", timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

async function startTestDatabase(): Promise<string> {
  // If TEST_DATABASE_URL is already set, use it (CI or manual override)
  if (process.env.TEST_DATABASE_URL) {
    databaseUrl = process.env.TEST_DATABASE_URL;
    const pool = createPool(databaseUrl);
    await migrate(pool);
    await pool.end();
    return databaseUrl;
  }

  // If Docker is available, use testcontainers
  if (isDockerAvailable()) {
    const { PostgreSqlContainer } = await import("@testcontainers/postgresql");
    const container = await new PostgreSqlContainer("postgres:16-alpine")
      .withDatabase("controle_test")
      .withUsername("controle_test")
      .withPassword("test_password_ci_only")
      .withExposedPorts(5432)
      .start();

    const host = container.getHost();
    const port = container.getMappedPort(5432);
    databaseUrl = `postgresql://controle_test:test_password_ci_only@${host}:${port}/controle_test`;

    process.env.TEST_DATABASE_URL = databaseUrl;
    process.env.DATABASE_URL = databaseUrl;

    // Store container reference for cleanup
    (global as any).__testContainer = container;

    const pool = createPool(databaseUrl);
    await migrate(pool);
    await pool.end();

    return databaseUrl;
  }

  // Fallback: require TEST_DATABASE_URL to be set
  throw new Error(
    "TEST_DATABASE_URL não está definido e Docker não está disponível. " +
    "Configure TEST_DATABASE_URL ou inicie o Docker para usar testcontainers."
  );
}

async function stopTestDatabase(): Promise<void> {
  const container = (global as any).__testContainer;
  if (container) {
    await container.stop();
  }
}

export function getTestDatabaseUrl(): string {
  return databaseUrl;
}

// Global test setup
beforeAll(async () => {
  await startTestDatabase();
}, 120_000);

afterAll(async () => {
  await stopTestDatabase();
}, 30_000);

// Helper to create a fresh pool for each test file
export function createTestPool() {
  return createPool(getTestDatabaseUrl());
}