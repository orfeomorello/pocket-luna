import { defineConfig } from 'vitest/config'
import { characterRosterPlugin } from './vite.config.ts'

export default defineConfig({
  plugins: [characterRosterPlugin()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
