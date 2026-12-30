import {useEffect,useState} from 'react'
import {useConfirmation} from './feedback'
import {Alert,Button,Select,Space,Spin} from 'antd'
import {modelLabel,request,type Actor,type Book,type Page,type Run} from './api'

type Version={id:string;reason:string;created_at:string;content:Book}
type Drawing={num:number;reading_id:string;created_at:string;state:string;actual_fen:number|null;total_tokens:number|null
  params:{prompt:string;model:string;version:string;quality:string;size:string;reference?:string;referenceHash?:string;trial:boolean}}
type Log={versions:Version[];drawings:Drawing[];revision:number}
const time=(stamp:string)=>new Date(stamp).toLocaleString('zh-CN',{hour12:false})
const status:Record<string,string>={reserved:'待结算',released:'未计费',review:'待核账',settled:'已结算'}

export default function History({actor,book,run}:{actor:Actor;book:Book;run:Run}){
  const ask=useConfirmation()
  const [data,set]=useState<Log>()
  const [error,fail]=useState('')
  const [selected,select]=useState<string>()
  const [page,move]=useState(1)
  const path='works/'+book.id
  useEffect(()=>{
    let active=true
    request<Log>(path+'/history',actor).then(value=>{
      if(active)set(value)
    }).catch(e=>{if(active)fail(e.message)})
    return ()=>{active=false}
  },[actor,path])
  if(error)return <Alert type="error" title={error}/>
  if(!data)return <Spin/>
  const {versions,drawings}=data
  const chosen=versions.find(v=>v.id===selected)??versions[0]
  const old=chosen?.content.pages[page-1]
  const current=book.pages[page-1]
  const records=drawings.filter(d=>d.num===page)
  const locked=!!book.job||book.revision!==data.revision
  const restore=(one:boolean)=>run(async()=>{
    if(!await ask({title:one?'恢复第 '+page+' 页的插画？':'恢复整个版本？',okText:one?'恢复插画':'恢复整版',
      content:(one?'仅替换这一页的插画。':'将恢复原文、分镜和插画，并清除未采用的试画。')+'当前版本会保留，成品和样品需重新确认。'}))return
    await request(path+'/restore',actor,'POST',{version:chosen.id,revision:book.revision,images:book.pages.map(p=>p.reading_id),page:one?page:undefined})
    location.reload()
  })
  function compare(p:Page|undefined,label:string,previous:boolean){
    return <section style={{minWidth:0,overflowWrap:'anywhere'}}>
      <strong>{label}</strong>
      {p?.reading_id?<img alt={label+'插画'} style={{display:'block',width:'100%',height:180,objectFit:'contain'}}
        src={'/api/'+path+(previous?'/history/':'/images/')+p.reading_id}/>:<p className="hint">{p?'暂无插画':'此版无本页'}</p>}
      <p style={{whiteSpace:'pre-wrap'}}>{p?.body}</p>
      {p&&<details><summary>画面描述</summary>{p.prompt}</details>}
    </section>
  }
  return <div style={{overflowWrap:'anywhere'}}>
    <p className="hint">每本保留最近 5 个版本。生成记录显示最近 100 次绘图请求，按原页码查看。</p>
    <Space wrap>
      {!!chosen&&<Select aria-label="历史版本" style={{maxWidth:'100%',width:248}} value={chosen.id}
        onChange={key=>{select(key);move(1)}} options={versions.map(v=>({value:v.id,label:time(v.created_at)+' · '+v.reason}))}/>}
      <Select aria-label="对比页码" value={page} onChange={move} style={{width:100}}
        options={Array.from({length:Math.max(book.pages.length,chosen?.content.pages.length??0,...drawings.map(d=>d.num))},(_,i)=>({value:i+1,label:'第 '+(i+1)+' 页'}))}/>
    </Space>
    {chosen?<><div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:16,margin:'16px 0'}}>
      {compare(old,'历史 · '+chosen.content.title,true)}{compare(current,'当前 · '+book.title,false)}
    </div>
    <Space wrap>
      <Button disabled={locked||!current||!old?.reading_id||book.pages.some(p=>p.reading_id===old?.reading_id)} onClick={()=>restore(true)}>恢复这页插画</Button>
      <Button disabled={locked} onClick={()=>restore(false)}>恢复整个版本</Button>
    </Space>
    {locked&&<Alert showIcon type="warning" title="请等待当前任务结束，核对版本后重新打开。"/>}
    </>:<p className="hint">修改分镜或替换插图后，这里会保留改动前的版本。</p>}
    <h3>第 {page} 页生成记录</h3>
    {!records.length&&<p className="hint">本页暂无记录。历史请求不会补填推测参数。</p>}
    {records.map(({params:p,created_at,reading_id,state,actual_fen,total_tokens})=><details key={created_at+reading_id}>
      <summary>{time(created_at)} · {modelLabel(actor,p.model,p.model.startsWith('relay-')?p.version:undefined)} · {p.size}{p.trial?' · 试画':''}{reading_id===current?.reading_id?' · 当前插画':''}</summary>
      <p>版本 {p.version} · 质量 {p.quality} · {status[state]??'未知'}{actual_fen!=null?' · '+actual_fen+' 分':state==='settled'?' · 费用未返回':''}{total_tokens!=null?' · Token '+total_tokens:''}</p>
      <p>参考图 {p.reference==='portrait'?'上传的角色图':p.reference??'无'} {p.referenceHash&&' · 摘要 '+p.referenceHash.slice(0,12)}</p>
      <p style={{whiteSpace:'pre-wrap'}}>{p.prompt}</p>
    </details>)}
  </div>
}
