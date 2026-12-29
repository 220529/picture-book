import {sameComposition,validFormat} from '../../shared/bookFormat.ts'
import {checkedSetting} from '../setting.mjs'
import {listTrials} from './trials.mjs'
import { friendly, Notice } from '../errors.ts'
import { checkedPrompt, manuscript, prepareBook } from '../planning.mjs'
import { checkReference, imageOptions } from '../provider.mjs'
import {storyIssueCount,storyNeedsReview} from '../../shared/storyReview.ts'

const stale=()=>new Notice('书稿已更新或已处理，请从创作任务重新打开。')
const limit=2
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const summary='id,revision,title,state,created,started,pages'
const active="state IN ('queued','running','ready','failed')"

// 本机快照只保存创作字段。模型凭据不落入书稿、进度摘要、阅读文件。
function snapshot({text,choice={},target,reference}){
  const {title='',story,style=0,audience,layout,freedom,prefix,cast,targetPages,pageEnds,adapt}=text
  const {provider='',model='',concurrency=1,automatic=true}=choice
  if([title,story,prefix??'',cast??'',provider,model].some(s=>typeof s!=='string')||
    title.length>60||cast?.length>1200||!Number.isInteger(concurrency)||concurrency<0||concurrency>20)
    throw new Notice('请检查书名、角色设定和绘制设置。')
  if(reference!==undefined)checkReference(reference)
  const input={title,story,style,audience,layout,freedom,prefix,cast,targetPages,pageEnds,adapt}
  const format=validFormat(choice.format)
  if(choice.format!==undefined&&!format)throw new Notice('请检查绘本用途和成品尺寸。')
  const drawing={provider,model,concurrency,automatic:!!automatic,...imageOptions(choice),format}
  manuscript({...input,size:drawing.size,format})
  return {text:input,choice:drawing,target:{textProvider:target.textProvider,textModel:target.textModel,effort:target.effort}}
}

export class Manuscripts {
  constructor(db,models){
    this.db=db
    this.models=models
    this.waiting=[]
    this.running=new Map()
    this.retrying=new Map()
    this.db.exec(`UPDATE manuscripts SET state='failed', error=CASE WHEN state='queued'
      THEN '上次排队中断，尚未发送。' ELSE '本机服务中断，请先核对文本用量。未自动重试。' END
      WHERE state IN ('queued','running')`)
  }
  list(){
    return this.db.prepare(`SELECT ${summary},
      json_extract(input,'$.text.audience') AS audience,
      json_extract(input,'$.choice.provider') AS provider, json_extract(input,'$.choice.model') AS model,
      json_extract(input,'$.choice.size') AS size, json_extract(input,'$.choice.format') AS spec,
      CASE WHEN plan IS NULL THEN '[]' ELSE json_extract(plan,'$.book.storyNotes') END AS notes,
      (SELECT COUNT(*) FROM manuscript_trials WHERE manuscript=manuscripts.id AND adopted=1) AS adopted
      FROM manuscripts WHERE ${active} ORDER BY created DESC,rowid DESC`).all()
      .map(({notes,spec,...row})=>({...row,...(spec&&{format:JSON.parse(spec)}),storyIssues:storyIssueCount(JSON.parse(notes)),retrying:this.retrying.get(row.id)}))
  }
  open({id}){
    const row=this.db.prepare(`SELECT ${summary},input,plan,reference,error FROM manuscripts WHERE id=? AND ${active}`).get(id)
    if(!row)throw stale()
    const {input,plan,reference,error,...task}=row
    return {task,trials:listTrials(this.db,id),...JSON.parse(input),plan:plan?JSON.parse(plan):undefined,reference:reference??undefined,error:error??undefined}
  }
  editable({id,revision}){
    const current=this.open({id})
    if(current.task.revision!==revision||!['ready','failed'].includes(current.task.state))throw stale()
    return current
  }
  remove({id,revision}){
    this.editable({id,revision})
    this.db.prepare("UPDATE manuscripts SET state='discarded',input=NULL,plan=NULL,reference=NULL,error=NULL,title='' WHERE id=?").run(id)
  }
  confirmStory({id,revision}){
    const {plan}=this.editable({id,revision})
    if(!plan||!storyNeedsReview(plan.book))throw stale()
    plan.book.storyNotes=[]
    this.db.prepare('UPDATE manuscripts SET plan=?,revision=revision+1 WHERE id=?').run(JSON.stringify(plan),id)
    return {revision:revision+1,plan}
  }
  setVisualSetting({id,revision,setting:raw}){
    const {plan,trials}=this.editable({id,revision})
    if(!plan)throw stale()
    if(trials.some(t=>t.adopted))throw new Notice('请先取消已采用的试画，再调整全书画面设定。')
    const setting=checkedSetting(raw,true)
    const {book}=plan
    book.setting=book.outline.setting=setting
    for(const p of [...book.pages,...book.outline.pages,...(plan.edits??[])])p.prompt=checkedPrompt(p.prompt,setting)
    this.db.prepare('UPDATE manuscripts SET plan=?,revision=revision+1 WHERE id=?').run(JSON.stringify(plan),id)
    return {revision:revision+1,plan}
  }
  setReference({id,revision,reference}){
    if(this.editable({id,revision}).trials.some(t=>t.adopted))throw new Notice('请先取消已采用的试画，再更换角色参考图。')
    if(reference!==null)checkReference(reference)
    this.db.prepare('UPDATE manuscripts SET reference=?,revision=revision+1 WHERE id=?').run(reference,id)
    return {revision:revision+1}
  }
  edit({id,revision,num,text,prompt}){
    const {plan,trials}=this.editable({id,revision})
    if(trials.some(t=>t.adopted&&t.num===num))throw new Notice('请先取消采用本页试画，再编辑提示词。')
    if(!plan||plan.book.pages.find(p=>p.num===num)?.text!==text||!text)throw stale()
    plan.edits=[...(plan.edits??[]).filter(e=>e.num!==num),{num,text,prompt:checkedPrompt(prompt,plan.book.setting)}]
    this.db.prepare('UPDATE manuscripts SET plan=?,revision=revision+1 WHERE id=?').run(JSON.stringify(plan),id)
    return {revision:revision+1,plan}
  }
  start(request){
    const {id,revision=0,reference,rewrite=false}=request
    if(typeof rewrite!=='boolean')throw stale()
    if(typeof id!=='string'||!uuid.test(id)||!Number.isSafeInteger(revision)||revision<0)throw stale()
    const old=this.db.prepare('SELECT revision,state,book FROM manuscripts WHERE id=?').get(id)
    if(!revision&&old){
      if(old.state==='discarded')throw stale()
      return {id,book:old.book??undefined}
    }
    const previous=revision?this.editable(request).plan:undefined
    const data=snapshot(request)
    const {text,choice,target}=data
    const input={...text,...target,size:choice.size,format:choice.format}
    if(rewrite){
      if(!previous||previous.size!==choice.size||!sameComposition(previous.format,choice.format)||
        !!previous.input.adapt!==!!text.adapt||JSON.stringify(previous.input.pageEnds)!==JSON.stringify(text.pageEnds)||
        ['story','style','audience','cast','prefix','freedom','layout','targetPages']
        .some(k=>(previous.input[k]??'')!==(text[k]??'')))throw stale()
      Object.assign(input,{outline:previous.book.outline,edits:previous.edits})
      prepareBook(input)
    }
    // 仅失败书稿可单独指定一次上限，不写入默认配置或下一次分镜。
    if(request.retryLimit!==undefined&&old?.state!=='failed')throw stale()
    const job=this.models.prepareManuscript(input,rewrite,request.retryLimit)
    data.target={textProvider:job.provider,textModel:job.model,effort:job.effort}
    const from=[job.provider,job.model,job.effort].filter(Boolean).join(' · ')
    const title=text.title.trim()||'未命名故事'
    this.db.prepare(`INSERT INTO manuscripts(id,revision,title,state,created,input,reference)
      VALUES(?,?,?,'queued',?,?,?) ON CONFLICT(id) DO UPDATE SET
      revision=excluded.revision,title=excluded.title,state='queued',created=excluded.created,
      input=excluded.input,reference=excluded.reference,error=NULL,started=NULL`)
      .run(id,revision+1,title,Date.now(),JSON.stringify(data),reference??null)
    this.waiting.push({id,provider:job.provider,work:async()=>{
      const result=await job.run(tokens=>this.retrying.set(id,tokens))
      const plan=rewrite?{...previous,input:text,from,edits:result.edits}:{input:text,size:choice.size,format:choice.format,from,book:result}
      if(rewrite&&result.setting){
        plan.book.setting=result.setting
        plan.book.outline.setting=result.setting
      }
      this.db.prepare("UPDATE manuscripts SET state='ready',title=?,plan=?,pages=? WHERE id=?")
        .run(text.title.trim()||plan.book.title,JSON.stringify(plan),plan.book.pages.length,id)
    }})
    this.pump()
    return {id,task:this.db.prepare(`SELECT ${summary} FROM manuscripts WHERE id=?`).get(id)}
  }
  assertEditable(input){
    const {id,kind}=input
    if(kind==='text'&&id&&(this.running.has(id)||this.waiting.some(job=>job.provider===id)))
      throw new Notice('有书稿正在使用这组文本服务，请结束后再修改。')
  }
  pump(){
    while(true){
      const i=this.waiting.findIndex(j=>(this.running.get(j.provider)??0)<limit)
      if(i===-1)return
      const [job]=this.waiting.splice(i,1)
      this.running.set(job.provider,(this.running.get(job.provider)??0)+1)
      this.run(job).catch(()=>console.error('书稿状态未写入，请检查本机存储。'))
    }
  }
  async run({id,provider,work}){
    try{
      this.db.prepare("UPDATE manuscripts SET state='running',started=? WHERE id=?").run(Date.now(),id)
      await work()
    }catch(e){
      this.db.prepare("UPDATE manuscripts SET state='failed',error=? WHERE id=?").run(friendly(e),id)
    }finally{
      this.retrying.delete(id)
      const n=this.running.get(provider)-1
      if(n)this.running.set(provider,n)
      else this.running.delete(provider)
      this.pump()
      if(!this.running.size)this.onIdle?.()
    }
  }
  whenIdle(fn){
    if(this.running.size)this.onIdle=fn
    else fn()
  }
}
