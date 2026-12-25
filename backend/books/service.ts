import { Notice } from '../errors.ts'
import { drawLimits, type DrawQueue, type Page } from '../drawing/queue.ts'
import { materialize } from '../planning.mjs'
import { serviceModel } from '../models/connection.mjs'
import { plan } from '../story.mjs'
import type { Library } from '../library.mjs'
import type { ProviderRegistry } from '../models/registry.ts'

type Drawing = { provider: string; model: string; concurrency: number }
type NewBook = Partial<Drawing> & {
  title?: string
  story: string
  style?: number
  audience?: number
  prefix?: string
  cast?: string
  length?: number
  outline?: unknown
  draw?: boolean
  count?: number
}
type DrawInput = Partial<Drawing> & { id: string; page?: number; reviewJob?: number; after?: number }

// 绘本服务决定要画哪些页。调度器只接收已经校验的分组、模型和页列表。
export class BookService {
  private readonly library: Library
  private readonly providers: ProviderRegistry
  private readonly queue: DrawQueue

  constructor(library: Library, providers: ProviderRegistry, queue: DrawQueue) {
    this.library = library
    this.providers = providers
    this.queue = queue
  }

  detail(id: string) {
    return {
      book: this.library.book(id),
      folder: this.library.folderName(id),
      drawing: this.library.drawing(id),
      progress: this.queue.progress(id),
      task: this.library.tasks.latest(id),
      reviews: this.library.tasks.reviews(id),
      exportPending: this.library.exportPending(id),
    }
  }

  private selection(input: Partial<Drawing>, previous?: Drawing): Drawing {
    const provider = input.provider ?? previous?.provider
    const row = this.providers.state().imageProviders.find(item => item.id === provider)
    if (!provider || !row) throw new Notice('请在模型设置里添加中转或重新选择服务分组。')
    const model = serviceModel(input.model ?? (previous?.provider === provider ? previous.model : row.model))
    const concurrency = input.concurrency === undefined ? previous?.concurrency ?? drawLimits.default : input.concurrency
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > drawLimits.max) {
      throw new Notice('同时绘制的页数应为 1 到 ' + drawLimits.max + ' 的整数。')
    }
    return { provider, model, concurrency }
  }

  create(input: NewBook) {
    const book = input.outline === undefined ? plan(input) : materialize(input, input.outline)
    if (input.draw === true && input.count !== book.pages.length) {
      throw new Notice('页数已变化，请重新预览。')
    }
    const drawing = input.provider || input.draw === true ? this.selection(input) : undefined
    const provider = input.draw === true && drawing ? this.providers.image(drawing.provider, drawing.model) : undefined
    const { id, task } = this.library.create(book, drawing, !!provider)
    if (task && provider && drawing) this.queue.start(id, task, provider, drawing.concurrency, book.pages)
    return { id }
  }

  private settings(input: DrawInput) {
    if (input.page != null && (!Number.isInteger(input.page) || input.page < 1)) {
      throw new Notice('页码有误。')
    }
    this.queue.assertIdle(input.id)
    return this.selection(input, this.library.drawing(input.id))
  }

  saveDrawing(input: DrawInput) {
    const drawing = this.settings(input)
    this.library.book(input.id)
    this.library.saveDrawing(input.id, drawing)
  }

  draw(input: DrawInput) {
    const { id, page, reviewJob, after } = input
    const drawing = this.settings(input)
    const pages: Page[] = this.library.book(id).pages
    const tasks = this.library.tasks
    if (after !== undefined && after !== (tasks.latest(id)?.id ?? 0)) {
      throw new Notice('已有更新的绘制任务，请刷新后再确认。')
    }
    const reviews = new Map<number, number>()
    for (const row of tasks.reviews(id)) reviews.set(row.num, row.job)
    if (page ? reviews.get(page) !== reviewJob : reviewJob !== undefined) {
      throw new Notice('请刷新绘本，核对上次请求和用量后，单独确认本页。')
    }
    const pending = pages.filter(p => page ? p.num === page : !p.image && !reviews.has(p.num))
    if (!pending.length && !page && reviews.size) throw new Notice('剩余页面需逐页核对用量，未发送请求。')
    if (!pending.length) throw new Notice('没有待画页面。')
    const provider = this.providers.image(drawing.provider, drawing.model)
    const task = tasks.begin(id, drawing, pending)
    this.queue.start(id, task, provider, drawing.concurrency, pending)
  }

  keep({ id, page, reviewJob }: DrawInput) {
    this.queue.assertIdle(id)
    if (!Number.isInteger(page) || !Number.isInteger(reviewJob)) throw new Notice('请指定要保留原图的页面和任务。')
    this.library.tasks.keep(id, page, reviewJob)
  }

  exportAgain({ id }: { id: string }) {
    this.queue.assertIdle(id)
    if (this.library.exportPending(id) && !this.library.export(id)) {
      throw new Notice('离线文件仍未更新，请检查目录和可用空间。')
    }
  }
}
