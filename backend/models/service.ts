import { Notice } from '../errors.ts'
import { testPrompt, readerGuide } from '../story.mjs'
import { chatPrompt, parseReply, type Message } from '../chat/replies.ts'
import type { ChatHistory } from '../chat/history.mjs'
import { suggestPlan } from '../planning.mjs'
import type { DrawQueue } from '../drawing/queue.ts'
import type { createImageClient } from '../provider.mjs'
import type { createTextClient } from '../text.mjs'
import type { Kind, ProviderInput, ProviderRegistry, TextProvider } from './registry.ts'

type TextInput = {
  textProvider?: string; messages?: unknown; message?: string; title?: string; story?: string; style?: number
  audience?: number; prefix?: string; conversation?: {day:string;id:string;revision:number}
}
type TrialInput = ProviderInput & { prompt?: string; style?: number; reference?: string; audience?: number; prefix?: string }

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

  imageModels(input: ProviderInput, controller: AbortController) {
    return this.images.models(this.providers.preview(input), controller)
  }

  trial(input: TrialInput, controller: AbortController) {
    const config = this.providers.preview(input)
    const { prompt, style, reference, audience, prefix } = input
    return this.queue.trial(input.id || '', {
      ...config, prompt: testPrompt({ prompt, style, reference, audience, prefix }), reference,
    }, controller)
  }

  async textModels(input: ProviderInput) {
    const config = this.providers.resolve({ ...input, kind: 'text', model: 'list-models' })
    const models = await this.text.list(config)
    return { models: models.filter(id => !/image|embedding|audio|tts|whisper|moderation/i.test(id)).slice(0, 300) }
  }

  private async withText<T>(input: TextInput, run: (group: TextProvider) => Promise<T>) {
    const group = this.providers.text(input.textProvider)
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

  plan(input: TextInput) {
    return this.withText(input, group =>
      suggestPlan(input, (prompt: string) => this.text.complete(group, prompt, 8192)))
  }

  write(input: TextInput) {
    return this.withText(input, async group => {
      const title = input.title?.trim()
      if (!title || title.length>60) throw new Notice('请填写书名。')
      const prompt = ['请以给定书名为灵感，创作约 350 字的全新中文绘本故事。',readerGuide(input.audience),
        '只输出正文，不要书名、页码和解释。不要复刻已有作品。',JSON.stringify({title})].join('\n')
      return {text:await this.text.complete(group,prompt,3200)}
    })
  }

  chat(input: TextInput) {
    return this.withText(input, async group => {
      let message=input.message
      let prior:Message[]=[]
      // 兼容旧客户端的消息数组。新页面只提交本轮问题，历史由后端按会话读取。
      if (message===undefined&&Array.isArray(input.messages)&&!input.conversation) {
        const rows=input.messages
        if (rows.length%2!==1||rows.some((m,i)=>m?.role!==(i%2?'assistant':'user')||
          typeof m.content!=='string'||!m.content.trim()||m.content.length>6000))throw new Notice('请检查对话内容。')
        message=rows.at(-1)?.content
        prior=rows.slice(0,-1).map(({role,content})=>({role,content}))
      }
      if (typeof message!=='string'||!message.trim()||message.length>6000)throw new Notice('请填写 1 到 6000 个字符。')
      const question=message.trim()
      const chat=this.chats.prepare(input.conversation,group.id,group.model)
      const prompt=chatPrompt(input.conversation?chat.messages:prior,question)
      const answer=parseReply(await this.text.complete(group,prompt,4800))
      try {
        return {text:answer.content,title:answer.title,history:chat.append(question,answer)}
      } catch {
        return {text:answer.content,title:answer.title,unsaved:true}
      }
    })
  }
}
