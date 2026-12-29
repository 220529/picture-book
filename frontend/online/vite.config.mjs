import {defineConfig} from 'vite'

export default defineConfig({
  publicDir:'../public',
  // 首屏直接并行取书架与阅读器代码，避免弱网下逐层等动态入口。
  plugins:[{name:'shelf-preload',transformIndexHtml(_,ctx){
    const bundle=Object.values(ctx.bundle??{})
    const loaded=new Set()
    function preload(chunk){
      if(!chunk||chunk.type!=='chunk'||loaded.has(chunk.fileName))return
      loaded.add(chunk.fileName)
      for(const name of chunk.imports)preload(ctx.bundle[name])
    }
    for(const chunk of bundle)if(['LibraryApp','Shelf','Reader','transport'].includes(chunk.name))preload(chunk)
    return [...loaded].filter(file=>file!=='app.js').map(file=>({
      tag:'link',attrs:{rel:'modulepreload',href:'/'+file,crossorigin:true},injectTo:'head'
    }))
  }}],
  build:{
    outDir:'../../backend/dist/web',
    emptyOutDir:true,
    rollupOptions:{
      onwarn(warning,show){
        if(warning.code==='MODULE_LEVEL_DIRECTIVE'&&warning.message.includes('use client'))return
        show(warning)
      },
      output:{
        entryFileNames:'app.js',
        manualChunks(id){
          if(id.includes('/node_modules/')&&/\/(react|react-dom|scheduler)\//.test(id))return 'react'
        },
        assetFileNames:'assets/[name]-[hash][extname]'
      }
    }
  }
})
