import {useEffect,useRef,useState} from 'react'
import {Alert,Button,Checkbox,Modal,Select,Space,Tag} from 'antd'
import {api,imageUrl,reason,type Book,type Page,type Service} from '../api'
import {inspectionSet,type Inspection,type InspectionInput} from '../../../shared/inspection'
import {Picture} from '../shared/Picture'
import {thumbnail} from '../shared/thumbnail'

type Props={book:Book;providers:Service[];disabled:boolean;edit:(page:Page,fix:string)=>void}
type Result=Inspection & {pages:Page[];source:string}

export function IllustrationReview({book,providers,disabled,edit}:Props){
  const ready=book.pages.filter(p=>p.image)
  const groups=providers.filter(p=>!p.issue&&!p.needsKey&&['responses','chat'].includes(p.protocol??''))
  const [open,show]=useState(false)
  const [num,select]=useState(ready[0]?.num)
  const [all,selectAll]=useState(false)
  const [service,choose]=useState<string>()
  const [running,setRunning]=useState('')
  const [stopping,stop]=useState(false)
  const [results,set]=useState<Result[]>([])
  const [error,fail]=useState('')
  const active=useRef(false)
  useEffect(()=>()=>{active.current=false},[])
  useEffect(()=>{if(disabled)active.current=false},[disabled])
  const group=groups.find(p=>p.id===service)
  const current=ready.find(p=>p.num===num)??ready[0]
  const compare=inspectionSet(book.pages,current.num)
  const targets=all?ready:[current]
  const byNum=new Map(ready.map(p=>[p.num,p]))
  const valid=results.filter(r=>r.pages.every(p=>{
    const now=byNum.get(p.num)
    return now?.image===p.image&&now?.prompt===p.prompt&&now?.text===p.text
  }))
  const result=valid.find(r=>r.num===current.num)
  const busy=!!running
  async function run(){
    if(!group?.protocol||disabled||busy||active.current)return
    active.current=true
    stop(false)
    fail('')
    let page=0
    try{
      for(const [i,target] of targets.entries()){
        if(!active.current)break
        page=target.num
        setRunning('第 '+page+' 页 · '+(i+1)+' / '+targets.length)
        set(old=>old.filter(r=>r.num!==target.num))
        const context=inspectionSet(book.pages,page)
        const pages=await Promise.all(context.map(async({num,text,prompt,image})=>({
          num,text,prompt,image,src:await thumbnail(imageUrl(book.id,image!),1024)
        })))
        if(!active.current)break
        const input:InspectionInput={id:book.id,num:page,textProvider:group.id,base:group.base,model:group.model,protocol:group.protocol,pages}
        const answer=await api<Inspection>('books/inspect',input)
        set(old=>[...old,{...answer,pages:context,source:group.name+' · '+group.model}])
      }
    }catch(e){fail('第 '+page+' 页检查中止。'+reason(e))}
    finally{active.current=false;setRunning('');stop(false)}
  }
  return <>
    <Button disabled={disabled} onClick={()=>show(true)}>检查插画</Button>
    <Modal open={open} title="检查插画" width={830} mask={{closable:false}} closable={!busy}
      keyboard={!busy} onCancel={()=>show(false)}
      footer={<Space wrap>
        {busy?<Button disabled={stopping} onClick={()=>{active.current=false;stop(true)}}>{stopping?'等待当前请求结束':'停止后续检查'}</Button>:
          <Button onClick={()=>show(false)}>关闭</Button>}
        <Button type="primary" disabled={disabled||!group} loading={busy} onClick={run}>
          {running||'发送并检查 '+targets.length+' 页'}
        </Button>
      </Space>}>
      <Space wrap>
        <Select aria-label="检查书页" value={current.num} onChange={select} style={{width:132}} disabled={busy}
          options={ready.map(p=>({label:'第 '+p.num+' 页',value:p.num}))}/>
        <Checkbox checked={all} disabled={busy} onChange={e=>selectAll(e.target.checked)}>检查全部已配图页</Checkbox>
        <Select aria-label="看图服务" value={group?.id} onChange={choose} disabled={busy}
          style={{width:'min(340px,72vw)'}} placeholder="选择支持看图的文本模型"
          options={groups.map(g=>({label:g.name+' · '+g.model,value:g.id}))}/>
      </Space>
      <Alert showIcon type={group?'warning':'info'} title={<>{group?'点击发送后，每页向 '+group.base+' 发送一次请求，包含本页和最多两页对照的缩略图、正文与提示词，可能计费。':'可直接放大对照。使用 AI 检查需选择支持看图的 Responses 或 Chat Completions 服务。'} 检查不会改书或重画。</>}/>
      {error&&<Alert type="error" title={error}/>}
      {valid.length>0&&<Space wrap size="small">
        <span>已检查 {valid.length} 页</span>
        {valid.filter(r=>r.status!=='未发现问题').map(r=><Button key={r.num} size="small" onClick={()=>select(r.num)}>第 {r.num} 页 · {r.status}</Button>)}
      </Space>}
      <div style={{display:'grid',gap:12,margin:'12px 0',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,205px),1fr))'}}>
        {compare.map((p,i)=><div key={p.image}>
          <Tag color={i?'default':'blue'}>{i?'对照':'本页'} · 第 {p.num} 页</Tag>
          <Picture src={imageUrl(book.id,p.image!)} alt={'第 '+p.num+' 页插画'}/>
          <p className="story-text">{p.text}</p>
        </div>)}
      </div>
      {result&&<Alert type={result.status==='发现问题'?'warning':'info'} title={'第 '+result.num+' 页 · '+result.status}
        description={<><p className="hint">{result.source}</p><p>{result.evidence}</p>{result.fix&&<p>{result.fix}</p>}
          <Button size="small" disabled={disabled||busy} onClick={()=>{show(false);edit(current,group?result.fix:'')}}>
            {result.fix&&group?'带入修改建议':'编辑本页'}
          </Button></>}/>}
    </Modal>
  </>
}
