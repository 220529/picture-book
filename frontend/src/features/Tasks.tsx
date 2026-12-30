import {useEffect,useRef,useState} from 'react'
import {Alert,App,Badge,Button,Drawer,Progress,Space,Tag,Tooltip} from 'antd'
import {BellOutlined,LoadingOutlined,RedoOutlined} from '@ant-design/icons'
import {api,reason,type Home,type ManuscriptTask,type Entry} from '../api'
import {cacheKey,generateFromTask,localChanges} from './manuscript'
import {DesignStatus,DrawingStatus,ManuscriptStatus} from './TaskStatus'
import {designing,prepareRetries,submitRetries,taskBooks,taskResults} from './bookTasks'
import {PurposeTag} from '../shared/PurposeTag'
import {sceneChoice} from '../shared/scenePreference'
import {UsageInfo} from '../shared/UsageInfo'
import {TransferStatus} from '../shared/TrialStatus'
import {shelfStatus} from '../shared/options'

export const inProgress=(t:ManuscriptTask)=>t.state==='queued'||t.state==='running'
type Props={data:Home;refresh:()=>void}
function TaskTime({value,label}:{value:number|string;label:string}){
  const date=new Date(value)
  return <Tooltip title={date.toLocaleString('zh-CN')}><time dateTime={date.toISOString()}>{label} {date.toLocaleString('zh-CN',{
    year:date.getFullYear()!==new Date().getFullYear()?'numeric':undefined,month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'
  })}</time></Tooltip>
}
function BookMeta({book,data}:{book:Entry;data:Home}){
  const age=book.audience!=null&&data.audiences[book.audience]
  return <div className="task-meta">
    {age&&<span>{age}</span>}
    <span>{book.ready===book.total?book.total:book.ready+' / '+book.total} {book.format?.spread?'幅跨页':'页'}</span>
    <TaskTime value={book.lastDrawn??book.created} label={book.lastDrawn?'最近出图':'创建'}/>
  </div>
}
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
    if(!await modal.confirm({title:'撤销《'+t.title+'》的书稿？',content:<><PurposeTag format={t.format} size={t.size}/> 将删除这份书稿、参考图和分镜，无法恢复。已成书的绘本不受影响。</>,okText:'确认撤销',focusable:{autoFocusButton:'cancel'},cancelText:'取消',okButtonProps:{danger:true}}))return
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
        <Tag color={inProgress(t)?'processing':ready&&!t.storyIssues?'success':'warning'}><ManuscriptStatus task={t}/></Tag>
      </div><div className="task-meta"><span>{data.audiences[t.audience??data.defaultAudience]}</span>
        <TaskTime value={t.created} label="提交"/>
      </div></div>
      <Space wrap size={6} className="task-actions">
        {!inProgress(t)&&<Button disabled={busy} type="text" size="small" onClick={()=>remove(t)}>撤销</Button>}
        <Button disabled={busy} size="small" href={'#new/'+t.id} onClick={check}>
          {ready?t.storyIssues?'检查故事':'查看分镜':inProgress(t)?'查看进度':'继续制作'}
        </Button>
        {ready&&!t.storyIssues&&provider&&<>
          <Button type="primary" size="small" loading={busy} onClick={()=>generate(t)}>
            {remaining?'生成绘本':'保存绘本'}
          </Button>
          {remaining>0&&<UsageInfo>使用「{provider.name}」的 {drawing?.model??t.model} 绘制 {remaining} 页。
            {remaining>data.drawLimits.max&&'提交一次即可，系统会自动续画剩余页面。'}
            {!!t.adopted&&'复用已采用的 '+t.adopted+' 页。'}沿用书稿的提示词、画幅、画质和角色参考设置。
            {sceneChoice(provider,drawing?.model??t.model)&&'将自动参考本书同一视角的插画。'}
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
  const {jobs,shelf,manuscripts,tests=[],designs=[]}=data
  const activeDesigns=designs.filter(designing)
  const unfinished=designs.filter(task=>!task.result)
  const count=(state:ManuscriptTask['state'])=>manuscripts.filter(t=>t.state===state).length
  const {issues,recent}=taskBooks(data)
  const needsAction=count('failed')+count('ready')+issues.length+unfinished.filter(task=>task.error).length
  const info=[count('running')&&'分镜中 '+count('running'),count('queued')&&'排队 '+count('queued'),
    activeDesigns.length&&'设计中 '+activeDesigns.length,tests.length&&'试画中 '+tests.length,jobs.length&&'绘制中 '+jobs.length].filter(Boolean)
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
      if(!await modal.confirm({title:'重试 '+items.length+' 本绘本，共 '+pages+' 幅插画？',
        content:<>
          <p>按各本保存的绘图设置和角色参考图，补齐缺图并重试失败的重画。每幅只请求一次，可能产生费用。重画成功后才替换原图。</p>
          {items.map(({label,count,input,replace})=><div className="hint" key={input.id}>{label} · 补图 {count-replace.length} 幅
            {!!replace.length&&<strong> · 重画第 {replace.join('、')} 幅</strong>}
            {input.useScenes&&' · 自动参考同场景插画'}
            {input.retryReviews&&<Alert showIcon type="warning" title={<>第 {input.retryReviews.map(r=>r.num).join('、')} 幅上次结果不明，重发可能重复计费。</>}/>}</div>)}
          {!!skipped.length&&<><strong>本次跳过</strong>{notes}</>}
        </>,okText:'确认重试',cancelText:'取消'}))return
      const {submitted,failed}=await submitRetries(items)
      if(failed.length)modal.warning({title:'已提交 '+submitted+' 本，'+failed.length+' 本提交异常',
        content:failed.map((text,i)=><p className="hint" key={i}>{text}</p>),okText:'知道了'})
      else message.success('已提交 '+submitted+' 本绘本的续画任务。')
    }catch(e){message.error(reason(e))}finally{setRetrying(false);refresh()}
  }
  return <>
    <Badge className="task-badge" count={needsAction} offset={[-5,6]}><Tooltip title={['创作任务',...info].join(' · ')}><Button type="text" className="task-link" aria-label="创作任务"
      onClick={()=>{show(true);refresh()}}
      icon={jobs.length||tests.length||activeDesigns.length||manuscripts.some(inProgress)?<LoadingOutlined/>:<BellOutlined/>}>
      <span className="task-label">创作任务{!!info.length&&<span>{info.join(' · ')}</span>}</span>
    </Button></Tooltip></Badge>
    <Drawer className="task-drawer" open={open} title="创作任务" onClose={close} size={480} extra={<Button type="primary" href="#new" onClick={close}>另做一本</Button>}>
      {!!manuscripts.length&&<><h2>书稿</h2><ManuscriptRows data={data} refresh={refresh} close={close}/></>}
      {!!unfinished.length&&<h2 className="task-title">插画设计</h2>}
      {unfinished.map(task=>{
        const source=shelf.find(b=>b.id===task.source)
        if(!source)return null
        return <div className="task-entry" key={task.id}>
          <div className="row">
            <h3>{source.title} <PurposeTag format={source.format} size={source.size}/></h3>
            <Button size="small" href={'#book/'+source.id} onClick={close}>{task.error?'查看原因':'查看进度'}</Button>
          </div>
          {task.error?<Alert showIcon type="error" title="设计未完成，绘本已保留。"/>:<>
            <p><DesignStatus task={task}/></p>
            <p className="hint">{task.draw?'设计完成后自动绘制 '+source.total+' 幅':'完成后只存草稿'}</p>
          </>}
        </div>
      })}
      {!!tests.length&&<h2 className="task-title">试画中</h2>}
      {tests.map(test=><div className="task-entry" key={test.providerId}>
        <h3>{test.model}</h3><p className="hint"><TransferStatus transfer={test}/></p>
      </div>)}
      {!!jobs.length&&<h2 className="task-title">绘制中</h2>}
      {jobs.map(j=>{
        const book=shelf.find(b=>b.id===j.id)
        return <div className="task-entry" key={j.id}><div className="row">
          <h3>{book?.title||'绘本'} {book&&<PurposeTag format={book.format} size={book.size}/>}</h3><Button href={'#book/'+j.id} size="small" onClick={close}>查看绘本</Button></div>
          <p className="hint">{book?.style.split('，')[0]} · <DrawingStatus job={j}/> · 本次完成 {j.done} / {j.total} 幅{j.failed?' · 失败 '+j.failed+' 幅':''}</p>
          {book&&<BookMeta book={book} data={data}/>}
          <Progress size="small" percent={Math.floor(100*j.done/j.total)} showInfo={false}/>
        </div>
      })}
      {[issues,recent].map((items,i)=>items.length>0&&<div key={i}>
        <div className="row task-title">
          <h2>{i?'最近的绘本':'待办绘本'}</h2>
          {i===0&&<Button type="primary" icon={<RedoOutlined/>} loading={retrying} onClick={retryAll}>一键重试</Button>}
        </div>
        {items.map(b=>{
          const {state,color,read}=shelfStatus(b)
          return <div key={b.id} className="row task-entry">
            <div><h3>{b.title} <PurposeTag format={b.format} size={b.size}/></h3><p className="hint"><Tag color={i?color:'warning'}>{state}</Tag>{b.style.split('，')[0]}</p>
              <BookMeta book={b} data={data}/></div>
            <Button size="small" href={'#book/'+b.id} onClick={close}>{i&&!read?'查看草稿':'查看绘本'}</Button>
          </div>
        })}
      </div>)}
      {!recent.length&&!info.length&&!needsAction&&<p className="hint">还没有任务。提交故事后，可以在这里看进度。</p>}
    </Drawer>
  </>
}
