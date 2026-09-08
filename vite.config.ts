import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  return {
    base: mode === 'production' ? '/splendid-eculid/' : '/',
    plugins: [react()],
    define: {
      'process.env.GEMINI_API_KEY': JSON.stringify(mode === 'development' ? (env.GEMINI_API_KEY || '') : ''),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
    },
  };
});
