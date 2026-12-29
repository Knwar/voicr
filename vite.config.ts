import { defineConfig, type Plugin } from 'vite';

// The built page may only talk to itself: nothing the user loads can be sent anywhere.
const csp: Plugin = {
  name: 'local-only-csp',
  apply: 'build',
  transformIndexHtml: () => [{
    tag: 'meta',
    injectTo: 'head-prepend',
    attrs: {
      'http-equiv': 'Content-Security-Policy',
      content: "default-src 'self'; connect-src 'self' blob: data:; media-src 'self' blob:; img-src 'self' blob: data:; font-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'",
    },
  }],
};

export default defineConfig({ base: './', plugins: [csp], build: { target: 'es2022', chunkSizeWarningLimit: 900 } });
