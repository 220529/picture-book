import { friendly, ImageRejected, Notice } from '../errors.ts'
import type { Connection, ImageProvider } from '../models/registry.ts'
import type { createImageClient } from '../provider.mjs'
import type { DrawingStore } from './store.mjs'

export const drawLimits = { default: 'auto', max: 20, total: 40 } as const
const batchDelayMs = 3000

export type Page = { num: number; prompt: string; image?: string | null }
type Download = { first: number; bytes: number }
type ActivePage = { num: number; started: number; bytes: number; first?: number }
type Trial = { providerId: string; model: string; started: number; bytes?: number; first?: number }
type Job = {
  id: string
  task: number
  provider: ImageProvider
  concurrency: number
  total: number
  done: number
  batch?: { end: number; timer?: ReturnType<typeof setTimeout> }
  pages: Page[]
  active: ActivePage[]
  scenes?: SceneReferences
  paused: boolean
  controller: AbortController
}
type SceneReferences={sources:Map<number,number>;load:(num:number)=>string|undefined}
type Preview = Connection & { prompt: string; limit?: number; reference?: string }
type ImageClient = Pick<ReturnType<typeof createImageClient>, 'generate' | 'trial'>

type PageStore = Pick<DrawingStore, 'dispatch' | 'pause' | 'write' | 'fail' | 'finish'>

// 页码升序入队，首图一定在同一机位的后续页前。等待时允许本批其他机位先画。
function readyIndex(job:Job){
  if(!job.scenes)return 0
  const n=job.batch?job.batch.end-job.done-job.active.length:job.pages.length
  for(let i=0;i<n;i++){
    const first=job.scenes.sources.get(job.pages[i]!.num)
    if(!first||!job.active.some(page=>page.num===first))return i
  }
  return -1
}

// 同时满足单书、分组和全局约束。相同占用时按 Map 顺序轮转。
function selectJob(jobs: Iterable<Job>, groups: Map<string, number>) {
  let next: {job:Job;index:number} | undefined
  for (const job of jobs) {
    if (job.paused || !job.pages.length || job.active.length >= job.concurrency) continue
    // 同批内按可用名额补位。必须等本批全部落盘并经过间隔后，才放行下一批。
    if (job.batch && job.done + job.active.length >= job.batch.end) continue
    if ((groups.get(job.provider.id) ?? 0) >= job.provider.limit) continue
    if(next&&job.active.length>=next.job.active.length)continue
    const index=readyIndex(job)
    if(index>=0)next={job,index}
  }
  return next
}

export class DrawQueue {
  private readonly jobs = new Map<string, Job>()
  private readonly trials = new Map<string, Trial>()
  private readonly pages: PageStore
  private readonly images: ImageClient
  private onIdle?: () => void

  constructor(pages: PageStore, images: ImageClient) {
    this.pages = pages
    this.images = images
  }

  progress(id: string) {
    const job = this.jobs.get(id)
    if (!job) return
    const { provider, active, paused, pages, concurrency, batch } = job
    return {
      id, task: job.task, total: job.total, done: job.done, providerId: provider.id, model: provider.model,
      active, paused, waiting: pages.length, concurrency,
      batch: batch && {
        current: Math.ceil(batch.end / drawLimits.max), total: Math.ceil(job.total / drawLimits.max), resting: !!batch.timer,
      },
    }
  }

  status() {
    return { jobs: Array.from(this.jobs.keys(), id => this.progress(id)), tests: [...this.trials.values()] }
  }

  inUse(id: string) {
    return this.trials.has(id) || [...this.jobs.values()].some(job => job.provider.id === id)
  }

  assertIdle(id: string) {
    if (this.jobs.has(id)) throw new Notice('这本绘本已有任务进行中，请稍后再试。')
  }

  // HTTP 停止接收请求后，仍需等已提交的页面写完再关闭书库。
  whenIdle(close: () => void) {
    if (this.jobs.size) this.onIdle = close
    else close()
  }

  start(id: string, task: number, provider: ImageProvider, concurrency: number, pages: Page[], automatic = true, scenes?:SceneReferences) {
    this.assertIdle(id)
    if (!pages.length) throw new Notice('没有待画页面。')
    this.jobs.set(id, {
      id, task, provider, concurrency, total: pages.length, done: 0, pages: [...pages], scenes, active: [], paused: false, controller: new AbortController(),
      batch: automatic && pages.length > drawLimits.max ? { end: drawLimits.max } : undefined,
    })
    this.pump()
  }

  stop(id: string) {
    const job = this.jobs.get(id)
    if (!job) return
    job.paused = true
    try {
      this.pages.pause(job.task, 'stopped')
    } finally {
      job.controller.abort()
      if (!job.active.length) this.finish(job)
    }
  }

  private finish(job: Job) {
    clearTimeout(job.batch?.timer)
    this.jobs.delete(job.id)
    try {
      this.pages.finish(job.task)
    } catch {
      console.error('绘制记录未能关闭，请检查书库并重启服务。')
    }
    if (!this.jobs.size && this.onIdle) {
      const close = this.onIdle
      this.onIdle = undefined
      close()
    }
  }

  private capacity() {
    const groups = new Map<string, number>()
    let total = 0
    const add = (id: string, n: number) => {
      total += n
      groups.set(id, (groups.get(id) ?? 0) + n)
    }
    for (const id of this.trials.keys()) add(id, 1)
    for (const job of this.jobs.values()) add(job.provider.id, job.active.length)
    return { total, groups }
  }

  private pump() {
    const { total, groups } = this.capacity()
    for (let count = total; count < drawLimits.total;) {
      const selected = selectJob(this.jobs.values(), groups)
      if (!selected) break
      const {job,index}=selected
      const page=job.pages.splice(index,1)[0]!
      let token: string
      try {
        token = this.pages.dispatch(job.task, page.num)
      } catch {
        // 未能提交发送记录，绝不联网，也不占用别的绘本的名额。
        job.paused = true
        job.pages.splice(index,0,page)
        if (!job.active.length) this.finish(job)
        console.error('绘制记录写入失败，已暂停本书。请检查本地存储。')
        continue
      }
      count++
      this.jobs.delete(job.id)
      this.jobs.set(job.id, job)
      const id = job.provider.id
      groups.set(id, (groups.get(id) ?? 0) + 1)
      this.draw(job, page, token).catch(() => console.error('绘本写入失败，请检查本机数据目录。'))
    }
  }

  private async draw(job: Job, page: Page, token: string) {
    const { active, provider, controller, id, task } = job
    const progress: ActivePage = { num: page.num, started: Date.now(), bytes: 0 }
    active.push(progress)
    try {
      const source=job.scenes?.sources.get(page.num)
      const reference=source&&job.scenes?.load(source)
      const input=reference?{...provider,reference,prompt:page.prompt+'\n附图是同一场景的较早画面。沿用机位、地平线、固定地标和主体造型。按本页状态更新道具、角色和动作，去掉本页未出现的对象。'}:{...provider,prompt:page.prompt}
      const image = await this.images.generate(input, controller,
        ({ first, bytes }: Download) => Object.assign(progress, { first, bytes }))
      if (!this.pages.write(task, id, page.num, image, token)) job.paused = true
      else job.done++
    } catch (error) {
      job.paused = true
      this.pages.fail(task, page.num, friendly(error), error instanceof ImageRejected)
    } finally {
      active.splice(active.indexOf(progress), 1)
      if (!active.length) {
        const { batch } = job
        if (job.paused || !job.pages.length) this.finish(job)
        else if (batch && job.done === batch.end) {
          batch.timer = setTimeout(() => {
            if (job.paused || this.jobs.get(id) !== job) return
            batch.timer = undefined
            batch.end = Math.min(job.total, batch.end + drawLimits.max)
            this.pump()
          }, batchDelayMs)
        }
      }
      this.pump()
    }
  }

  async trial(id: string, config: Preview, controller: AbortController) {
    if (this.trials.has(id)) throw new Notice('这组服务正在测试中，请勿重复提交。')
    const { groups, total } = this.capacity()
    if (total >= drawLimits.total || (groups.get(id) ?? 0) >= (config.limit ?? drawLimits.max)) {
      throw new Notice('当前并发已满，稍后再试。')
    }
    const progress: Trial = { providerId: id, started: Date.now(), model: config.model }
    this.trials.set(id, progress)
    try {
      return await this.images.trial(config, controller,
        ({ first, bytes }: Download) => Object.assign(progress, { bytes, first }))
    } finally {
      this.trials.delete(id)
      this.pump()
    }
  }
}
