import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globals: true,
    // Los emuladores son estado compartido: dos archivos en paralelo se
    // pisan los datos sembrados. La suite es chica; la secuencialidad no duele.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
