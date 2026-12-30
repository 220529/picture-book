import {lazy,Suspense,useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {useConfirmation} from './feedback'
import {Alert,Button,ConfigProvider,Form,Input,Spin} from 'antd'
import {Root} from '../src/app/Root'
import {Profile} from './Profile'
import {request,RequestError,type Actor} from './api'
import type {Row} from './library'
import './studio.css'

// 仅本机预览窗口有代填功能，服务端始终校验账号密码。
const fillPreview=(window as Window&{fillPreviewLogin?:()=>Promise<void>}).fillPreviewLogin
// 请求和页面模块并行加载。登录失败时复用这次响应。
const opening=request<{user:Actor;books:Row[]}>('studio').catch(error=>error as Error)
const LibraryApp=lazy(()=>import('../src/app/LibraryApp').then(m=>({default:m.LibraryApp})))
const Settings=lazy(()=>import('./Settings'))
const BookTools=lazy(()=>import('./BookTools'))

function forgetDrafts(){
  for(const key of Object.keys(sessionStorage))if(key.startsWith('picture-book:'))sessionStorage.removeItem(key)
}
function clear(){
  forgetDrafts()
  history.replaceState(null,'','/')
  location.reload()
}
function App(){
  const ask=useConfirmation()
  const [recovered,setRecovered]=useState(false)
  const [mode,setMode]=useState<'login'|'activate'|'recover'>('login')
  const [actor,setActor]=useState<Actor>()
  const [notice,setNotice]=useState('')
  const [busy,setBusy]=useState(false)
  const [loading,setLoading]=useState(true)
  const locked=useRef(false)
  async function run(task:()=>Promise<void>){
    if(locked.current)return
    locked.current=true
    setBusy(true)
    setNotice('')
    try{await task()}
    catch(error){
      setNotice(error instanceof TypeError?'网络连接中断，请检查网络后重试。':(error as Error).message)
    }finally{
      locked.current=false
      setBusy(false)
      setLoading(false)
    }
  }
  async function signIn(initial=false){
    const result=initial?await opening:await request<{user:Actor;books:Row[]}>('studio')
    if(result instanceof Error)throw result
    const {user,books}=result
    if(sessionStorage.getItem('picture-book:owner')!==user.library+':'+user.id)forgetDrafts()
    sessionStorage.setItem('picture-book:owner',user.library+':'+user.id)
    const {startLibrary}=await import('./transport')
    startLibrary(user,books,ask)
    setActor(user)
  }
  useEffect(()=>{
    run(async()=>{
      try{await signIn(true)}
      catch(error){if(!(error instanceof RequestError&&error.status===401))throw error}
    })
    const restore=(e:PageTransitionEvent)=>{if(e.persisted)location.reload()}
    window.addEventListener('pageshow',restore)
    window.addEventListener('session-ended',clear,{once:true})
    return ()=>{
      window.removeEventListener('pageshow',restore)
      window.removeEventListener('session-ended',clear)
    }
  },[])
  useEffect(()=>{setNotice('')},[mode])
  useEffect(()=>{
    if(!actor&&!loading&&mode==='login'&&fillPreview)void fillPreview().catch(()=>setNotice('请重新打开本机预览。'))
  },[loading,actor,mode])
  if(loading)return <Spin className="loading"/>
  if(actor)return <Suspense fallback={<Spin className="loading"/>}>
    {actor.mode!=='active'&&<Alert banner title={actor.mode==='paused'?'新任务和邀请已暂停':'当前只读，暂时无法编辑或生成'}/>}
    <LibraryApp account={<Profile actor={actor} clear={clear} preview={!!fillPreview}/>}
      settings={refresh=><Settings actor={actor} refresh={refresh} clear={clear} update={setActor}/>}
      bookTools={(id,refresh)=>({
        dialog:(action,close)=><Suspense fallback={<Spin fullscreen/>}>
          <BookTools actor={actor} id={id} action={action} refresh={refresh} close={close}/>
        </Suspense>,
        offline:<Suspense fallback={<Spin/>}><BookTools actor={actor} id={id} action="offline" refresh={refresh}/></Suspense>
      })}/>
  </Suspense>
  return <ConfigProvider componentDisabled={busy}>
    <main className="online-login">
      <div className="login-heading">
        <img src="/logo.svg" width={40} alt="小小绘本馆"/>
        <h1>{mode==='login'?'登录绘本馆':mode==='activate'?'受邀加入':'找回账号'}</h1>
      </div>
      <Form key={mode} noValidate layout="vertical" requiredMark={false} onFinish={login=>{
        setRecovered(false)
        run(async()=>{
          await request(mode,undefined,'POST',login)
          if(mode==='recover'){
            setMode('login')
            setRecovered(true)
          }else await signIn()
        })
      }}>
        {notice&&<Alert showIcon type="error" title={notice}/>}
        {recovered&&mode==='login'&&<Alert showIcon type="success" title="密码已重置，其他设备已退出。请用新密码登录。"/>}
        {fillPreview&&mode==='login'&&<Alert className="preview-tip" showIcon type="info" title="已填好体验账号和密码，直接点登录即可。" description="关闭体验窗口后，临时书库会清空。"/>}
        {mode!=='login'&&<Form.Item label={mode==='activate'?'邀请码':'一次性找回码'} name="code"
          rules={[{required:true,len:43,message:'请输入完整的 43 位'+(mode==='activate'?'邀请码':'找回码')}]}>
          <Input.Password name="code" autoComplete="off" maxLength={43}/></Form.Item>}
        {mode==='activate'&&<Alert type="info" showIcon title="管理员可以查看本库作品，私人对话仅本人可见。"/>}
        <Form.Item label="账号" name="login" rules={[{required:true,whitespace:true,message:'请输入账号'}]}>
          <Input name="login" autoComplete="username" maxLength={40} placeholder="请输入账号"/></Form.Item>
        <Form.Item label={mode==='login'?'密码':'新密码（至少 12 位）'} name="password"
          rules={[{required:true,message:'请输入密码'},{min:12,message:'密码至少需要 12 位'}]}>
          <Input.Password name="password" autoComplete={mode==='login'?'current-password':'new-password'}
            placeholder={mode==='login'?'请输入密码':'请设置新密码'} maxLength={128}/></Form.Item>
        <Button htmlType="submit" block type="primary" size="large">{mode==='login'?'登录':mode==='activate'?'激活账号':'重置密码'}</Button>
        <div className="actions">
          {mode!=='login'?<Button onClick={()=>setMode('login')}>返回登录</Button>:<>
            <Button type="link" onClick={()=>setMode('activate')}>使用邀请码</Button>
            <Button type="link" onClick={()=>setMode('recover')}>忘记密码</Button></>}
        </div>
      </Form>
    </main>
  </ConfigProvider>
}
createRoot(document.getElementById('root')!).render(<Root><App/></Root>)
