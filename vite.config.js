import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'yes-page-dev-entry',
      apply: 'serve',
      transformIndexHtml: {
        order: 'pre',
        handler: () => readFile(new URL('./web/index.html', import.meta.url), 'utf8'),
      },
      configureServer(server) {
        const scripts = new Map(['room.js','room.css','night.css'].map(name=>['/'+name,new URL('./web/'+name,import.meta.url)]));
        server.middlewares.use(async (req, res, next) => {
          if (!['GET', 'HEAD'].includes(req.method)) return next();
          const route = req.url.split('?')[0];
          if (route === '/studio.js') req.url = req.url.replace('/studio.js', '/main.jsx');
          if (!scripts.has(route)) return next();
          try {
            const script = await readFile(scripts.get(route));
            res.writeHead(200, { 'Content-Type': route.endsWith('.css') ? 'text/css' : 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(req.method === 'HEAD' ? undefined : script);
          } catch (error) {
            next(error);
          }
        });
      },
    },
  ],
  publicDir: '../web',
  root: 'app',
  build: {
    copyPublicDir: false, outDir: '../dist', emptyOutDir: true,
    rollupOptions: {
      input: fileURLToPath(new URL('./app/main.jsx', import.meta.url)),
      output: { entryFileNames: 'studio.js', inlineDynamicImports: true },
    },
  },
  server: {
    host: '127.0.0.1', port: 4892,
    strictPort: true,
    proxy: { '^/(api/|practice)': 'http://127.0.0.1:4893' },
  },
});
