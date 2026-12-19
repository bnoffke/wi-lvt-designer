import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the build works from a GitHub Pages project path.
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    rolldownOptions: {
      // Two pages: the designer and the land allocation explainer.
      input: { main: 'index.html', land: 'land.html' },
      output: {
        // Vendor chunks change rarely; keeping them apart lets browsers keep
        // them cached across app deploys.
        advancedChunks: {
          groups: [
            { name: 'maplibre', test: /node_modules[\\/](maplibre-gl|@maplibre)/ },
            { name: 'pmtiles', test: /node_modules[\\/](pmtiles|fflate)/ },
          ],
        },
      },
    },
  },
  server: { port: 5174, strictPort: true },
  preview: { port: 4174, strictPort: true },
});
