import {defineConfig} from 'vite'
import {fileURLToPath} from 'node:url'

const target='http://127.0.0.1:47821'
const origin='http://127.0.0.1:5173'
export default defineConfig({
  server:{
    host:'127.0.0.1',port:5173,strictPort:true,
    fs:{
      strict:true,
      allow:['./','../node_modules/'].map(dir=>fileURLToPath(new URL(dir,import.meta.url))),
      deny:['.env','.env.*','*.{crt,pem}','**/.git/**','**/auth.json*','**/data/**']
    },
    proxy:{
      '/api/':{target,changeOrigin:true,configure(proxy){
        proxy.on('proxyReq',(forward,req)=>{
          if(req.headers.origin===origin)forward.setHeader('origin',target)
        })
      }},
      '/books/':{target,changeOrigin:true},
    }
  },
  build:{
    rollupOptions:{
      onwarn(warning,show){
        if(warning.code==='MODULE_LEVEL_DIRECTIVE'&&warning.message.includes('use client'))return
        show(warning)
      },
      output:{manualChunks(id){
        if(id.includes('/node_modules/')&&/\/(react|react-dom|scheduler)\//.test(id))return 'react'
      }}
    }
  }
})
