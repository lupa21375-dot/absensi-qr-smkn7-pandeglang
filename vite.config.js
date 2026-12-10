import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Semasa `npm run dev`, layan /api dari api/index.js (sama seperti Vercel Functions),
// supaya frontend dan API boleh diuji secara local tanpa Vercel CLI.
function devApi() {
  return {
    name: 'dev-api',
    configureServer(server) {
      server.middlewares.use('/api', async (req, res) => {
        try {
          const method = req.method || 'GET';
          let body;
          if (!['GET', 'HEAD'].includes(method)) {
            const chunks = [];
            for await (const c of req) chunks.push(c);
            body = chunks.length ? Buffer.concat(chunks) : undefined;
          }

          const origin = `http://${req.headers.host || 'localhost'}`;
          const url = new URL(req.originalUrl || req.url || '/api', origin);
          const request = new Request(url, {
            method,
            headers: Object.entries(req.headers).filter(([, v]) => typeof v === 'string'),
            body
          });

          const mod = await server.ssrLoadModule('/api/index.js');
          const handler = mod[method];
          const response = handler
            ? await handler(request)
            : new Response('Method Not Allowed', { status: 405 });

          res.statusCode = response.status;
          response.headers.forEach((v, k) => res.setHeader(k, v));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (err) {
          server.config.logger.error(`[dev-api] ${err.stack || err}`);
          res.statusCode = 500;
          res.end(JSON.stringify({ status: 'error', pesan: 'Dev API gagal', kode: 'RALAT_SERVER' }));
        }
      });
    }
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Muatkan .env ke process.env untuk API sahaja. Hanya pemboleh ubah VITE_* sampai ke browser.
  const env = loadEnv(mode, process.cwd(), '');
  for (const [k, v] of Object.entries(env)) {
    if (process.env[k] === undefined) process.env[k] = v;
  }

  return {
    plugins: [react(), tailwindcss(), devApi()],
    base: './', // relative path for GitHub Pages / subpaths
  };
})
