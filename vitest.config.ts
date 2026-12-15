import { defineConfig } from 'vitest/config';

// Unit tests live next to the code in src/ (S0 harness tests in
// scripts/stress/ #29953768 — pure logic, no network); Playwright specs
// live in tests/.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'scripts/stress/*.test.ts'],
    exclude: ['**/node_modules/**', 'tests/**'],
  },
});
