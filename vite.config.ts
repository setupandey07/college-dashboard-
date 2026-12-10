import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig, loadEnv, Plugin } from 'vite';
import { handleNodeSyllabusRequest } from './server/apiSecurity.ts';
import { handleNodeAiAssistantRequest } from './server/aiAssistant.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function academicCoreDevApi(env: Record<string, string | undefined>): Plugin {
  return {
    name: 'academiccore-dev-api',
    configureServer(server) {
      server.middlewares.use('/api/extract-syllabus', (req, res) => {
        handleNodeSyllabusRequest(req, res, env);
      });
      server.middlewares.use('/api/ai-assistant', (req, res) => {
        handleNodeAiAssistantRequest(req, res, env);
      });
    }
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');

  return {
    plugins: [react(), tailwindcss(), academicCoreDevApi(env)],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            const normId = id.replace(/\\/g, '/');
            if (!normId.includes('/node_modules/')) return undefined;
            if (
              normId.includes('/node_modules/react/') ||
              normId.includes('/node_modules/react-dom/') ||
              normId.includes('/node_modules/scheduler/')
            ) {
              return 'react-vendor';
            }
            if (normId.includes('/node_modules/@firebase/firestore/') || normId.includes('/node_modules/firebase/firestore/')) {
              return 'firebase-firestore';
            }
            if (normId.includes('/node_modules/@firebase/') || normId.includes('/node_modules/firebase/')) {
              return 'firebase-core';
            }
            if (normId.includes('/node_modules/lucide-react/')) {
              return 'lucide-icons';
            }
            if (normId.includes('/node_modules/qrcode')) {
              return 'qrcode-vendor';
            }
            return 'vendor';
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      proxy:
        mode === 'development'
          ? {
              '/api': {
                target: 'http://127.0.0.1:3001',
                changeOrigin: true,
              },
            }
          : undefined,
    },
  };
});
