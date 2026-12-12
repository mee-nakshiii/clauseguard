import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { federation } from '@module-federation/vite';

const vaultEntry = process.env.VITE_MFE_CONTRACT_VAULT_URL || 'http://localhost:5174/remoteEntry.js';
const reviewEntry = process.env.VITE_MFE_REVIEW_APPROVAL_URL || 'http://localhost:5175/remoteEntry.js';
const renewalEntry = process.env.VITE_MFE_RENEWAL_ALERTS_URL || 'http://localhost:5176/remoteEntry.js';
const lensEntry = process.env.VITE_MFE_CLAUSELENS_URL || 'http://localhost:5177/remoteEntry.js';

export default defineConfig({
  plugins: [
    react(),
    federation({
      name: 'clauseguard_web_shell',
      remotes: {
        mfe_contract_vault: {
          type: 'module',
          name: 'mfe_contract_vault',
          entry: vaultEntry,
        },
        mfe_review_approval: {
          type: 'module',
          name: 'mfe_review_approval',
          entry: reviewEntry,
        },
        mfe_renewal_alerts: {
          type: 'module',
          name: 'mfe_renewal_alerts',
          entry: renewalEntry,
        },
        mfe_clauselens: {
          type: 'module',
          name: 'mfe_clauselens',
          entry: lensEntry,
        },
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
    port: 5173,
    strictPort: true,
    cors: true,
  },
  preview: {
    port: 5173,
    strictPort: true,
    cors: true,
  },
});
