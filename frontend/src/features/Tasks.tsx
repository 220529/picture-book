import {useEffect,useRef,useState} from 'react'
import {App,Badge,Button,Drawer,Progress,Space,Tag} from 'antd'
import {BellOutlined,LoadingOutlined,RedoOutlined} from '@ant-design/icons'
import {api,reason,type Home,type ManuscriptTask} from '../api'
import {cacheKey,generateFromTask,localChanges} from './manuscript'
import {prepareRetries,submitRetries,taskBooks,taskResults} from './bookTasks'
import {PurposeTag} from '../shared/PurposeTag'
import {UsageInfo} from '../shared/UsageInfo'
import {trialStatus} from '../shared/TrialStatus'
import {drawingStatus,shelfStatus} from '../shared/options'

export const inProgress=(t:ManuscriptTask)=>t.state==='queued'||t.state==='running'
export function taskLabel(t:ManuscriptTask){
  if(t.state==='queued')return '等待写提示词'
  if(t.state==='failed')return '待办 · 分镜失败'
  if(t.retrying)return '达到长度限制 · 正以 '+t.retrying+' Token 重试一次'
  if(t.state==='ready')return t.storyIssues?'故事有 '+t.storyIssues+' 处待检查':t.format?.spread?t.pages+' 幅跨页 · '+t.pages*2+' 页正文待确认':t.pages+' 页分镜待确认'
  return '正在写提示词 · '+Math.max(0,Math.floor((Date.now()-(t.started??t.created))/1000))+' 秒'
}
type Props={data:Home;refresh:()=>void}
export function ManuscriptRows({data,refresh,close}:{close?:()=>void}&Props){
  const {modal,message}=App.useApp()
  const [sending,setSending]=useState<string[]>([])
  async function generate(task:ManuscriptTask){
    if(sending.includes(task.id))return
    setSending(items=>[...items,task.id])
    try{
      const {id}=await generateFromTask(data,task)
      if(location.hash==='#new/'+task.id)location.hash='book/'+id
      message.success(task.adopted===task.pages?'绘本已保存到书架。':'已提交绘制，可在创作任务中查看进度。')
    }catch(e){message.error(reason(e))}finally{
      refresh()
      setSending(items=>items.filter(id=>id!==task.id))
    }
  }
  async function remove(t:ManuscriptTask){
    if(!await modal.confirm({title:'撤销《'+t.title+'》的书稿？',content:<><PurposeTag format={t.format} size={t.size}/> 将删除这份书稿、参考图和分镜，无法恢复。已成书的绘本不受影响。</>,okText:'确认撤销',autoFocusButton:'cancel',cancelText:'取消',okButtonProps:{danger:true}}))return
    try{
      await api('manuscripts/remove',{id:t.id,revision:t.revision})
      try{sessionStorage.removeItem(cacheKey(t.id))}catch{}
      if(location.hash==='#new/'+t.id)location.hash='new'
      refresh()
    }catch(e){message.error(reason(e))}
  }
  return <div>{data.manuscripts.map(t=>{
    const busy=sending.includes(t.id)
    const ready=t.state==='ready'
    const drawing=ready?localChanges(t)?.choice:undefined
    const provider=data.imageProviders.find(p=>p.id===(drawing?.provider??t.provider))
    const remaining=t.pages-(t.adopted??0)
    const current=location.hash==='#new/'+t.id
    const check=()=>{
      close?.()
      if(current)document.getElementById(ready?'preview':'story-planning')?.scrollIntoView({block:ready?'start':'center'})
    }
    return <div className="row task-entry" key={t.id}>
      <div><h3>{t.title} <PurposeTag format={drawing?.format??t.format} size={drawing?.size??t.size}/></h3><div className="hint">
        <Tag color={inProgress(t)?'processing':ready&&!t.storyIssues?'success':'warning'}>{taskLabel(t)}</Tag>
        {new Date(t.created).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}
      </div></div>
      <Space wrap size={6} className="task-actions">
        {!inProgress(t)&&<Button disabled={busy} type="text" size="small" onClick={()=>remove(t)}>撤销</Button>}
        <Button disabled={busy} size="small" href={'#new/'+t.id} onClick={check}>
          {ready?t.storyIssues?'检查故事':'检查提示词':inProgress(t)?'查看进度':'继续制作'}
        </Button>
        {ready&&!t.storyIssues&&provider&&<>
          <Button type="primary" size="small" loading={busy} onClick={()=>generate(t)}>
            {remaining?'生成绘本':'保存绘本'}
          </Button>
          {remaining>0&&<UsageInfo>使用「{provider.name}」的 {drawing?.model??t.model} 绘制 {remaining} 页。
            {remaining>data.drawLimits.max&&'提交一次即可，系统会自动续画剩余页面。'}
            {!!t.adopted&&'复用已采用的 '+t.adopted+' 页。'}沿用书稿的提示词、画幅、画质和角色参考设置。
          </UsageInfo>}
        </>}
      </Space>
    </div>
  })}</div>
}
export function Tasks({data,refresh}:Props){
  const [open,show]=useState(false)
  const [retrying,setRetrying]=useState(false)
  const {modal,message,notification}=App.useApp()
  const previous=useRef<Home>(undefined)
  useEffect(()=>{
    const results=taskResults(previous.current,data)
    previous.current=data
    for(const result of results){
      const item=data.shelf.find(b=>b.id===result.id)??data.manuscripts.find(m=>m.id===result.id)
      notification.open({key:result.id,title:result.status,type:result.warning?'warning':'success',
        description:<>《{result.title}》{item&&<PurposeTag format={item.format} size={item.size}/>} <Button type="link" size="small" href={result.href}
          onClick={()=>notification.destroy(result.id)}>查看</Button></>,placement:'bottomRight',duration:4})
    }
  },[data,notification])
  const {jobs,shelf,manuscripts,tests=[]}=data
  const count=(state:ManuscriptTask['state'])=>manuscripts.filter(t=>t.state===state).length
  const {issues,recent}=taskBooks(data)
  const needsAction=count('failed')+count('ready')+issues.length
  const info=[count('running')&&'写提示词 '+count('running'),count('queued')&&'排队 '+count('queued'),
    tests.length&&'试画中 '+tests.length,jobs.length&&'绘制中 '+jobs.length].filter(Boolean)
  const close=()=>show(false)
  async function retryAll(){
    if(retrying)return
    setRetrying(true)
    try{
      const {items,skipped}=await prepareRetries(issues,data)
      const notes=skipped.map((text,i)=><p className="hint" key={i}>{text}</p>)
      if(!items.length){
        modal.info({title:'没有可直接续画的页面',content:notes,okText:'知道了'})
        return
      }
      const pages=items.reduce((sum,item)=>sum+item.count,0)
      if(!await modal.confirm({title:'续画 '+items.length+' 本绘本，共 '+pages+' 页？',
        content:<>
          <p>按各本保存的绘图设置和角色参考图补齐缺图页，保留已有插图。调用图片服务可能产生费用。</p>
          {items.map(({label,count,input})=><p className="hint" key={input.id}>{label} · 续画 {count} 页
            {input.retryReviews&&<span className="error">（第 {input.retryReviews.map(r=>r.num).join('、')} 页上次结果不明，重发可能重复计费）</span>}</p>)}
          {!!skipped.length&&<><strong>本次跳过</strong>{notes}</>}
        </>,okText:'确认续画',cancelText:'取消'}))return
      const {submitted,failed}=await submitRetries(items)
      if(failed.length)modal.warning({title:'已提交 '+submitted+' 本，'+failed.length+' 本提交异常',
        content:failed.map((text,i)=><p className="hint" key={i}>{text}</p>),okText:'知道了'})
      else message.success('已提交 '+submitted+' 本绘本的续画任务。')
    }catch(e){message.error(reason(e))}finally{setRetrying(false);refresh()}
  }
  return <>
    <Badge count={needsAction} offset={[-2,2]}><Button className="task-link" aria-label="创作任务" onClick={()=>{show(true);refresh()}}
      icon={jobs.length||tests.length||manuscripts.some(inProgress)?<LoadingOutlined/>:<BellOutlined/>}>
      {[needsAction?'待办':'创作任务',...info].join(' · ')}
    </Button></Badge>
    <Drawer className="task-drawer" open={open} title="创作任务" onClose={close} size={480} extra={<Button type="primary" href="#new" onClick={close}>另做一本</Button>}>
      {!!manuscripts.length&&<><h2>书稿</h2><ManuscriptRows data={data} refresh={refresh} close={close}/></>}
      {!!tests.length&&<h2 className="task-title">试画中</h2>}
      {tests.map(test=><div className="task-entry" key={test.providerId}>
        <h3>{test.model}</h3><p className="hint">{trialStatus(test)}</p>
      </div>)}
      {!!jobs.length&&<h2 className="task-title">绘制中</h2>}
      {jobs.map(j=>{
        const book=shelf.find(b=>b.id===j.id)
        return <div className="task-entry" key={j.id}><div className="row">
          <h3>{book?.title||'绘本'} {book&&<PurposeTag format={book.format} size={book.size}/>}</h3><Button href={'#book/'+j.id} size="small" onClick={close}>查看绘本</Button></div>
          <p className="hint">{book?.style.split('，')[0]} · {drawingStatus(j)} · 本次完成 {j.done} / {j.total} 页</p>
          <Progress size="small" percent={Math.floor(100*j.done/j.total)} showInfo={false}/>
        </div>
      })}
      {[issues,recent].map((items,i)=>items.length>0&&<div key={i}>
        <div className="row task-title">
          <h2>{i?'最近的绘本':'待办绘本'}</h2>
          {i===0&&<Button type="primary" icon={<RedoOutlined/>} loading={retrying} onClick={retryAll}>一键重试</Button>}
        </div>
        {items.map(b=><div key={b.id} className="row task-entry">
        <div><h3>{b.title} <PurposeTag format={b.format} size={b.size}/></h3><p className="hint"><Tag color={i?'success':'warning'}>{shelfStatus(b).state}</Tag>{b.style.split('，')[0]}
          {b.ready<b.total&&' · '+b.ready+' / '+b.total+' 页'}</p></div>
        <Button size="small" href={'#book/'+b.id} onClick={close}>查看绘本</Button>
        </div>)}
      </div>)}
      {!recent.length&&!info.length&&!needsAction&&<p className="hint">还没有任务。提交故事后，可以在这里看进度。</p>}
    </Drawer>
  </>
}
