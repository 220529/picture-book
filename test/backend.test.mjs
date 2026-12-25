import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { DrawQueue } from '../backend/drawing/queue.ts'
import { ModelService } from '../backend/models/service.ts'
import { createImageClient } from '../backend/provider.mjs'

const provider = { id: 'shared', limit: 1, base: 'https://studio.invalid/v1', model: 'demo', key: 'fixture' }
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const page = { num: 1, prompt: '一朵花' }

test('试画占用分组名额，释放后绘制排队页，书库在最后一页写入后关闭', async () => {
  const gate = Promise.withResolvers()
  const closed = Promise.withResolvers()
  const events = []
  const queue = new DrawQueue({
    dispatch(job, num) { events.push(['dispatch',job,num]); return 'file-id' },
    write(job, id, num, image, token) { events.push(['write', job, id, num, image, token]); return true },
    finish(job) { events.push(['finish',job]) },
    fail() { events.push('unexpected failure') },
  }, {
    trial: () => gate.promise,
    async generate(input) { events.push(input.prompt); return '画好了' },
  })
  const trial = queue.trial(provider.id, provider, new AbortController())
  queue.start('book', 1, provider, 1, [page])
  assert.equal(queue.progress('book').waiting, 1)
  assert.equal(queue.status().tests.length, 1)
  queue.whenIdle(() => { events.push('closed'); closed.resolve() })
  assert.deepEqual(events, [])
  gate.resolve('试画完成')
  assert.equal(await trial, '试画完成')
  await closed.promise
  assert.deepEqual(events, [['dispatch',1,1], page.prompt, ['write',1,'book',1,'画好了','file-id'], ['finish',1], 'closed'])
  assert.deepEqual(queue.status(), {jobs: [], tests: []})
})

test('同一文本组互斥，异常后释放，图片同名分组仍可单独修改', async () => {
  const gate = Promise.withResolvers()
  const providers = { text: () => provider, configure: input => input.id }
  const queue = { inUse: () => false }
  const models = new ModelService(providers, queue, {}, {check: () => gate.promise})
  const pending = models.testText({})
  const text = {id: provider.id, kind: 'text'}
  await assert.rejects(models.testText({}), /正在处理文本/)
  assert.throws(() => models.configure(text), /正在使用/)
  assert.deepEqual(models.configure({...text, kind: 'image'}), {id: provider.id})
  gate.reject(Error('离线模拟异常'))
  await assert.rejects(pending, /模拟异常/)
  assert.deepEqual(models.configure(text), {id: provider.id})
})

test('图片分批解析，正式页直接传二进制，试画返回 data URL，单次解析失败不影响后续请求', async () => {
  const body = Buffer.from(JSON.stringify({data: [{b64_json: png}]}))
  let calls = 0
  const images = createImageClient(async () => {
    const parts = ++calls === 1 ? [Buffer.from('{')] : [body.subarray(0, 7), body.subarray(7)]
    return Object.assign(Readable.from(parts), {statusCode: 200})
  })
  const args = [{...provider, prompt: page.prompt}, new AbortController(), () => {}]
  const invalid = assert.rejects(images.generate(...args), /完整的 JSON/)
  let saved = false
  const generated = images.generate(...args).then(result => { saved = true; return result })
  const preview = images.trial(...args)
  await invalid
  assert.equal(saved, false)
  await nextTurn()
  const image = await generated
  assert.equal(image.format, 'png')
  assert.equal(image.data.toString('base64'), png)
  assert.equal((await preview).src, 'data:image/png;base64,' + png)
  assert.equal(calls, 3)
})
