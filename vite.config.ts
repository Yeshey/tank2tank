import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react-swc'
// Remove unused import: import { resolve } from 'path';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  base: './', // relative so the build loads from /ipfs/<CID>/, gateways and previews
  build: {
    rollupOptions: {
      output: {
        // Remove unused getModuleInfo from function parameters
        manualChunks(id /*, { getModuleInfo } */) { // Comment out or remove getModuleInfo
          if (id.includes('node_modules/@babylonjs/core/')) {
            return 'vendor-babylon';
          }
          if (id.includes('node_modules/@dimforge/rapier2d-compat/')) {
            return 'vendor-rapier2d';
          }
          if (id.includes('node_modules/three/')) {
            return 'vendor-three';
          }
          if (id.includes('node_modules/@dimforge/rapier3d-compat/')) {
              return 'vendor-rapier';
          }
          if (id.includes('node_modules/libp2p/') || id.includes('node_modules/@libp2p/')) {
              return 'vendor-libp2p'; // stable across game updates -> IPFS/browser cache friendly
          }
          // Add other rules if needed
        }
      }
    }
  }
})