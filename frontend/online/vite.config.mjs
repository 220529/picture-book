import {defineConfig} from 'vite'

export default defineConfig({
  publicDir:false,
  build:{
    outDir:'../../online/dist/web',
    emptyOutDir:true,
    rollupOptions:{
      onwarn(warning,show){
        if(warning.code==='MODULE_LEVEL_DIRECTIVE'&&warning.message.includes('use client'))return
        show(warning)
      },
      output:{
        entryFileNames:'app.js',
        assetFileNames:info=>info.names[0]?.endsWith('.css')?'app.css':'[name][extname]'
      }
    }
  }
})
