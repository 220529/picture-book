import 'reflect-metadata'
import {NestFactory} from '@nestjs/core'
import {FastifyAdapter,type NestFastifyApplication} from '@nestjs/platform-fastify'
import cookie from '@fastify/cookie'
import {publicOrigin} from '../adapters/runtime.js'
import type {Database} from '../adapters/db.js'
import type {FileStore} from '../adapters/storage.js'
import {AppModule} from './app.module.js'

export async function start(db:Database,files:FileStore,port=0,observe?:(duration:number)=>void) {
  const proxy=process.env.PB_STAGE==='isolated'?publicOrigin(process.env.PB_PUBLIC_ORIGIN):undefined
  const app=await NestFactory.create<NestFastifyApplication>(
    AppModule.register(db,files),new FastifyAdapter({bodyLimit:2*1024*1024,trustProxy:proxy?'127.0.0.1':false}),{logger:false,abortOnError:false})
  await app.register(cookie)
  if(observe)app.getHttpAdapter().getInstance().addHook('onResponse',async (req,res)=>{
    if(req.url.startsWith('/api/')&&!req.url.includes('/images/')&&!req.url.endsWith('/download'))observe(res.elapsedTime)
  })
  let origin=''
  app.getHttpAdapter().getInstance().addHook('onRequest',async (req,res)=>{
    res.headers({'cache-control':'private, no-store','x-content-type-options':'nosniff',
      'referrer-policy':'no-referrer','cross-origin-resource-policy':'same-origin',
      'content-security-policy':"default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'"})
    const write=!['GET','HEAD'].includes(req.method)
    if((proxy&&req.headers['x-forwarded-proto']!=='https')||
      (proxy?'https://':'http://')+req.headers.host!==origin || (req.headers.origin && req.headers.origin!==origin) ||
      (write && (req.headers.origin!==origin || req.headers['x-book-request']!=='1' ||
         req.headers['content-type']?.split(';')[0]!=='application/json'))) {
      return res.code(403).send({message:'请从本站访问'})
    }
  })
  await app.listen(port,'127.0.0.1')
  origin=proxy??await app.getUrl()
  return {origin,close:()=>app.close()}
}
