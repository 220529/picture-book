import { randomUUID } from 'node:crypto'
import { Notice } from '../errors.ts'
import { writeImage, recoveredImage } from '../books/files.mjs'

const stale = () => new Notice('任务状态已变化，请刷新绘本后再操作。')

// SQLite 记住每次确认的范围。库外只写插图和阅读文件，服务凭据不进入任务。
export class DrawingStore {
  constructor(library) {
    this.library = library
    this.db = library.db
  }

  // 计入该版本历次实际发出的请求。并发时间只算一次，排队、批间休息和暂停空档不计。
  summary(book) {
    const rows=this.db.prepare(`SELECT p.started,p.finished,p.state,j.state='interrupted' AS interrupted
      FROM draw_jobs j JOIN draw_pages p ON p.job=j.id
      WHERE j.book=? AND p.state!='queued' ORDER BY p.started`).all(book)
    const now=Date.now()
    let duration=0,end=0,saved=0,last=null,active=false,missing=false
    for(const row of rows){
      const sending=row.state==='sending'
      const until=sending?now:row.finished
      if(sending)active=true
      if(row.state==='saved'){
        saved++
        if(row.finished!=null)last=Math.max(last??0,row.finished)
      }
      // 服务中断后恢复的未确认请求没有可信的结束时间，不能把停机期间算进去。
      if(row.started==null||until==null||until<row.started||row.state==='unknown'&&row.interrupted){missing=true;continue}
      duration+=Math.max(0,until-Math.max(row.started,end))
      end=Math.max(end,until)
    }
    return {started:rows.find(row=>row.started!=null)?.started??null,last,saved,active,duration:missing||!rows.length?null:duration}
  }

  latest(book) {
    const task = this.db.prepare(`SELECT id,state,provider,model,concurrency,created,finished
      FROM draw_jobs WHERE book=? ORDER BY id DESC LIMIT 1`).get(book)
    if (!task) return
    const pages = this.db.prepare(`SELECT num,state,started,finished FROM draw_pages WHERE job=? ORDER BY num`).all(task.id)
    return {...task, pages}
  }

  // 同一本书可能在中断后单独画过别页，不能只查最后一次任务。
  reviews(book) {
    return this.db.prepare(`SELECT a.num,a.job,a.started,j.provider,j.model,a.error
      FROM draw_pages a JOIN draw_jobs j ON j.id=a.job
      WHERE j.book=? AND a.state='unknown' AND a.reviewed IS NULL ORDER BY a.num`).all(book)
  }

  // 新建绘本和启动首次绘制共用一个事务。续画则与本次选项一起提交。
  insert(book, drawing, pages) {
    const {lastInsertRowid: job} = this.db.prepare(`INSERT INTO draw_jobs
      (book,provider,model,concurrency,origin,size,quality,state,created) VALUES(?,?,?,?,?,?,?,'running',?)`)
      .run(book, drawing.provider, drawing.model, drawing.concurrency, drawing.origin??null, drawing.size??null, drawing.quality??null, Date.now())
    const insert = this.db.prepare("INSERT INTO draw_pages(job,num,state) VALUES(?,?,'queued')")
    for (const page of pages) insert.run(job, page.num)
    return job
  }

  begin(book, drawing, pages) {
    this.library.directory(book)
    return this.library.transaction(() => {
      if (this.library.exportPending(book)) throw new Notice('请先修复本书的离线文件，再继续绘制。')
      if (this.db.prepare('SELECT 1 FROM draw_jobs WHERE book=? AND finished IS NULL').get(book)) {
        throw new Notice('上次任务未能写入书库，请检查本地存储并重启服务。')
      }
      this.library.saveDrawing(book, drawing)
      return this.insert(book, drawing, pages)
    })
  }

  // 先提交发送标记，再交给网络层。即使进程恰好在二者之间退出也不会自动补发。
  dispatch(job, num) {
    const token = randomUUID()
    this.library.transaction(() => {
      const now = Date.now()
      const result = this.db.prepare(`UPDATE draw_pages SET state='sending',started=?,file_id=?
        WHERE job=? AND num=? AND state='queued'
        AND EXISTS (SELECT 1 FROM draw_jobs WHERE id=? AND state='running')`).run(now, token, job, num, job)
      if (result.changes !== 1) throw stale()
      // 只有真正开始手动重画才解除上次的提醒，排队时取消仍需核对。
      this.db.prepare(`UPDATE draw_pages SET reviewed=? WHERE num=? AND state='unknown' AND reviewed IS NULL
        AND job IN (SELECT id FROM draw_jobs WHERE book=(SELECT book FROM draw_jobs WHERE id=?))`).run(now, num, job)
    })
    return token
  }

  pause(job, state) {
    this.db.prepare("UPDATE draw_jobs SET state=? WHERE id=? AND state='running'").run(state, job)
  }

  finish(job,failed=false) {
    // 仍有 sending 说明本地提交失败，保持未关闭，交给下次启动核对文件。
    this.db.prepare(`UPDATE draw_jobs SET finished=?,state=CASE
      WHEN state!='running' THEN state
      WHEN ? THEN 'failed'
      WHEN EXISTS (SELECT 1 FROM draw_pages WHERE job=? AND state!='saved') THEN 'interrupted'
      ELSE 'completed' END
      WHERE id=? AND finished IS NULL AND NOT EXISTS
        (SELECT 1 FROM draw_pages WHERE job=? AND state='sending')`).run(Date.now(), Number(failed), job, job, job)
  }

  // 图片指针、页面结果和离线导出标记必须同时提交。重画失败保留原图和原模型。
  record(job, num, state, file, error) {
    return this.library.transaction(() => {
      const {book, model} = this.db.prepare('SELECT book,model FROM draw_jobs WHERE id=?').get(job)
      const result = this.db.prepare(`UPDATE draw_pages SET state=?,finished=?,error=?
        WHERE job=? AND num=? AND state='sending'`).run(state, Date.now(), error, job, num)
      if (result.changes !== 1) throw stale()
      if (file) {
        this.db.prepare('UPDATE pages SET image=?,model=?,error=NULL WHERE book=? AND num=?').run(file, model, book, num)
      } else {
        this.db.prepare('UPDATE pages SET error=? WHERE book=? AND num=?').run(error, book, num)
      }
      this.library.markExport(book)
      return book
    })
  }

  write(job, book, num, image, token) {
    const file = writeImage(this.library.directory(book), num, image, token)
    try {
      this.record(job, num, 'saved', file, null)
    } catch {
      // 文件已落盘，不能再把 sending 改成失败，否则重启时无法接回这张图。
      console.error('图片已写入，但书库更新失败。请检查本地存储并重启服务。')
      return false
    }
    return this.library.export(book)
  }

  fail(job, num, reason, rejected, proceed=false) {
    if(!proceed)this.pause(job, 'failed')
    const book = this.record(job, num, rejected ? 'failed' : 'unknown', null, reason)
    return this.library.export(book)
  }

  keep(book, num, job) {
    this.library.transaction(() => {
      const result = this.db.prepare(`UPDATE draw_pages SET reviewed=?
        WHERE job=? AND num=? AND state='unknown' AND reviewed IS NULL
        AND EXISTS (SELECT 1 FROM draw_jobs WHERE id=? AND book=?)
        AND EXISTS (SELECT 1 FROM pages WHERE book=? AND num=? AND image IS NOT NULL)`)
        .run(Date.now(), job, num, job, book, book, num)
      if (result.changes !== 1) throw stale()
      this.db.prepare('UPDATE pages SET error=NULL WHERE book=? AND num=?').run(book, num)
      this.library.markExport(book)
    })
    this.library.export(book)
  }

  // 恢复不依赖分组是否仍存在，也不持有中转客户端。可安全重复启动。
  recover() {
    for (const {id, book} of this.db.prepare('SELECT id,book FROM draw_jobs WHERE finished IS NULL').all()) {
      const sending = this.db.prepare("SELECT num,file_id FROM draw_pages WHERE job=? AND state='sending'").all(id)
      for (const {num, file_id} of sending) {
        let file
        try { file = recoveredImage(this.library.directory(book), num, file_id) }
        catch { /* 无法核实本地文件，保留原图并提示核对。 */ }
        if (file) this.record(id, num, 'saved', file, null)
        else this.record(id, num, 'unknown', null, '服务中断，无法确认图片请求的结果。')
      }
      this.finish(id)
    }
  }
}
