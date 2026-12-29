import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Library } from './library.mjs'
import { createImageClient } from './provider.mjs'
import { createTextClient } from './text.mjs'
import { ProviderRegistry } from './models/registry.ts'
import { ModelService } from './models/service.ts'
import { Manuscripts } from './books/manuscripts.mjs'
import { BookService } from './books/service.ts'
import { DrawQueue } from './drawing/queue.ts'
import { ChatHistory } from './chat/history.mjs'
import { preferences } from './preferences.ts'
import { routes } from './http/routes.ts'
import { createHttpServer } from './http/server.mjs'

const storage = fileURLToPath(new URL('../data/library/', import.meta.url))

// 每个服务实例独立持有书库、配置和队列。测试从这里注入临时目录和模拟中转。
export function build({root = storage, connect, sendToTrash} = {}) {
  const authFile = join(root, 'auth.json')
  const library = new Library(root,sendToTrash)
  const providers = new ProviderRegistry(authFile)
  const images = createImageClient(connect)
  const queue = new DrawQueue(library.tasks, images)
  const chats = new ChatHistory(root)
  const models = new ModelService(providers, queue, images, createTextClient(connect), chats)
  const manuscripts = new Manuscripts(library.db,models)
  const books = new BookService(library, providers, queue)
  const server = createHttpServer(routes({preferences:preferences(root), library, books, providers, models, queue, chats, manuscripts}))
  server.once('close', () => books.whenDesignsDone(() => queue.whenIdle(() => manuscripts.whenIdle(() => library.db.close()))))
  return {server, library}
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.umask(0o077)
  const {server} = build()
  server.listen(47821, '127.0.0.1', () => console.log('小小绘本馆   http://localhost:47821/   按 Ctrl+C 退出'))
}
