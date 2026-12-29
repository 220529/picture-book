import {createHash,randomUUID} from 'node:crypto'
import {Notice} from '../errors.ts'
import {checkReference,decodeImage,imageOptions} from '../provider.mjs'
import {writeImage} from './files.mjs'
import {storyNeedsReview} from '../../shared/storyReview.ts'

// 只比对影响实际出图的输入。调整并发和书名不影响采用。
function signature(page,choice,reference){
  const {provider,model,origin,size,quality}=choice
  return createHash('sha256').update(JSON.stringify([page.num,page.text,page.prompt,provider,model,origin,
    size||'auto',quality||'auto',reference??null])).digest('hex')
}
const mismatch=()=>new Notice('已采用的试画与当前页面、模型、画质或参考图不符。请恢复原设置或取消采用后再继续。未发起绘制。')
export function listTrials(db,id){
  return db.prepare('SELECT num,ticket,adopted,model,provider,size,quality FROM manuscript_trials WHERE manuscript=? ORDER BY num').all(id)
}
export function trialImage(db,id,ticket){
  const row=db.prepare('SELECT format,image FROM manuscript_trials WHERE manuscript=? AND ticket=?').get(id,ticket)
  if(!row)throw new Notice('试画已更新，请重新打开书稿。')
  return {src:'data:image/'+row.format+';base64,'+Buffer.from(row.image).toString('base64')}
}
function ensureMatch(db,ticket,page,choice,reference){
  const row=db.prepare('SELECT signature,anchor FROM manuscript_trials WHERE ticket=?').get(ticket)
  const requested=signature(page,choice,reference)
  if(!row||row.signature!==requested&&row.anchor!==requested)throw mismatch()
}
export class PageTrials {
  constructor(library,manuscripts,providers,models){
    this.db=library.db
    this.library=library
    this.manuscripts=manuscripts
    this.providers=providers
    this.models=models
  }
  async paint(input,controller){
    const {id,num,choice}=input
    const {plan,reference,trials}=this.manuscripts.editable(input)
    if(plan&&storyNeedsReview(plan.book))throw new Notice('请先检查故事，再试画本页。')
    const page=plan?.book.pages.find(p=>p.num===num)
    if(!page||!choice||plan.size!==choice.size||trials.some(t=>t.num===num&&t.adopted))throw mismatch()
    const prompt=plan.edits?.find(e=>e.num===num)?.prompt??page.prompt
    const {provider,model}=choice
    const group=this.providers.image(provider,model)
    const {size,quality}=imageOptions(choice)
    if(quality&&quality!=='auto'&&(/K$/.test(quality)!==(group.protocol==='gemini')))throw new Notice('请重新选择画质。')
    const selected={provider,model:group.model,size,quality,origin:new URL(group.base).origin}
    const started=Date.now()
    const result=await this.models.trial({id:provider,model:group.model,size,quality,prompt,exact:true,reference},controller)
    const finished=Date.now()
    const {data,format}=decodeImage({data:[{url:result.src}]})
    this.manuscripts.editable(input)
    const ticket=randomUUID()
    this.db.prepare(`INSERT OR REPLACE INTO manuscript_trials
      (manuscript,num,ticket,signature,provider,model,size,quality,started,finished,format,image)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,num,ticket,signature({...page,prompt},selected,reference),
      provider,group.model,size??null,quality??null,started,finished,format,data)
    return {src:result.src,ticket,trials:listTrials(this.db,id)}
  }
  select(input){
    const {id,ticket,adopted,anchor}=input
    let withAnchor=null
    const {plan,reference,trials}=this.manuscripts.editable(input)
    if(adopted){
      const item=trials.find(t=>t.ticket===ticket)
      const page=item&&plan?.book.pages.find(p=>p.num===item.num)
      if(!page||!input.choice)throw mismatch()
      const {provider,model}=input.choice
      const group=this.providers.image(provider,model)
      const prompt=plan.edits?.find(e=>e.num===page.num)?.prompt??page.prompt
      const choice={...input.choice,model:group.model,origin:new URL(group.base).origin}
      ensureMatch(this.db,ticket,{...page,prompt},choice,reference)
      // 从无参考图的试画中选第一张作为其余页的参考。只额外允许这份明确选定的参考副本。
      if(anchor!==undefined){
        if(reference||trials.some(t=>t.adopted))throw mismatch()
        checkReference(anchor)
        const original=trialImage(this.db,id,ticket).src
        if(Buffer.byteLength(original.slice(original.indexOf(',')+1),'base64')<=4*1024*1024&&anchor!==original)throw mismatch()
        withAnchor=signature({...page,prompt},choice,anchor)
      }
    }
    this.library.transaction(()=>{
      if(typeof adopted!=='boolean'||!this.db.prepare('UPDATE manuscript_trials SET adopted=?,anchor=COALESCE(?,anchor) WHERE manuscript=? AND ticket=?')
        .run(Number(adopted),withAnchor,id,ticket).changes)throw new Notice('试画已更新，请重新打开书稿。')
      this.db.prepare('UPDATE manuscripts SET revision=revision+1,reference=COALESCE(?,reference) WHERE id=?').run(withAnchor?anchor:null,id)
    })
    return {revision:input.revision+1,trials:listTrials(this.db,id)}
  }
}
export function verifiedTrials(db,input,pages,drawing){
  const selected=input.adopted??[]
  const id=input.manuscript?.id
  const accepted=id?listTrials(db,id).filter(t=>t.adopted):[]
  if(!Array.isArray(selected)||selected.length!==accepted.length)throw mismatch()
  for(const item of accepted){
    const page=pages.find(p=>p.num===item.num)
    if(!page||!drawing||!selected.includes(item.ticket))throw mismatch()
    ensureMatch(db,item.ticket,page,drawing,input.reference)
  }
  return accepted
}

// 必须在成书事务内完成。这是历史试画记录，不会进入待绘队列。
export function useTrials(db,dir,book,drawing,accepted){
  for(const {ticket,num} of accepted){
    const row=db.prepare('SELECT format,image,started,finished FROM manuscript_trials WHERE ticket=?').get(ticket)
    const file=writeImage(dir,num,{format:row.format,data:Buffer.from(row.image)},ticket)
    const {lastInsertRowid}=db.prepare(`INSERT INTO draw_jobs
      (book,provider,model,concurrency,origin,size,quality,state,created,finished)
      VALUES(?,?,?,1,?,?,?,'completed',?,?)`).run(book,drawing.provider,drawing.model,drawing.origin,drawing.size??null,
        drawing.quality??null,row.started,row.finished)
    db.prepare("INSERT INTO draw_pages(job,num,state,started,finished,file_id) VALUES(?,?,'saved',?,?,?)")
      .run(lastInsertRowid,num,row.started,row.finished,ticket)
    db.prepare('UPDATE pages SET image=?,model=? WHERE book=? AND num=?').run(file,drawing.model,book,num)
  }
}
