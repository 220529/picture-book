import { ageHints, defaultAudience, renderBook, samples, styles, audiences } from '../story.mjs'
import { prepareBook } from '../planning.mjs'
import type { ChatHistory } from '../chat/history.mjs'
import { drawLimits, type DrawQueue } from '../drawing/queue.ts'
import type { BookService } from '../books/service.ts'
import type { Library } from '../library.mjs'
import type { Kind, ProviderRegistry } from '../models/registry.ts'
import type { ModelService } from '../models/service.ts'
import {PageTrials,trialImage} from '../books/trials.mjs'
import type { Manuscripts } from '../books/manuscripts.mjs'

import type {preferences} from '../preferences.ts'

type Services = {
  preferences: ReturnType<typeof preferences>
  manuscripts: Manuscripts
  library: Library
  books: BookService
  providers: ProviderRegistry
  models: ModelService
  queue: DrawQueue
  chats: ChatHistory
}

export function routes({ preferences, library, books, providers, models, queue, chats, manuscripts }: Services) {
  const trials=new PageTrials(library,manuscripts,providers,models)
  return {
    home: () => ({ manuscripts: manuscripts.list(), designs: books.designs(), shelf: library.shelf(), ...providers.state(), drawLimits, styles, audiences, ageHints, defaultAudience, samples, ...queue.status() }),
    progress: () => queue.status(),
    book: (id: string) => books.detail(id),
    directory: (id: string) => library.directory(id),
    reader: (id: string) => renderBook(library.book(id),library.editions(id),library.storyId(id)),
    post: {
      '/api/preferences': preferences,
      '/api/manuscripts/start': manuscripts.start.bind(manuscripts),
      '/api/manuscripts/open': manuscripts.open.bind(manuscripts),
      '/api/manuscripts/edit': manuscripts.edit.bind(manuscripts),
      '/api/manuscripts/confirm-story': manuscripts.confirmStory.bind(manuscripts),
      '/api/manuscripts/trial': trials.paint.bind(trials),
      '/api/manuscripts/trial-image': ({id,ticket}:{id:string;ticket:string})=>trialImage(library.db,id,ticket),
      '/api/manuscripts/adopt': trials.select.bind(trials),
      '/api/manuscripts/setting': manuscripts.setVisualSetting.bind(manuscripts),
      '/api/manuscripts/reference': manuscripts.setReference.bind(manuscripts),
      '/api/manuscripts/remove': manuscripts.remove.bind(manuscripts),
      '/api/plan': prepareBook,
      '/api/create': books.create.bind(books),
      '/api/edit': books.edit.bind(books),
      '/api/books/inspect': (input:Parameters<ModelService['inspect']>[0])=>models.inspect(input,library),
      '/api/books/info': ({id}:{id:string})=>library.editionInfo(id),
      '/api/books/setting': books.setVisualSetting.bind(books),
      '/api/books/remove': books.remove.bind(books),
      '/api/books/remove-batch': books.removeBatch.bind(books),
      '/api/books/restyle': (input:Parameters<BookService['restyle']>[0])=>books.restyle(input,models),
      '/api/books/start-design': (input:Parameters<BookService['startDesign']>[0])=>books.startDesign(input,models),
      '/api/books/dismiss-design': books.dismissDesign.bind(books),
      '/api/drawing': books.saveDrawing.bind(books),
      '/api/draw': books.draw.bind(books),
      '/api/keep': books.keep.bind(books),
      '/api/export': books.exportAgain.bind(books),
      '/api/stop': ({ id }: { id: string }) => queue.stop(id),
      '/api/configure': (input: Parameters<ModelService['configure']>[0])=>{manuscripts.assertEditable(input);books.assertEditable(input);return models.configure(input)},
      '/api/remove': (input: Parameters<ModelService['remove']>[0])=>{manuscripts.assertEditable(input);books.assertEditable(input);return models.remove(input)},
      '/api/default': ({ id, kind }: { id: string; kind?: Kind }) => providers.setDefault(id, kind),
      '/api/text-models': models.textModels.bind(models),
      '/api/text-test': models.testText.bind(models),
      '/api/catalog': models.catalog.bind(models),
      '/api/rewrite': models.rewrite.bind(models),
      '/api/plan-ai': models.plan.bind(models),
      '/api/chat': models.chat.bind(models),
      '/api/chats': chats.list.bind(chats),
      '/api/chats/remove': chats.remove.bind(chats),
      '/api/chats/clear-preview': chats.previewClear.bind(chats),
      '/api/chats/clear': chats.clear.bind(chats),
      '/api/condense': models.condense.bind(models),
      '/api/write': models.write.bind(models),
      '/api/models': models.imageModels.bind(models),
      '/api/test': models.trial.bind(models),
    },
  }
}
