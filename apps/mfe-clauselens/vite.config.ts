import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { federation } from '@module-federation/vite';

export default defineConfig({
  base: 'http://localhost:5177/',
  plugins: [
    react(),
    federation({
      name: 'mfe_clauselens',
      filename: 'remoteEntry.js',
      exposes: {
        './App': './src/App.tsx',
      },
      shared: {
        react: { singleton: true, requiredVersion: '^19.0.0' },
        'react-dom': { singleton: true, requiredVersion: '^19.0.0' },
        '@clauseguard/domain': { singleton: true },
        '@clauseguard/api-client': { singleton: true },
      },
    }),
  ],
  build: {
    target: 'esnext',
  },
  server: {
    port: 5177,
    strictPort: true,
    cors: true,
    origin: 'http://localhost:5177',
  },
  preview: {
    port: 5177,
    strictPort: true,
    cors: true,
  },
});
