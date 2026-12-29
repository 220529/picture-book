import {useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Button,ConfigProvider,Input} from 'antd'
import {BookOutlined,LogoutOutlined,PlusOutlined,ReloadOutlined} from '@ant-design/icons'
import cover from '../src/shared/illustrations/watercolor.webp'
import {imageUrl,reasons,request,RequestError,type Actor,type Book,type Queue,type Summary} from './api.ts'
import {Editor} from './Editor.tsx'
import {Reader} from './Reader.tsx'
import './studio.css'

type Screen='shelf'|'tasks'|'admin'|'book'|'new'|'edit'|'sample'
type Review={attempt_id:string;usage_day:string}
function App(){
  const [actor,setActor]=useState<Actor>()
  const [books,setBooks]=useState<Summary[]>([])
  const [book,setBook]=useState<Book>()
  const [screen,setScreen]=useState<Screen>('shelf')
  const [queue,setQueue]=useState<Queue>()
  const [reviews,setReviews]=useState<Review[]>([])
  const [notice,setNotice]=useState('')
  const [busy,setBusy]=useState(false)
  const [loading,setLoading]=useState(true)
  const locked=useRef(false)
  const editing=screen==='new'||screen==='edit'||screen==='sample'
  function clear(){
    setScreen('shelf')
    setActor(undefined)
    setBook(undefined)
    setBooks([])
    setReviews([])
    setQueue(undefined)
    setNotice('')
  }
  async function run(task:()=>Promise<void>){
    if(locked.current)return
    locked.current=true
    setBusy(true)
    setNotice('')
    try{await task()}
    catch(error){
      if(error instanceof RequestError&&error.status===401)clear()
      setNotice(error instanceof TypeError?'网络连接中断，请检查网络后重试。':(error as Error).message)
    }finally{
      locked.current=false
      setBusy(false)
      setLoading(false)
    }
  }
  async function signIn(){
    const user=await request<Actor>('me')
    setActor(user)
    setBooks(await request('works',user))
    setScreen('shelf')
  }
  useEffect(()=>{
    run(async()=>{
      try{await signIn()}
      catch(error){if(!(error instanceof RequestError&&error.status===401))throw error}
    })
    const restore=(e:PageTransitionEvent)=>{if(e.persisted)location.reload()}
    window.addEventListener('pageshow',restore)
    return ()=>window.removeEventListener('pageshow',restore)
  },[])
  async function shelf(where:'shelf'|'tasks'|'admin'='shelf'){
    if(where==='admin'){
      const [state,entries]=await Promise.all([request<Queue>('admin/queue',actor),request<Review[]>('admin/reviews',actor)])
      setQueue(state)
      setReviews(entries)
    }
    setBooks(await request(where==='admin'?'admin/works':'works',actor))
    setScreen(where)
    setBook(undefined)
  }
  async function open(id:string){
    setBook(await request('works/'+id,actor))
    setScreen('book')
  }
  async function toggle(){
    if(!actor)return
    const config=await request<{enabled:boolean}>('models/mock',actor,'PUT',{enabled:!actor.enabled})
    setActor({...actor,enabled:config.enabled})
  }
  async function review(item:Review,charged:boolean){
    if(!confirm('确认这笔模拟绘图'+(charged?'需要扣量':'未扣量')+'？'))return
    await request('admin/reviews/'+item.attempt_id,actor,'POST',{charged})
    await shelf('admin')
  }
  const goHome=()=>run(()=>shelf())
  const items=screen==='tasks'?books.filter(w=>w.task):books
  return <ConfigProvider componentDisabled={busy} theme={{token:{
    colorPrimary:'#206653',colorText:'#193e35',borderRadius:10,controlHeight:40,
    fontFamily:'inherit',fontSize:15
  }}}>
    <header className="mast">
      <div className="wrap row">
        <strong className="brand"><BookOutlined/>小小绘本馆</strong>
        {actor&&!editing&&<nav className="tabs" aria-label="主导航">
          <button aria-current={screen==='shelf'} onClick={goHome}>我的书架</button>
          <button aria-current={screen==='tasks'} onClick={()=>run(()=>shelf('tasks'))}>创作任务</button>
          {actor.role==='admin'&&<button aria-current={screen==='admin'} onClick={()=>run(()=>shelf('admin'))}>管理中心</button>}
        </nav>}
        <div className="actions"><small>本机模拟 · 免费</small>
          {actor&&!editing&&<Button type="text" title={actor.login} icon={<LogoutOutlined/>}
            onClick={()=>run(async()=>{await request('logout',actor,'POST',{});clear()})}>退出</Button>}
        </div>
      </div>
    </header>
    <main className="wrap">
      {notice&&<p role="status" className="note">{notice}</p>}
      {loading?<p>正在打开书架…</p>:!actor?
        <section className="welcome">
          <div className="illustration"><img src={cover} alt="水彩画里的小白兔在花丛中遇见蓝蝴蝶"/></div>
          <form onSubmit={e=>{
            e.preventDefault()
            const login=Object.fromEntries(new FormData(e.currentTarget))
            run(async()=>{await request('login',undefined,'POST',login);await signIn()})
          }}>
            <h1>登录绘本馆</h1>
            <label>账号<Input name="login" autoComplete="username" required maxLength={40} defaultValue="admin"/></label>
            <label>密码<Input.Password name="password" autoComplete="current-password" minLength={12} maxLength={128} required/></label>
            <Button htmlType="submit" block type="primary" size="large">登录</Button>
            <p className="muted">首次使用，在项目根目录运行 <code>pnpm online:bootstrap</code> 设置管理员账号和密码。</p>
          </form>
        </section>:editing?
        <Editor actor={actor} edit={screen==='edit'?book:undefined} sample={screen==='sample'?book:undefined}
          run={run} onOpen={open} back={()=>{setNotice('');setScreen(book?'book':'shelf')}}/>:
        screen==='book'&&book?<Reader key={book.id} actor={actor} book={book} open={open} run={run} back={goHome}
          home={()=>shelf()} notice={setNotice} busy={busy} edit={()=>setScreen('edit')} apply={()=>setScreen('sample')}/>:
        <>
          <div className="toolbar">
            <h1>{screen==='admin'?'本库管理':screen==='tasks'?'创作任务':actor.login+' 的书架'}</h1>
            <div className="actions">
              {actor.managesModels&&<Button onClick={()=>run(toggle)}>{actor.enabled?'停用模拟绘图':'启用模拟绘图'}</Button>}
              <Button aria-label="刷新" icon={<ReloadOutlined/>} onClick={()=>run(()=>shelf(screen==='book'?'shelf':screen))}/>
              <Button type="primary" icon={<PlusOutlined/>} onClick={()=>{setNotice('');setScreen('new')}}>新建绘本</Button>
            </div>
          </div>
          {screen==='admin'&&queue&&<section className="panel admin">
            <div className="row"><h2>后台任务</h2><b>{queue.queued+queue.sending+queue.exports} / {queue.limit}</b></div>
            {queue.pause&&<p className="note">{reasons[queue.pause]}</p>}
            <p>排队 {queue.queued} 页 · 处理中 {queue.sending} 页 · 重试 {queue.retrying} 页 · 待导出 {queue.exports} 包 · 最长等待 {queue.waiting_seconds} 秒</p>
            <p>待上传 {queue.uploading} 页 · 最长等待 {queue.upload_seconds} 秒 · 待核账 {queue.reviews} 笔</p>
            <p className="muted">磁盘可用 {queue.free_bytes===null?'未知':Math.floor(queue.free_bytes/1048576)+' MiB'} · 派发至少需要 {queue.minimum_bytes/1048576} MiB · {queue.checked_at?new Date(queue.checked_at).toLocaleString():'等待检查'}</p>
            {reviews.map(item=><div key={item.attempt_id} className="row">
              <span>{item.usage_day.slice(0,10)} · {item.attempt_id}</span>
              <div className="actions"><Button onClick={()=>run(()=>review(item,true))}>确认扣量</Button>
                <Button onClick={()=>run(()=>review(item,false))}>释放预留</Button></div>
            </div>)}
            <h2>本库全部绘本</h2>
          </section>}
          {!items.length&&(screen==='tasks'?<p className="panel">当前没有进行中或待核账的任务。</p>:
            <section className="empty"><img src={cover} alt="小兔和蓝蝴蝶"/><div>
              <h2>写下第一个故事</h2><p>粘贴原文开始分页，也可以载入 24 页示例。</p>
              <Button type="primary" onClick={()=>setScreen('new')}>开始创作</Button>
            </div></section>)}
          <div className="shelf">{items.map(item=><button key={item.id} onClick={()=>run(()=>open(item.id))}>
            {item.cover?<img src={imageUrl(item.id,item.cover)} alt="" loading="lazy"/>:<div className="blank"><BookOutlined/></div>}
            <strong>{item.title}</strong>
            <span>{item.page_count} 页 · {item.task==='review'?'待核账':item.task?'任务进行中':item.sample?'样品':item.confirmed?'成品':'草稿'}{!item.editable&&' · 只读'}</span>
          </button>)}</div>
        </>}
    </main>
  </ConfigProvider>
}
createRoot(document.getElementById('root')!).render(<App/>)
