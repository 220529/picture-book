import {useRef,useState} from 'react'
import {useConfirmation} from './feedback'
import {Alert,Button,Input,Select} from 'antd'
import {request,type Actor,type Book,type Draft,type DraftPage,type Run} from './api.ts'

type Suggestion={answer:string;pages:DraftPage[]}
type Turn={attempt_id:string;question:string;answer:Suggestion}
type Props={actor:Actor;edit?:Book;run:Run;draft:Draft;count:number;apply:(updates:Partial<Draft>)=>void}

export function Writing({actor,edit,run,draft,count,apply}:Props){
  const ask=useConfirmation()
  const models=actor.models.filter(m=>m.kind==='text')
  const [choice,setChoice]=useState('')
  const model=models.find(m=>m.code===choice)??models.find(m=>m.preferred)??models[0]
  const [instruction,setInstruction]=useState('')
  const [task,setTask]=useState('story')
  const [turns,setTurns]=useState<Turn[]>()
  const [result,setResult]=useState<Suggestion>()
  const [source,setSource]=useState('')
  const token=useRef<{signature:string;id:string}|undefined>(undefined)
  const path='conversation'+(edit?'/'+edit.id:'')
  const planning=task==='plan'||task==='rewrite'
  async function submit(){
    if(!model||!instruction.trim())return
    const info=model.remote?'向外部服务发送指令'+(task==='chat'?'、原文及最近四轮私人对话':planning?'和原文':'')+(model.fen?'，预留 '+model.fen+' 分':'')+'，可能产生真实费用':'使用本机模拟'
    if(!await ask({title:'发送给「'+(model.label??model.code)+'」？',content:info+'，占用一次文本额度。',okText:'发送请求'}))return
    const body={model:model.code,confirmFen:model.fen,task,instruction,count:planning?count:1,
      story:task==='story'?'':draft.story,work:edit?.id,revision:edit?.revision}
    const signature=JSON.stringify(body)
    if(token.current?.signature!==signature)token.current={signature,id:crypto.randomUUID()}
    const operation=token.current.id
    run(async()=>{
      const answer=await request<Suggestion>('writing',actor,'POST',{...body,operation})
      setResult(answer)
      setSource(draft.story)
      setTurns(undefined)
      token.current=undefined
    })
  }
  return <details>
    <summary>故事助手与私人对话</summary>
    <p className="muted">{edit?'仅本人可见，随绘本删除。':'新稿共用本人对话，保存绘本后另开。'}对话不进入离线包和备份。</p>
    {model?<><div className="pair">
      <label>文本模型<Select aria-label="文本模型" value={model.code} onChange={setChoice}
        options={models.map(p=>({value:p.code,label:p.label??p.code}))}/></label>
      <label>用途<Select aria-label="用途" value={task} onChange={setTask} options={[
        {value:'story',label:'创作故事'},{value:'chat',label:'接着聊'},
        {value:'plan',label:'保留原文分镜'},{value:'rewrite',label:'改写共读分镜'}]}/></label></div>
      <Input.TextArea rows={2} maxLength={2000} placeholder="写下故事想法或分镜要求" value={instruction} onChange={e=>setInstruction(e.target.value)}/>
      <Button disabled={!instruction.trim()||(planning&&!draft.story.trim())} onClick={submit}>{planning?'生成 '+count+' 页候选分镜':'发送'}</Button>
    </>:<Alert showIcon type="info" title="请先启用文本模型并分配额度。"/>}
    {result&&<section className="suggestion">
      <p>{result.answer}</p>
      {result.pages.map((p,i)=><p key={i}>{i+1} · {p.body}<br/>{p.scene} · {p.prompt}</p>)}
      <Button disabled={!!result.pages.length&&source!==draft.story} onClick={async()=>{
        if(!await ask({title:'替换编辑区的'+(result.pages.length?'分镜':'原文')+'？',content:'将采用候选内容，保存前仍可调整。',okText:'采用内容'}))return
        apply(result.pages.length?{pages:result.pages.map(({body,prompt,scene})=>({body,prompt,scene,from:null}))}:{story:result.answer})
        setResult(undefined)
      }}>采用到编辑区</Button>
    </section>}
    <Button type="link" onClick={()=>run(async()=>setTurns(await request(path,actor)))}>最近对话</Button>
    {turns&&<><Button danger type="text" onClick={async()=>{
      if(await ask({title:'清除这组私人对话？',okText:'清除对话',danger:true}))run(async()=>{await request(path,actor,'DELETE',{});setTurns([]);setResult(undefined)})
    }}>清除对话</Button>
      {turns.map(t=><details key={t.attempt_id}><summary>{t.question}</summary><p>{t.answer.answer}</p>
        {!t.answer.pages.length&&<Button onClick={()=>setResult(t.answer)}>预览文字</Button>}</details>)}</>}
  </details>
}
