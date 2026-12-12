import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { federation } from '@module-federation/vite';

export default defineConfig({
  base: 'http://localhost:5176/',
  plugins: [
    react(),
    federation({
      name: 'mfe_renewal_alerts',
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
    port: 5176,
    strictPort: true,
    cors: true,
    origin: 'http://localhost:5176',
  },
  preview: {
    port: 5176,
    strictPort: true,
    cors: true,
  },
});
