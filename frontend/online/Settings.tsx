import {useState} from 'react'
import {Alert,Button,ConfigProvider,Modal,Space} from 'antd'
import {Appearance} from '../src/features/settings/Services'
import {reasons,request,type Actor,type Book,type Queue,type Summary} from './api'
import {Account} from './Account'
import {Models} from './Models'
import {Meter} from './Meter'
import {updateActor} from './transport'

type Review={attempt_id:string;usage_day:string;model:string;estimate_fen:number}
type Props={actor:Actor;refresh:()=>void;update:(value:Actor)=>void;clear:()=>void}
export default function Settings({actor,refresh,update,clear}:Props){
  const admin=actor.role==='admin'
  const [preview,show]=useState<Book>()
  const [books,setBooks]=useState<Summary[]>([])
  const [queue,setQueue]=useState<Queue>()
  const [reviews,setReviews]=useState<Review[]>([])
  const [notice,setNotice]=useState('')
  const [busy,setBusy]=useState(false)
  async function run(task:()=>Promise<void>){
    if(busy)return
    setBusy(true)
    setNotice('')
    try{await task()}catch(e){setNotice((e as Error).message)}finally{setBusy(false)}
  }
  async function refreshSettings(){
    const user=await request<Actor>('me',actor)
    updateActor(user)
    update(user)
    refresh()
  }
  async function inspect(){
    const [state,entries,items]=await Promise.all([request<Queue>('admin/queue',actor),
      request<Review[]>('admin/reviews',actor),request<Summary[]>('admin/works',actor)])
    setQueue(state)
    setReviews(entries)
    setBooks(items)
  }
  async function review(item:Review,charged:boolean){
    if(!confirm('已对照 '+item.model+' 回执，确认'+(charged?'需要扣量':'未扣量')+'？'))return
    const fee=charged&&item.estimate_fen?prompt('账单实付金额（整数分）'):'0'
    if(!fee||!/^\d+$/.test(fee))return
    await request('admin/reviews/'+item.attempt_id,actor,'POST',{charged,actualFen:Number(fee)})
    await inspect()
  }
  return <ConfigProvider componentDisabled={busy}>
    <div className="row heading"><h1>设置</h1><Space>{actor.login}
      <Button onClick={()=>run(async()=>{await request('logout',actor,'POST',{});clear()})}>退出登录</Button>
    </Space></div>
    <Appearance/>
    <div className="online-account">
      {notice&&<Alert type="error" title={notice}/>}
      <Account actor={actor} run={run} clear={clear} admin={admin}/>
      {(admin||actor.managesModels)&&<Models actor={actor} run={run} reload={refreshSettings}/>}
      <Meter actor={actor} library={admin} refresh={actor}/>
      {admin&&<details className="panel" onToggle={e=>{if(e.currentTarget.open)run(inspect)}}>
        <summary>后台任务与本库作品</summary>
          {queue&&<section className="admin">
            <div className="row"><h2>后台任务</h2><b>{queue.queued+queue.sending+queue.exports} / {queue.limit}</b></div>
            {queue.pause&&<p className="note">{reasons[queue.pause]}</p>}
            <p>排队 {queue.queued} 页 · 处理中 {queue.sending} 页 · 重试 {queue.retrying} 页 · 待导出 {queue.exports} 包 · 最长等待 {queue.waiting_seconds} 秒</p>
            <p>待上传 {queue.uploading} 页 · 最长等待 {queue.upload_seconds} 秒 · 待核账 {queue.reviews} 笔</p>
            <p className="muted">磁盘可用 {queue.free_bytes===null?'未知':Math.floor(queue.free_bytes/1048576)+' MiB'} · 派发至少需要 {queue.minimum_bytes/1048576} MiB · {queue.checked_at?new Date(queue.checked_at).toLocaleString():'等待检查'}</p>
            {reviews.map(item=><div key={item.attempt_id} className="row">
              <span>{item.usage_day.slice(0,10)} · {item.model} · {item.attempt_id}</span>
              <div className="actions"><Button onClick={()=>run(()=>review(item,true))}>确认扣量</Button>
                <Button onClick={()=>run(()=>review(item,false))}>释放预留</Button></div>
            </div>)}
            <h2>本库全部绘本</h2>
          </section>}
        <Space wrap>{books.map(b=><Button key={b.id} onClick={()=>run(async()=>show(await request('works/'+b.id,actor)))}>{b.title}</Button>)}</Space>
        <Button type="link" onClick={()=>run(inspect)}>刷新</Button>
      </details>}
    </div>
    {preview&&<Modal open title={preview.title+' · 只读预览'} footer={null} onCancel={()=>show(undefined)}>
      {preview.pages.map(p=><figure key={p.num}>
        {p.reading_id&&<img width="100%" loading="lazy" src={'/api/works/'+preview.id+'/images/'+p.reading_id} alt={'第 '+p.num+' 页'}/>}
        <figcaption>{p.body}</figcaption>
      </figure>)}
    </Modal>}
  </ConfigProvider>
}
