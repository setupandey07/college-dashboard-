import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig, loadEnv, Plugin } from 'vite';
import { extractSyllabusFromImage } from './server/syllabusExtraction.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function syllabusExtractionDevApi(apiKey: string): Plugin {
  return {
    name: 'syllabus-extraction-dev-api',
    configureServer(server) {
      server.middlewares.use('/api/extract-syllabus', (req, res, next) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ok: false, error: 'Method not allowed. Use POST.' }));
          return;
        }

        const chunks: Buffer[] = [];
        let totalBytes = 0;
        const maxPayloadBytes = 16 * 1024 * 1024; // Allow base64 overhead for <=10MB images

        req.on('data', (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes > maxPayloadBytes) {
            res.statusCode = 413;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: false, error: 'Payload exceeds maximum allowed upload size.' }));
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });

        req.on('end', async () => {
          if (res.writableEnded) return;
          try {
            const rawBody = Buffer.concat(chunks).toString('utf-8');
            const parsedBody = rawBody ? JSON.parse(rawBody) : {};
            const result = await extractSyllabusFromImage(parsedBody, apiKey);
            res.statusCode = result.statusCode;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(result.body));
          } catch (err: any) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(
              JSON.stringify({
                ok: false,
                error: err?.message || 'Malformed JSON request body.'
              })
            );
          }
        });

        req.on('error', () => next());
      });
    }
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const geminiApiKey = env.GEMINI_API_KEY || env.VITE_GEMINI_API_KEY || '';

  return {
    plugins: [react(), tailwindcss(), syllabusExtractionDevApi(geminiApiKey)],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
