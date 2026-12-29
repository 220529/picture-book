import Fastify from 'fastify'
import { Refused, Studio } from './service.js'

export async function start(studio: Studio) {
  const app = Fastify({ logger: false })
  app.addContentTypeParser('application/octet-stream',(_req,stream,done) => done(null,stream))
  app.setErrorHandler((error,_,reply) => {
    if (error instanceof Refused) reply.code(error.status).send({ status: error.status })
    else reply.send(error)
  })
  app.get<{ Params: { id: string } }>('/works/:id', req =>
    studio.read(req.headers.authorization,req.params.id))
  app.post<{ Params: { id: string } }>('/works/:id/reference-check', req =>
    studio.reference(req.headers.authorization,req.params.id,req.body))
  app.post<{ Params: { id: string } }>('/works/:id/draws', async (req,reply) => {
    const result = await studio.draw(req.headers.authorization,req.params.id,req.body)
    return reply.code(202).send(result)
  })
  const url = await app.listen({ host: '127.0.0.1',port: 0 })
  return { url,close: () => app.close() }
}
