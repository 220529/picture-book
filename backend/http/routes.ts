import { plan, renderBook, samples, styles, audiences } from '../story.mjs'
import { materialize } from '../planning.mjs'
import type { ChatHistory } from '../chat/history.mjs'
import { drawLimits, type DrawQueue } from '../drawing/queue.ts'
import type { BookService } from '../books/service.ts'
import type { Library } from '../library.mjs'
import type { Kind, ProviderRegistry } from '../models/registry.ts'
import type { ModelService } from '../models/service.ts'

type Services = {
  library: Library
  books: BookService
  providers: ProviderRegistry
  models: ModelService
  queue: DrawQueue
  chats: ChatHistory
}

export function routes({ library, books, providers, models, queue, chats }: Services) {
  return {
    home: () => ({ shelf: library.shelf(), ...providers.state(), drawLimits, styles, audiences, samples, ...queue.status() }),
    progress: () => queue.status(),
    book: (id: string) => books.detail(id),
    directory: (id: string) => library.directory(id),
    reader: (id: string) => renderBook(library.book(id)),
    post: {
      '/api/plan': (input: { outline?: unknown }) => input.outline ? materialize(input,input.outline) : plan(input),
      '/api/create': books.create.bind(books),
      '/api/drawing': books.saveDrawing.bind(books),
      '/api/draw': books.draw.bind(books),
      '/api/keep': books.keep.bind(books),
      '/api/export': books.exportAgain.bind(books),
      '/api/stop': ({ id }: { id: string }) => queue.stop(id),
      '/api/configure': models.configure.bind(models),
      '/api/remove': models.remove.bind(models),
      '/api/default': ({ id, kind }: { id: string; kind?: Kind }) => providers.setDefault(id, kind),
      '/api/text-models': models.textModels.bind(models),
      '/api/text-test': models.testText.bind(models),
      '/api/plan-ai': models.plan.bind(models),
      '/api/chat': models.chat.bind(models),
      '/api/chats': chats.list.bind(chats),
      '/api/chats/remove': chats.remove.bind(chats),
      '/api/write': models.write.bind(models),
      '/api/models': models.imageModels.bind(models),
      '/api/test': models.trial.bind(models),
    },
  }
}
