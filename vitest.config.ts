import { defineConfig } from 'vitest/config';

// Unit tests live next to the code in src/; Playwright specs live in tests/.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    exclude: ['**/node_modules/**', 'tests/**'],
  },
});
