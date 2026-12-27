import Fastify from 'fastify'
import {pathToFileURL} from 'node:url'
import {connect} from './database.mjs'
import {factors} from './security.mjs'
import {storage} from './objects.mjs'
import {createApi} from './api.ts'

export function app(runtime) {
  const server=Fastify({bodyLimit:512*1024,logger:false,trustProxy:'127.0.0.1',requestTimeout:15000})
  const dispatch=createApi(runtime)
  server.setErrorHandler((err,_req,reply)=>{
    const code=err.statusCode===413?413:err.statusCode>=500?500:400
    return reply.header('cache-control','no-store').code(code).send({error:'无法处理本次请求。',requestId:_req.id})
  })
  server.route({method:['GET','POST','PUT'],url:'/api/*',async handler(req,reply) {
    const result=await dispatch({method:req.method,path:req.url,headers:req.headers,body:req.body,source:req.ip})
    return reply.code(result.status).headers(result.headers).send(result.body)
  }})
  server.addHook('onClose',async()=>runtime.db.close())
  return server
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const server=app({
    origin:process.env.BOOK_ORIGIN,model:process.env.BOOK_IMAGE_MODEL,
    db:await connect(process.env.BOOK_API_URL),factors:await factors(process.env.BOOK_FACTOR_KEY),
    objects:await storage(process.env)
  })
  for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>server.close())
  await server.listen({host:'127.0.0.1',port:47822})
}
