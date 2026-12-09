// Page d'accueil de usemoneymaker.com : React + kit Liquid Glass (github.com/bilalgursen/liquid-glass, MIT).
// `npm run build` écrit dashboard/public/home/home.js et home.css, chargés par dashboard/public/index.html.
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: '../dashboard/public/home',
    emptyOutDir: true,
    cssCodeSplit: false,
    rollupOptions: {
      input: 'src/main.tsx',
      output: { entryFileNames: 'home.js', chunkFileNames: 'home-[hash].js', assetFileNames: 'home.[ext]' },
    },
  },
})
