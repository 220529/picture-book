import {validFormat,type BookFormat} from '../../shared/bookFormat.ts'
import {sceneKey,sceneSources} from '../../shared/scene.ts'
import {sceneScope} from '../auth.mjs'
import {retryScope} from '../../shared/retry.ts'
import { friendly, Notice } from '../errors.ts'
import {verifiedTrials} from './trials.mjs'
import { styles } from '../story.mjs'
import type { ModelService } from '../models/service.ts'
import { drawLimits, type DrawQueue, type Page } from '../drawing/queue.ts'
import { prepareBook,checkedPrompt } from '../planning.mjs'
import { serviceModel } from '../models/connection.mjs'
import { imageOptions,checkReference } from '../provider.mjs'
import type { Library } from '../library.mjs'
import type { ImageProvider, ProviderRegistry } from '../models/registry.ts'

type Drawing = { provider: string; model: string; concurrency: number; automatic?:boolean; size?:string; quality?:string; origin?:string }
type EditionDraw = Pick<Drawing,'provider'|'model'|'size'|'quality'> & {count:number;latest:string;useScenes?:boolean|string}
type EditionInput = {id:string;style?:number;design?:string;textProvider:string;render?:EditionDraw}
type NewBook = Partial<Drawing> & {
  title?: string
  format?:BookFormat
  reference?:string
  story: string
  adapt?:boolean
  useScenes?:boolean|string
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
  useScenes?:boolean|string; previousImage?:string
  id: string; redrawAll?:boolean; count?:number; page?: number; reviewJob?: number; after?: number; useReference?: boolean
  retryPages?:number[]; retryReviews?: {num:number;job:number}[]
}

// 旧客户端可以单次勾选。浏览器记住的选择必须与即将收图的服务和模型一致。
function sceneEnabled(provider:ImageProvider,choice?:boolean|string){
  if(choice===undefined||typeof choice==='boolean')return choice===true
  if(choice!==sceneKey(sceneScope(provider),provider.model))
    throw new Notice('图片服务或模型已变化，请刷新后确认同场景参考设置。')
  return true
}

// 绘本服务决定要画哪些页。调度器只接收已经校验的分组、模型和页列表。
export class BookService {
  private readonly library: Library
  private readonly providers: ProviderRegistry
  private readonly queue: DrawQueue
  private readonly styling = new Map<string,{provider?:string;label:string}>()
  private readonly retrying = new Set<string>()
  private readonly pending = new Set<Promise<void>>()

  constructor(library: Library, providers: ProviderRegistry, queue: DrawQueue) {
    this.library = library
    this.providers = providers
    this.queue = queue
    library.db.prepare("UPDATE edition_tasks SET error=? WHERE result IS NULL AND error IS NULL")
      .run('上次设计因本机服务退出而中断。原版已保留，未自动重发，请先核对文本用量。')
  }

  assertEditable({id,kind}:{id?:string;kind?:string}){
    if(id&&kind!=='text'&&[...this.styling.values()].some(job=>job.provider===id))
      throw new Notice('新版设计完成后将使用这组图片服务，请在绘制结束后再修改或删除。')
  }

  designs(){
    return this.library.db.prepare('SELECT id,source,started,draw,result,error FROM edition_tasks ORDER BY started DESC').all()
      .map((row:{id:string;draw:number})=>({...row,draw:!!row.draw,retrying:this.retrying.has(row.id)}))
  }

  dismissDesign({id}:{id:string}){
    this.library.db.prepare('DELETE FROM edition_tasks WHERE id=? AND error IS NOT NULL').run(id)
  }

  whenDesignsDone(close:()=>void){
    if(this.pending.size)void Promise.allSettled(this.pending).then(close)
    else close()
  }

  startDesign(input:EditionInput & {request:string;latest:string},models:ModelService){
    const {request,id,latest}=input
    if(typeof request!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(request))throw new Notice('请刷新后再提交。')
    const db=this.library.db
    if(db.prepare('SELECT 1 FROM edition_tasks WHERE id=? AND source=?').get(request,id))return {id:request}
    if(latest!==this.library.editions(id).at(-1)?.id)throw new Notice('已有其他版本，请刷新后查看。')
    const work=this.prepareDesign(input,models)
    db.prepare('INSERT INTO edition_tasks(source,id,started,draw) VALUES(?,?,?,?) ON CONFLICT(source) DO UPDATE SET id=excluded.id,started=excluded.started,draw=excluded.draw,result=NULL,error=NULL')
      .run(id,request,Date.now(),Number(!!input.render))
    const pending=work(request).then(()=>{},(error:unknown)=>{
      db.prepare('UPDATE edition_tasks SET error=? WHERE id=? AND result IS NULL').run(friendly(error),request)
    }).catch(()=>console.error('新版设计状态未写入，请检查本机存储。'))
      .finally(()=>this.pending.delete(pending))
    this.pending.add(pending)
    return {id:request}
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
      const design=this.styling.get(key)
      if(design)throw new Notice(design.label+'尚未完成，请稍后再删除。')
    }
    this.library.deleteBooks(ids)
    return {count:ids.length}
  }

  restyle(input:EditionInput,models:ModelService){
    return this.prepareDesign(input,models)()
  }

  private prepareDesign(input:EditionInput,models:ModelService){
    const {id,style,design,render}=input
    const source=this.library.book(id)
    const fresh=design!==undefined
    if(fresh&&(typeof design!=='string'||design.length>500||style!==undefined))throw new Notice('请检查画面要求，最多 500 个字符。')
    const next=fresh?source.style:style!==undefined&&Number.isInteger(style)&&styles[style]
    if(!next||!fresh&&next===source.style)throw new Notice('请选择一种不同的画风。')
    if(this.styling.has(id))throw new Notice('这本书正在设计新版插画，请稍候。')
    // 只有明确选择「设计并绘制」才允许发图。先核对用户看到的版本、数量和计费设置。
    const saved=this.library.drawing(id)
    if(render!==undefined&&(!render||!saved||render.count!==source.pages.length||
      render.latest!==this.library.editions(id).at(-1)?.id||render.provider!==saved.provider||
      render.model!==saved.model||render.size!==saved.size||render.quality!==saved.quality))
      throw new Notice('版本、插画数量或绘图设置已有变化，请刷新后重试。')
    const drawing=render?this.selection({},source.pages.length,saved):saved
    const provider=render&&drawing?this.providers.image(drawing.provider,drawing.model):undefined
    const auto=provider&&sceneEnabled(provider,render?.useScenes)
    return async (request?:string)=>{
      this.styling.set(id,{provider:provider?.id,label:fresh?'新版设计':'换画风'})
      try{
        const onRetry=request?()=>this.retrying.add(request):undefined
        const {edits,setting,cast}=await models.restyle(input,{...source,size:drawing?.size},fresh?'':next,design,onRetry)
        const pages=source.pages.map((page:Page,i:number)=>({...page,prompt:edits[i].prompt}))
        // 新版独立配图，不传递原画风的参考图或旧版绘制记录。
        const result=this.library.create({...source,style:next,pages,setting,cast:cast??source.cast},
          drawing,!!provider,undefined,this.library.storyId(id),undefined,[],request)
        if(result.task&&provider&&drawing){
          this.queue.start(result.id,result.task,{...provider,...imageOptions(drawing)},drawing.concurrency,pages,drawing.automatic,this.scenes(result.id,pages,auto))
        }
        return {id:result.id,...(render&&{started:!!result.task})}
      }finally{
        this.styling.delete(id)
        if(request)this.retrying.delete(request)
      }
    }
  }

  edit({id,page,text,prompt,before}: {id:string;page:number;text:string;prompt:string;before:unknown}){
    this.queue.assertIdle(id)
    if(this.styling.has(id))throw new Notice('请等待新版设计完成再编辑本页。')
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

  private scenes(id:string,pages:Page[],enabled?:boolean,pending:Page[]=pages){
    if(!enabled)return
    const available=new Set(pending.map(p=>p.num))
    for(const page of pages)if(page.image)available.add(page.num)
    const sources=sceneSources(pages,n=>available.has(n))
    if(sources.size)return {sources,load:(num:number)=>this.library.sceneReference(id,num)}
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
    const auto=provider&&sceneEnabled(provider,input.useScenes)
    const { id, task } = this.library.create(book, drawing, !!provider,input.reference,undefined,input.manuscript,accepted)
    if (task && provider && drawing) this.queue.start(id, task, {...provider,...imageOptions(drawing),reference:input.reference}, drawing.concurrency, pending, drawing.automatic,this.scenes(id,book.pages,auto,pending))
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
    if(this.styling.has(id))throw new Notice('请等待新版设计完成再调整画面设定。')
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
    const records=tasks.reviews(id)
    const reviews = new Map<number, number>()
    for (const row of records) reviews.set(row.num, row.job)
    if (page ? reviews.get(page) !== reviewJob : reviewJob !== undefined) {
      throw new Notice('请刷新绘本，核对上次请求和用量后，单独确认本页。')
    }
    if(input.redrawAll===true&&(page!=null||reviews.size||input.count!==pages.length||after===undefined))
      throw new Notice('整本重画前请刷新并核对页数及待核对的请求。')
    const retry=input.retryReviews
    const allFailures=input.retryPages!==undefined
    if(allFailures){
      const {retryPages, retryReviews}=retryScope(pages,records)
      if(page!=null||input.redrawAll||after===undefined||!Array.isArray(input.retryPages)||
        input.retryPages.length!==retryPages.length||retryPages.some((num,i)=>input.retryPages?.[i]!==num)||
        (!!retryReviews&&retry===undefined))throw new Notice('重试范围已变化，请刷新后重新核对。')
    }
    if(retry!==undefined){
      // 老版本只确认缺图。只有明确提交完整页码的请求才可替换重画失败的旧图。
      const expected=pages.filter(p=>(allFailures||!p.image)&&reviews.has(p.num))
      if(page!=null||input.redrawAll||after===undefined||!Array.isArray(retry)||!expected.length||
        retry.length!==expected.length||expected.some(({num},i)=>retry[i]?.num!==num||retry[i]?.job!==reviews.get(num)))
        throw new Notice('待核对页或上次请求已变化，请刷新后重新确认。')
    }
    if(input.previousImage!==undefined&&(!page||page<2||!pages[page-1]?.image||!input.previousImage||
        after===undefined||input.useScenes||input.useReference||pages[page-2]?.image!==input.previousImage))
      throw new Notice('请刷新后选择紧邻本页的上一幅插画。')
    const selected=new Set(input.retryPages)
    const pending = input.redrawAll===true?pages:pages.filter(p => allFailures?selected.has(p.num):page ? p.num === page : !p.image && (retry!==undefined||!reviews.has(p.num)))
    if (!pending.length && !page && reviews.size) throw new Notice('剩余页面需核对上次请求，请刷新后重试。')
    if (!pending.length) throw new Notice('没有待画页面。')
    const provider = this.providers.image(drawing.provider, drawing.model)
    let scenes=this.scenes(id,pages,sceneEnabled(provider,input.useScenes),pending)
    if(page&&input.previousImage){
      // 手动接续只取本书上一幅已保存的图。失效时不降级为另一次付费文生图。
      const previous=this.library.sceneReference(id,page-1)
      if(!previous)throw new Notice('上一幅插画不可用或超过 4 MB，未发送重画请求。')
      scenes={sources:new Map([[page,page-1]]),load:()=>previous}
    }
    const reference=input.useReference===true?this.library.reference(id):undefined
    if(input.useReference&&!reference)throw new Notice('缺少角色参考图，请刷新绘本。')
    const concurrency=drawing.automatic?Math.min(drawLimits.max,pending.length):drawing.concurrency
    const task = tasks.begin(id, {...drawing,concurrency}, pending)
    this.queue.start(id, task, {...provider,...imageOptions(drawing),reference}, concurrency, pending, drawing.automatic,scenes,allFailures)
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
