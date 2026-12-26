// 仅供 recovery.test.mjs 在新建的临时书库中运行，不启动 HTTP 或访问真实服务。
import { basename, join } from 'node:path'
import { writeSync } from 'node:fs'
import { Library } from '../backend/library.mjs'
import { BookService } from '../backend/books/service.ts'
import { ProviderRegistry } from '../backend/models/registry.ts'
import { DrawQueue } from '../backend/drawing/queue.ts'
import { config, pixel, reviewed } from './fixture.mjs'

const [root, phase] = process.argv.slice(2)
if (!root || !basename(root).startsWith('picture-book-test-')) throw Error('需要临时书库')
const library = new Library(root)
const providers = new ProviderRegistry(join(root,'auth.json'))
const provider = providers.configure({...config,limit:1})
let calls = 0
function crash() {
  writeSync(1, String(calls))
  process.kill(process.pid, 'SIGKILL')
}
const queue = new DrawQueue(library.tasks, {
  trial: () => new Promise(()=>{}),
  async generate() {
    calls++
    if (phase === 'sending' && calls === 2) crash()
    return {format:'png', data:Buffer.from(pixel,'base64')}
  },
})
const books = new BookService(library, providers, queue)
if (phase === 'queued') void queue.trial(provider, providers.image(provider), new AbortController())
if (phase === 'renamed') library.tasks.record = crash
if (phase === 'committed') {
  const original = library.export.bind(library)
  library.export = id => calls ? crash() : original(id)
}
const story = phase === 'sending' ? '小花开了。\n\n蝴蝶飞来。\n\n它们跳起了舞。' : '小花开了。'
books.create({title:'临时花园',...reviewed(story),provider,draw:true,count:phase==='sending'?3:1,concurrency:1})
if (phase === 'queued') crash()
