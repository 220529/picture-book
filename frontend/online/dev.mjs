import {fileURLToPath} from 'node:url'
import react from '@vitejs/plugin-react'
import {createServer} from 'vite'

const here=dir=>fileURLToPath(new URL(dir,import.meta.url))
const port=5174
const hosts=new Set(['localhost:'+port,'127.0.0.1:'+port])
export const address='http://localhost:'+port+'/'

export async function startFrontend(target,ready){
  const server=await createServer({
    root:here('./'),publicDir:here('../public/'),cacheDir:here('./node_modules/.vite'),configFile:false,envFile:false,
    plugins:[react(),{
      name:'book-dev-origin',
      configureServer(vite){
        // 先验证浏览器访问的地址，只有同源请求才能改写到内部 API。
        vite.middlewares.use((req,res,next)=>{
          const {host,origin}=req.headers
          if(!hosts.has(host)||origin!==undefined&&origin!=='http://'+host){
            res.writeHead(403).end()
          }else if(req.url.startsWith('/api/')&&!ready()){
            res.writeHead(503,{'Content-Type':'application/json'}).end(JSON.stringify({message:'后端正在重启，请稍后重试'}))
          }else next()
        })
      }
    }],
    server:{
      host:'127.0.0.1',port,strictPort:true,cors:false,
      fs:{
        strict:true,
        allow:['../','../../shared/','../../node_modules/'].map(here),
        deny:['.env','.env.*','*.{crt,pem,key}','**/.git/**','**/auth.json*','**/data/**','**/.runtime/**']
      },
      proxy:{
        '/api/':{target,changeOrigin:true,configure(proxy){
          proxy.on('proxyReq',(forward,req)=>{
            if(req.headers.origin==='http://'+req.headers.host)forward.setHeader('Origin',target)
          })
        }}
      }
    }
  })
  try{return await server.listen()}
  catch(error){await server.close();throw error}
}
