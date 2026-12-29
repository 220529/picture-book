import { planBudget, retryLimits } from '../../shared/planLimits.ts'
import { textOptions } from '../auth.mjs'
import { serviceModel } from './connection.mjs'
import { imageOptions } from '../provider.mjs'
import { friendly, Notice, TextLengthLimit } from '../errors.ts'
import { readingBudget, wordCount } from '../../shared/readingDensity.ts'
import { audiences, defaultAudience, testPrompt } from '../story.mjs'
import { chatPrompt, parseReply, replyFormat, titleStory } from '../chat/replies.ts'
import { lookupGuide, storyBrief } from '../chat/writing.ts'
import type { ChatHistory } from '../chat/history.mjs'
import { rewriteBook, rewritePage, rewriteScenes, suggestPlan } from '../planning.mjs'
import type { DrawQueue } from '../drawing/queue.ts'
import type { createImageClient } from '../provider.mjs'
import type { createTextClient } from '../text.mjs'
import type { Kind, ProviderInput, ProviderRegistry, TextProvider } from './registry.ts'
import type { InspectionInput } from '../../shared/inspection.ts'
import type { Library } from '../library.mjs'
import { currentPages, inspectionContent, readInspection } from '../books/inspection.ts'

const bookPromptTimeout=5*60*1000
type TextInput = {
  textModel?: string; effort?: string; textProvider?: string; message?: string; title?: string; story?: string; style?: number
  audience?: number; sourceIndex?: number; prefix?: string; search?:boolean; conversation?: {day:string;id:string;revision:number}
}
type TrialInput = ProviderInput & { exact?:boolean; size?:string; quality?:string; prompt?: string; style?: number; reference?: string; audience?: number; prefix?: string; cast?: string; layout?: string; freedom?: string }

export class ModelService {
  private readonly writing = new Set<string>()
  private readonly providers: ProviderRegistry
  private readonly queue: DrawQueue
  private readonly images: ReturnType<typeof createImageClient>
  private readonly text: ReturnType<typeof createTextClient>
  private readonly chats: ChatHistory

  constructor(providers: ProviderRegistry, queue: DrawQueue,
              images: ReturnType<typeof createImageClient>, text: ReturnType<typeof createTextClient>, chats: ChatHistory) {
    this.providers = providers
    this.queue = queue
    this.images = images
    this.text = text
    this.chats = chats
  }

  private assertEditable({ id, kind }: ProviderInput) {
    if (id && (kind === 'text' ? this.writing.has(id) : this.queue.inUse(id))) {
      throw new Notice('正在使用这组服务，请在绘制或测试结束后再修改或删除。')
    }
  }

  configure(input: ProviderInput) {
    this.assertEditable(input)
    return { id: this.providers.configure(input) }
  }

  remove(input: { id: string; kind?: Kind }) {
    this.assertEditable(input)
    this.providers.remove(input.id, input.kind)
  }

  async catalog(input: ProviderInput, controller: AbortController) {
    if(!input.id)throw new Notice('请选择服务分组。')
    if(input.kind==='text')return this.text.catalog(this.providers.text(input.id))
    return this.images.models(this.providers.image(input.id),controller)
  }

  imageModels(input: ProviderInput, controller: AbortController) {
    return this.images.models(this.providers.preview(input), controller)
  }

  trial(input: TrialInput, controller: AbortController) {
    const config = this.providers.preview(input)
    const { prompt, reference } = input
    if(input.exact&&(!prompt?.trim()||prompt.length>6000))throw new Notice('请检查本页提示词。')
    return this.queue.trial(input.id || '', {
      ...config, ...imageOptions(input), prompt: input.exact ? prompt! : testPrompt(input), reference,
    }, controller)
  }

  async textModels(input: ProviderInput) {
    const config = this.providers.resolve({ ...input, kind: 'text', model: 'list-models' })
    return this.text.catalog(config)
  }

  private selectedText(input: TextInput) {
    const saved = this.providers.text(input.textProvider)
    const group = {...saved}
    if(input.textModel!==undefined)group.model=serviceModel(input.textModel)
    if(group.model!==saved.model){ delete group.reasoningEffort; delete group.serviceTier }
    if(input.effort!==undefined)group.reasoningEffort=textOptions({reasoningEffort:input.effort}).reasoningEffort
    return group
  }

  // 同一份分镜只在明确截断时重发一次。丢弃截断的 JSON，沿用原服务和同一队列名额。
  private bookCompletion(group:TextProvider,override?:number,onRetry?:(limit:number)=>void){
    const {initial,retry}=planBudget(group.reasoningEffort,override??group.planTokens)
    return async (prompt:string)=>{
      try{
        return await this.text.complete(group,prompt,initial,bookPromptTimeout)
      }catch(error){
        if(!(error instanceof TextLengthLimit)||!retry)throw error
        onRetry?.(retry)
        try{
          return await this.text.complete(group,prompt,retry,bookPromptTimeout)
        }catch(second){
          throw new Notice('首次请求达到长度限制，已用 '+retry+' Token 上限重试一次。'+friendly(second))
        }
      }
    }
  }

  // 长分镜由书稿队列调度。配置仅驻留内存，对话等交互请求仍有独立的名额。
  prepareManuscript(input: TextInput, rewrite: boolean, retryLimit?: number) {
    const group=this.selectedText(input)
    if(retryLimit!==undefined&&!retryLimits.includes(retryLimit))throw new Notice('请选择可用的文本输出上限。')
    return {provider:group.id,model:group.model,effort:group.reasoningEffort??'',
      run:(onRetry?:(limit:number)=>void)=>{
        const complete=this.bookCompletion(group,retryLimit,onRetry)
        return rewrite?rewriteBook(input,complete):suggestPlan(input,complete)
      }}
  }

  private async withText<T>(input: TextInput, run: (group: TextProvider) => Promise<T>) {
    const group=this.selectedText(input)
    if (this.writing.has(group.id)) throw new Notice('这个分组正在处理文本，请稍后再试。')
    this.writing.add(group.id)
    try {
      return await run(group)
    } finally {
      this.writing.delete(group.id)
    }
  }

  testText(input: TextInput) {
    return this.withText(input, group => this.text.check(group))
  }

  inspect(input: InspectionInput, library: Library) {
    return this.withText({textProvider:input.textProvider}, async group => {
      currentPages(input,library)
      const raw=await this.text.complete(group,inspectionContent(input,group),3200,120000)
      currentPages(input,library)
      return readInspection(raw,input.num,group.key)
    })
  }

  plan(input: TextInput) {
    return this.withText(input, group =>
      suggestPlan(input, this.bookCompletion(group)))
  }

  rewrite(input: TextInput & {all?:boolean}) {
    if(input.all===true)return this.withText(input, group =>
      rewriteBook(input,this.bookCompletion(group)))
    return this.withText(input, group =>
      rewritePage(input, (prompt: string) => this.text.complete(group,prompt,2400)))
  }

  restyle(input: TextInput, book: {pages:unknown[];cast:string}, style:string,design?:string,onRetry?:(limit:number)=>void) {
    return this.withText(input, group =>
      rewriteScenes(book,this.bookCompletion(group,undefined,onRetry),style,design))
  }

  condense(input: TextInput & {images:number}) {
    return this.withText(input, async group => {
      const {images,story,title,audience=defaultAudience}=input
      if(typeof story!=='string'||!story.trim()||story.length>6000||typeof title!=='string'||title.length>60||
        !Number.isInteger(images)||images<1||images>999||!Number.isInteger(audience)||!audiences[audience])
        throw new Notice('请检查正文、共读年龄和插画数量。')
      const {high,typical}=readingBudget(audience)
      const words=wordCount(story)
      const goal=Math.min(Math.floor(words*.87),images*typical)
      const instruction='请在保留原故事的基础上，适度精简为适合 '+audiences[audience]+' 共读、能用 '+images+' 幅插画讲清的版本。'+
        '正文可参考 '+goal+' 字左右，宁可保留关键情节，也不要机械凑字数。每幅通常不超过 '+high+' 字，按动作转折和情绪安排长短，给高潮和反应留出翻页空间。'+
        '精简重复修饰和旁枝，保留主角、起因、关键行动、典型对白、前因后果与原结局。按情节自然分段，正文不加页码和说明。'
      const prompt=chatPrompt([],instruction,audience,{title,content:story,role:'assistant'})
      const answer=parseReply(await this.text.complete(group,prompt,4800))
      if(!answer.title||answer.content.length>6000||wordCount(answer.content)>=words)
        throw new Notice('这次没有得到更短的完整正文，原稿已保留。')
      return {story:answer.content}
    })
  }

  write(input: TextInput) {
    return this.withText(input, async group => {
      const title = input.title?.trim()
      if (!title || title.length>60) throw new Notice('请填写书名。')
      const search=group.protocol==='responses'
      const prompt=['请按书名找一篇已有的中文或译成中文的故事，供亲子共读。',lookupGuide(search),
        storyBrief(title,input.audience),replyFormat,JSON.stringify({title})].join('\n')
      const result=search?await this.text.search(group,prompt,3200):
        {text:await this.text.complete(group,prompt,3200),searched:false,sources:[]}
      return {...result,text:titleStory(result.text)}
    })
  }

  chat(input: TextInput) {
    return this.withText(input, async group => {
      const { message } = input
      if (typeof message!=='string'||!message.trim()||message.length>6000)throw new Notice('请填写 1 到 6000 个字符。')
      const question=message.trim()
      const chat=this.chats.prepare(input.conversation,group.id,group.model)
      const {sourceIndex}=input
      const source=sourceIndex===undefined?undefined:chat.messages[sourceIndex]
      if(sourceIndex!==undefined&&(!Number.isSafeInteger(sourceIndex)||source?.role!=='assistant'||!source.title))
        throw new Notice('请重新选择对话里的故事成稿。')
      const requestedSearch=input.search===true&&!source
      const search=requestedSearch&&group.protocol==='responses'
      const prompt=chatPrompt(chat.messages,question,input.audience,source,search)
      const response:{text:string;sources?:Array<{url:string;title:string}>;searched?:boolean}=
        search?await this.text.search(group,prompt,4800):
          {text:await this.text.complete(group,prompt,4800),...(requestedSearch&&{searched:false,sources:[]})}
      const answer=parseReply(response.text)
      if(source&&answer.title){
        answer.sourceIndex=sourceIndex
        answer.storyMode='revise'
      }
      if(response.sources?.length)answer.sources=response.sources
      if(response.searched!==undefined)answer.searched=response.searched
      else if(answer.title&&!source)answer.searched=false
      const result={text:answer.content,title:answer.title,storyMode:answer.storyMode,searched:answer.searched,sources:answer.sources}
      try {
        return {...result,history:chat.append(source?`改写《${source.title}》\n${question}`:question,answer)}
      } catch {
        return {...result,unsaved:true}
      }
    })
  }
}
