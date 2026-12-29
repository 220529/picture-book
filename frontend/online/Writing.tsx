import {useRef,useState} from 'react'
import {Button,Input} from 'antd'
import {request,type Actor,type Book,type Draft,type DraftPage,type Run} from './api.ts'

type Suggestion={answer:string;pages:DraftPage[]}
type Turn={attempt_id:string;question:string;answer:Suggestion}
type Props={actor:Actor;edit?:Book;run:Run;draft:Draft;count:number;apply:(updates:Partial<Draft>)=>void}

export function Writing({actor,edit,run,draft,count,apply}:Props){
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
  function submit(){
    if(!model||!instruction.trim())return
    const info=model.remote?'向外部服务发送指令'+(task==='chat'?'、原文及最近四轮私人对话':planning?'和原文':'')+'，预计 '+model.fen+' 分':'使用本机模拟'
    if(!confirm(model.code+' · '+info+'，占用一次文本额度。继续吗？'))return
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
      <label>文本模型<select value={model.code} onChange={e=>setChoice(e.target.value)}>
        {models.map(p=><option key={p.code} value={p.code}>{p.code}</option>)}
      </select></label>
      <label>用途<select value={task} onChange={e=>setTask(e.target.value)}>
        <option value="story">创作故事</option><option value="chat">接着聊</option>
        <option value="plan">保留原文分镜</option><option value="rewrite">改写共读分镜</option>
      </select></label></div>
      <Input.TextArea rows={2} maxLength={2000} placeholder="写下故事想法或分镜要求" value={instruction} onChange={e=>setInstruction(e.target.value)}/>
      <Button disabled={!instruction.trim()||(planning&&!draft.story.trim())} onClick={submit}>{planning?'生成 '+count+' 页候选分镜':'发送'}</Button>
    </>:<p>请先启用文本模型并分配额度。</p>}
    {result&&<section className="suggestion">
      <p>{result.answer}</p>
      {result.pages.map((p,i)=><p key={i}>{i+1} · {p.body}<br/>{p.scene} · {p.prompt}</p>)}
      <Button disabled={!!result.pages.length&&source!==draft.story} onClick={()=>{
        if(!confirm('用候选内容替换编辑区的'+(result.pages.length?'分镜':'原文')+'？保存前仍可调整。'))return
        apply(result.pages.length?{pages:result.pages.map(({body,prompt,scene})=>({body,prompt,scene,from:null}))}:{story:result.answer})
        setResult(undefined)
      }}>采用到编辑区</Button>
    </section>}
    <Button type="link" onClick={()=>run(async()=>setTurns(await request(path,actor)))}>最近对话</Button>
    {turns&&<><Button danger type="text" onClick={()=>{
      if(confirm('清除这组私人对话？'))run(async()=>{await request(path,actor,'DELETE',{});setTurns([]);setResult(undefined)})
    }}>清除对话</Button>
      {turns.map(t=><details key={t.attempt_id}><summary>{t.question}</summary><p>{t.answer.answer}</p>
        {!t.answer.pages.length&&<Button onClick={()=>setResult(t.answer)}>预览文字</Button>}</details>)}</>}
  </details>
}
