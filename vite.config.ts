import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    return {
      server: {
        port: 3000,
        host: '0.0.0.0',
        allowedHosts: true,
        hmr: false,
        ws: false,
        headers: {
          'Permissions-Policy': 'geolocation=(self)'
        },
        watch: {
          ignored: [
            '**/node_modules/**',
            '**/.git/**',
            '**/dist/**',
            '**/.aistudio/**',
            '**/migrated_prompt_history/**',
            '**/integrations/**',
            '**/api/**',
            '**/backend/**',
            '**/public/assets/**',
            '**/public/docs/**',
            '**/public/mockups/**',
            '**/*.sql',
            '**/*.py',
            '**/*.cjs',
            '**/*.png',
            '**/*.jpg',
            '**/*.jpeg',
            '**/*.webp',
            '**/*.pdf',
            '**/*.har',
            '**/*.md',
            '**/*.txt',
            '**/out.json',
            '**/scrape_result.json',
            '**/test_zillow_output.json',
          ]
        }
      },
      optimizeDeps: {
        entries: ['index.html'],
      },
      plugins: [react()],
      define: {
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      }
    };
});
