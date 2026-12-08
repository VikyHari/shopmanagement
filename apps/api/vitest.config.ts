import { defineConfig } from "vitest/config";

// Each test creates users with argon2 password hashing, which is deliberately slow.
export default defineConfig({ test: { testTimeout: 30_000, hookTimeout: 30_000 } });
