import {validFormat,type BookFormat} from '../../shared/bookFormat.ts'
import {sceneSources} from '../../shared/scene.ts'
import { Notice } from '../errors.ts'
import {verifiedTrials} from './trials.mjs'
import { styles } from '../story.mjs'
import type { ModelService } from '../models/service.ts'
import { drawLimits, type DrawQueue, type Page } from '../drawing/queue.ts'
import { prepareBook,checkedPrompt } from '../planning.mjs'
import { serviceModel } from '../models/connection.mjs'
import { imageOptions,checkReference } from '../provider.mjs'
import type { Library } from '../library.mjs'
import type { ProviderRegistry } from '../models/registry.ts'

type Drawing = { provider: string; model: string; concurrency: number; automatic?:boolean; size?:string; quality?:string; origin?:string }
type NewBook = Partial<Drawing> & {
  title?: string
  format?:BookFormat
  reference?:string
  story: string
  adapt?:boolean
  useScenes?:boolean
  targetPages?:number
  pageEnds?:number[]
  style?: number
  audience?: number
  prefix?: string
  cast?: string
  layout?: string
  freedom?: string
  edits?: {num:number; text:string; prompt:string}[]
  manuscript?: {id:string;revision:number}
  adopted?: string[]
  outline?: unknown
  draw?: boolean
  count?: number
}
type DrawInput = Partial<Drawing> & {
  useScenes?:boolean
  id: string; redrawAll?:boolean; count?:number; page?: number; reviewJob?: number; after?: number; useReference?: boolean
  retryReviews?: {num:number;job:number}[]
}

// 绘本服务决定要画哪些页。调度器只接收已经校验的分组、模型和页列表。
export class BookService {
  private readonly library: Library
  private readonly providers: ProviderRegistry
  private readonly queue: DrawQueue
  private readonly styling = new Set<string>()

  constructor(library: Library, providers: ProviderRegistry, queue: DrawQueue) {
    this.library = library
    this.providers = providers
    this.queue = queue
  }

  detail(id: string) {
    return {
      book: this.library.book(id),
      editions: this.library.editions(id),
      folder: this.library.folderName(id),
      imageDetails:this.library.imageDetails(id),
      hasReference:this.library.hasReference(id),
      drawing: this.library.drawing(id),
      progress: this.queue.progress(id),
      task: this.library.tasks.latest(id),
      reviews: this.library.tasks.reviews(id),
      exportPending: this.library.exportPending(id),
    }
  }

  remove({id,ids}:{id:string;ids:string[]}){
    const editions=this.library.editions(id)
    const available=editions.map((row:{id:string})=>row.id)
    if(!Array.isArray(ids)||!available.includes(id)||!ids.includes(id)||new Set(ids).size!==ids.length||
       (ids.length!==1&&ids.length!==available.length)||ids.some(key=>!available.includes(key)))
      throw new Notice('版本列表有变化，请刷新后确认要删除的版本。')
    return this.removeBatch({ids})
  }

  removeBatch({ids}:{ids:string[]}){
    if(!Array.isArray(ids)||!ids.length||ids.some(id=>typeof id!=='string'||!id)||new Set(ids).size!==ids.length)
      throw new Notice('请重新选择要删除的绘本版本。')
    for(const key of ids){
      this.queue.assertIdle(key)
      if(this.styling.has(key))throw new Notice('换画风尚未完成，请稍后再删除。')
    }
    this.library.deleteBooks(ids)
    return {count:ids.length}
  }

  async restyle(input:{id:string;style?:number;design?:string;textProvider:string},models:ModelService){
    const {id,style,design}=input
    const source=this.library.book(id)
    const fresh=design!==undefined
    if(fresh&&(typeof design!=='string'||design.length>500||style!==undefined))throw new Notice('请检查画面要求，最多 500 个字符。')
    const next=fresh?source.style:style!==undefined&&Number.isInteger(style)&&styles[style]
    if(!next||!fresh&&next===source.style)throw new Notice('请选择一种不同的画风。')
    if(this.styling.has(id))throw new Notice('这本书正在设计新版插画，请稍候。')
    this.styling.add(id)
    try{
      const drawing=this.library.drawing(id)
      const {edits,setting,cast}=await models.restyle(input,{...source,size:drawing?.size},fresh?'':next,design)
      const pages=source.pages.map((page:Page,i:number)=>({...page,prompt:edits[i].prompt}))
      // 新版独立配图，不传递原画风的参考图或旧版绘制记录。
      const result=this.library.create({...source,style:next,pages,setting,cast:cast??source.cast},drawing,false,undefined,this.library.storyId(id))
      return {id:result.id}
    }finally{this.styling.delete(id)}
  }

  edit({id,page,text,prompt,before}: {id:string;page:number;text:string;prompt:string;before:unknown}){
    this.queue.assertIdle(id)
    if(this.styling.has(id))throw new Notice('请等待换画风完成再编辑本页。')
    this.library.edit(id,page,text,checkedPrompt(prompt),before)
  }

  private selection(input: Partial<Drawing>, count:number, previous?: Drawing): Drawing {
    const provider = input.provider ?? previous?.provider
    const row = this.providers.state().imageProviders.find(item => item.id === provider)
    if (!provider || !row) throw new Notice('请在「设置」里添加中转或重新选择服务分组。')
    const model = serviceModel(input.model ?? (previous?.provider === provider ? previous.model : row.model))
    const automatic=input.automatic??(input.concurrency===undefined&&(previous?.automatic??!previous))
    const concurrency=automatic?Math.min(drawLimits.max,count):input.concurrency===undefined?previous?.concurrency:input.concurrency
    if (typeof concurrency!=='number'||!Number.isInteger(concurrency) || concurrency < 1 || concurrency > drawLimits.max) {
      throw new Notice('同时绘制的页数应为 1 到 ' + drawLimits.max + ' 的整数。')
    }
    const {size,quality}=imageOptions({...previous,...input})
    if(quality&&quality!=='auto'&&(/K$/.test(quality)!==(row.protocol==='gemini')))throw new Notice('请为当前图片服务重新选择画质。')
    return { provider, model, concurrency, automatic, size, quality, origin:row.base?new URL(row.base).origin:undefined }
  }

  private scenes(id:string,pages:Page[],enabled?:boolean){
    if(enabled===true)return {sources:sceneSources(pages),load:(num:number)=>this.library.sceneReference(id,num)}
  }

  create(input: NewBook) {
    if(input.manuscript){
      const saved=this.library.savedManuscript(input.manuscript,input)
      if(saved)return {id:saved}
    }
    const format=validFormat(input.format)
    if(input.format!==undefined&&!format)throw new Notice('请检查绘本用途和成品尺寸。')
    const book = {...prepareBook(input),format}
    if(input.reference!==undefined)checkReference(input.reference)
    if (input.draw === true && input.count !== book.pages.length) {
      throw new Notice('页数已变化，请重新预览。')
    }
    const drawing = input.provider || input.draw === true ? this.selection(input,book.pages.length) : undefined
    const accepted=verifiedTrials(this.library.db,input,book.pages,drawing)
    const pending=book.pages.filter((p:Page)=>!accepted.some((t:{num:number})=>t.num===p.num))
    if(drawing?.automatic&&pending.length)drawing.concurrency=Math.min(drawing.concurrency,pending.length)
    const provider = input.draw === true && drawing && pending.length ? this.providers.image(drawing.provider, drawing.model) : undefined
    const { id, task } = this.library.create(book, drawing, !!provider,input.reference,undefined,input.manuscript,accepted)
    if (task && provider && drawing) this.queue.start(id, task, {...provider,...imageOptions(drawing),reference:input.reference}, drawing.concurrency, pending, drawing.automatic,this.scenes(id,book.pages,input.useScenes))
    return { id }
  }

  private settings(input: DrawInput) {
    if (input.page != null && (!Number.isInteger(input.page) || input.page < 1)) {
      throw new Notice('页码有误。')
    }
    this.queue.assertIdle(input.id)
    return this.selection(input, this.library.book(input.id).pages.length,this.library.drawing(input.id))
  }

  setVisualSetting({id,setting,before}:{id:string;setting:unknown;before?:unknown}){
    this.queue.assertIdle(id)
    if(this.styling.has(id))throw new Notice('请等待换画风完成再调整画面设定。')
    this.library.setVisualSetting(id,setting,before)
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
    if(input.redrawAll===true&&(page!=null||reviews.size||input.count!==pages.length||after===undefined))
      throw new Notice('整本重画前请刷新并核对页数及待核对的请求。')
    const retry=input.retryReviews
    if(retry!==undefined){
      // 批量确认仅覆盖界面列出的缺图页，已保留旧图的重画请求仍按单页处理。
      const expected=pages.filter(p=>!p.image&&reviews.has(p.num))
      if(page!=null||input.redrawAll||after===undefined||!Array.isArray(retry)||!expected.length||
        retry.length!==expected.length||expected.some(({num},i)=>retry[i]?.num!==num||retry[i]?.job!==reviews.get(num)))
        throw new Notice('待核对页或上次请求已变化，请刷新后重新确认。')
    }
    const pending = input.redrawAll===true?pages:pages.filter(p => page ? p.num === page : !p.image && (retry!==undefined||!reviews.has(p.num)))
    if (!pending.length && !page && reviews.size) throw new Notice('剩余页面需核对上次请求，请刷新后重试。')
    if (!pending.length) throw new Notice('没有待画页面。')
    const provider = this.providers.image(drawing.provider, drawing.model)
    const reference=input.useReference===true?this.library.reference(id):undefined
    if(input.useReference&&!reference)throw new Notice('缺少角色参考图，请刷新绘本。')
    const concurrency=drawing.automatic?Math.min(drawLimits.max,pending.length):drawing.concurrency
    const task = tasks.begin(id, {...drawing,concurrency}, pending)
    this.queue.start(id, task, {...provider,...imageOptions(drawing),reference}, concurrency, pending, drawing.automatic,this.scenes(id,pages,input.useScenes))
  }

  keep({ id, page, reviewJob }: DrawInput) {
    this.queue.assertIdle(id)
    if (!Number.isInteger(page) || !Number.isInteger(reviewJob)) throw new Notice('请指定要保留原图的页面和任务。')
    this.library.book(id)
    this.library.tasks.keep(id, page, reviewJob)
  }

  exportAgain({ id }: { id: string }) {
    this.queue.assertIdle(id)
    this.library.book(id)
    if (this.library.exportPending(id) && !this.library.export(id)) {
      throw new Notice('离线文件仍未更新，请检查目录和可用空间。')
    }
  }
}
