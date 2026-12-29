// 仅供隔离集成测试。让输出停在第一个片段，父进程核对落盘后强制结束此 Worker。
import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { PNG } from 'pngjs'
import { Database,environment } from '../dist/adapters/db.js'
import { LocalFiles } from '../dist/adapters/storage.js'
import { mockImage,tick } from '../dist/worker/runner.js'

assert.equal(environment().stage,'test')
class PartialUpload extends LocalFiles {
  async putStream(key,source,limit,signal) {
    assert.equal(key,process.argv[2])
    const partial=new PassThrough()
    for await(const chunk of source) {
      partial.write(chunk.subarray(0,32))
      break
    }
    return super.putStream(key,partial,limit,signal)
  }
}
const db=new Database()
try {
  // 重启后的默认绘图器无法重建这份标记，逐字节比对可辨别重新绘图。
  await tick(db,new PartialUpload(),ticket=>{
    const image=PNG.sync.read(mockImage(ticket))
    image.data.set([1,2,3,255],0)
    return PNG.sync.write(image)
  })
  assert.fail('预期停在上传中')
} finally { await db.close() }
