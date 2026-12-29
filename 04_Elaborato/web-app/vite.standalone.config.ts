import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DELIVERY_DIR_NAME = '00_CONSEGNA';
const DELIVERY_FILE_NAME = 'WebApp_3D_Uranio_vs_Torio.html';
const LEGACY_ROOT_FILE_NAME = 'Reattori_Uranio_vs_Torio.html';

function exportDeliveryStandalonePlugin(): Plugin {
  return {
    name: 'export-delivery-standalone',
    closeBundle() {
      const repoRoot = path.resolve(__dirname, '../..');
      const outDir = path.resolve(__dirname, 'dist-standalone');
      const srcHtml = path.join(outDir, 'index.html');
      const deliveryDir = path.join(repoRoot, DELIVERY_DIR_NAME);
      const destHtml = path.join(deliveryDir, DELIVERY_FILE_NAME);
      const legacyRootHtml = path.join(repoRoot, LEGACY_ROOT_FILE_NAME);
      if (fs.existsSync(srcHtml)) {
        fs.mkdirSync(deliveryDir, { recursive: true });
        fs.copyFileSync(srcHtml, destHtml);
      }
      if (fs.existsSync(legacyRootHtml)) {
        fs.rmSync(legacyRootHtml, { force: true });
      }
      fs.rmSync(outDir, { recursive: true, force: true });
    },
  };
}

export default defineConfig({
  plugins: [react(), viteSingleFile(), exportDeliveryStandalonePlugin()],
  base: './',
  build: {
    outDir: 'dist-standalone',
    emptyOutDir: true,
    sourcemap: false,
    assetsInlineLimit: 100000000,
    cssCodeSplit: false,
  },
});
