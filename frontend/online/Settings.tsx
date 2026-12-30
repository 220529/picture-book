import {useState} from 'react'
import {useConfirmation} from './feedback'
import {Alert,App,Button,ConfigProvider,Form,InputNumber,Modal,Space,Typography} from 'antd'
import {Appearance} from '../src/features/settings/Services'
import {modelLabel,reasons,request,type Actor,type Book,type Queue,type Summary} from './api'
import {Account} from './Account'
import {RelayServices} from './RelayServices'
import {Models} from './Models'
import {Meter} from './Meter'
import {updateActor} from './transport'

type Review={attempt_id:string;usage_day:string;model:string;model_version:string;estimate_fen:number}
type Props={actor:Actor;refresh:()=>void;update:(value:Actor)=>void;clear:()=>void}
export default function Settings({actor,refresh,update,clear}:Props){
  const ask=useConfirmation()
  const {message}=App.useApp()
  const [reviewing,selectReview]=useState<{item:Review;charged:boolean}>()
  const [form]=Form.useForm<{fee:number}>()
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
    updateActor(user,ask)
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
  const needsAmount=reviewing?.charged&&!!reviewing.item.estimate_fen
  function review({fee}:{fee?:number}){
    if(!reviewing)return
    const {item,charged}=reviewing
    void run(async()=>{
      await request('admin/reviews/'+item.attempt_id,actor,'POST',{charged,actualFen:needsAmount?fee:undefined})
      selectReview(undefined)
      message.success(charged?'已确认扣量':'已释放预留')
      await Promise.all([inspect(),refreshSettings()])
    })
  }
  return <ConfigProvider componentDisabled={busy}>
    <div className="row heading"><h1>设置</h1><Space>{actor.login}
      <Button onClick={()=>run(async()=>{await request('logout',actor,'POST',{});clear()})}>退出登录</Button>
    </Space></div>
    <Appearance/>
    <div className="online-account">
      {notice&&!reviewing&&<Alert type="error" showIcon title={notice}/>}
      {actor.managesModels&&<RelayServices actor={actor} run={run} reload={refreshSettings}/>}
      <Account actor={actor} run={run} clear={clear} admin={admin}/>
      {(admin||actor.managesModels)&&<Models actor={actor} run={run} reload={refreshSettings}/>}
      <Meter actor={actor} library={admin} refresh={actor}/>
      {admin&&<details className="panel" onToggle={e=>{if(e.currentTarget.open)run(inspect)}}>
        <summary>后台任务与本库作品</summary>
          {queue&&<section className="admin">
            <div className="row"><h2>后台任务</h2><b>{queue.queued+queue.sending+queue.exports} / {queue.limit}</b></div>
            {queue.pause&&<Alert type="warning" showIcon title={reasons[queue.pause]}/>}
            <p>排队 {queue.queued} 页 · 处理中 {queue.sending} 页 · 重试 {queue.retrying} 页 · 待导出 {queue.exports} 包 · 最长等待 {queue.waiting_seconds} 秒</p>
            <p>待上传 {queue.uploading} 页 · 最长等待 {queue.upload_seconds} 秒 · 待核账 {queue.reviews} 笔</p>
            <p className="muted">磁盘可用 {queue.free_bytes===null?'未知':Math.floor(queue.free_bytes/1048576)+' MiB'} · 派发至少需要 {queue.minimum_bytes/1048576} MiB · {queue.checked_at?new Date(queue.checked_at).toLocaleString():'等待检查'}</p>
            {reviews.map(item=><div key={item.attempt_id} className="row">
              <span>{item.usage_day.slice(0,10)} · {modelLabel(actor,item.model,item.model_version)} · {item.attempt_id}</span>
              <div className="actions"><Button onClick={()=>{setNotice('');selectReview({item,charged:true})}}>确认扣量</Button>
                <Button onClick={()=>{setNotice('');selectReview({item,charged:false})}}>释放预留</Button></div>
            </div>)}
            <h2>本库全部绘本</h2>
          </section>}
        <Space wrap>{books.map(b=><Button key={b.id} onClick={()=>run(async()=>show(await request('works/'+b.id,actor)))}>{b.title}</Button>)}</Space>
        <Button type="link" onClick={()=>run(inspect)}>刷新</Button>
      </details>}
    </div>
    {reviewing&&<Modal open centered title={reviewing.charged?'确认扣量？':'释放预留？'}
      okText={reviewing.charged?'确认扣量':'确认释放'} cancelText="取消" confirmLoading={busy}
      mask={{closable:false}} closable={!busy} keyboard={!busy} cancelButtonProps={{disabled:busy}}
      onCancel={()=>{setNotice('');selectReview(undefined)}} onOk={()=>form.submit()}>
      <Form form={form} layout="vertical" noValidate clearOnDestroy onFinish={review}>
        <Typography.Paragraph>{modelLabel(actor,reviewing.item.model,reviewing.item.model_version)} · {reviewing.item.usage_day}</Typography.Paragraph>
        <Alert showIcon type="warning" title={reviewing.charged?'请根据账单确认已扣量，费用未知时可以只确认状态。':'请确认该请求未扣量。'}
          description={'请求编号 '+reviewing.item.attempt_id}/>
        {needsAmount&&<Form.Item name="fee" label="账单实付金额（分）" style={{marginTop:16}}
          rules={[{required:true,type:'integer',min:0,max:10000000,message:'请输入 0 到 10000000 之间的整数分值'}]}>
          <InputNumber min={0} max={10000000} changeOnBlur={false} placeholder="请输入整数" style={{width:'100%'}}/>
        </Form.Item>}
        {notice&&<Alert showIcon type="error" title={notice}/>}
      </Form>
    </Modal>}
    {preview&&<Modal open title={preview.title+' · 只读预览'} footer={null} onCancel={()=>show(undefined)}>
      {preview.pages.map(p=><figure key={p.num}>
        {p.reading_id&&<img width="100%" loading="lazy" src={'/api/works/'+preview.id+'/images/'+p.reading_id} alt={'第 '+p.num+' 页'}/>}
        <figcaption>{p.body}</figcaption>
      </figure>)}
    </Modal>}
  </ConfigProvider>
}
