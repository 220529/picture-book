import {Component,lazy,Suspense,useEffect,useState,useSyncExternalStore,type ReactNode} from 'react'
import {App,Alert,Breadcrumb,Button,Layout,Menu,Spin,Tooltip} from 'antd'
import {BookOutlined,CommentOutlined,FormOutlined,MenuFoldOutlined,MenuUnfoldOutlined,SettingOutlined} from '@ant-design/icons'
import {designing} from '../features/bookTasks'
import {Tasks,inProgress} from '../features/Tasks'
import type {BookTools} from '../features/BookDetail'

import {discover} from '../shared/catalog'
import {api,reason,type Home} from '../api'
const BookDetail=lazy(()=>import('../features/BookDetail').then(m=>({default:m.BookDetail})))
const Shelf=lazy(()=>import('../features/Shelf').then(m=>({default:m.Shelf})))
const CreateBook=lazy(()=>import('../features/CreateBook').then(m=>({default:m.CreateBook})))
const Services=lazy(()=>import('../features/settings/Services').then(m=>({default:m.Services})))

const TextAI=lazy(()=>import('../features/TextAI').then(m=>({default:m.TextAI})))

const menu=[
  {key:'shelf',label:'我的书架',icon:<BookOutlined/>},
  {key:'chat',label:'找故事',icon:<CommentOutlined/>},
  {key:'new',label:'制作绘本',icon:<FormOutlined/>},
  {key:'settings',label:'设置',icon:<SettingOutlined/>}
]
const route=()=>location.hash.slice(1)||'shelf'
const narrow=window.matchMedia('(max-width:790px)')
function subscribeLayout(update:()=>void){
  narrow.addEventListener('change',update)
  return ()=>narrow.removeEventListener('change',update)
}

// 旧标签页在服务更新后可能取不到原来的分包。只替换出错的页面，保留导航和任务入口。
class PageBoundary extends Component<{children:ReactNode},{failed:boolean}>{
  state={failed:false}
  static getDerivedStateFromError(){return {failed:true}}
  render(){
    if(!this.state.failed)return this.props.children
    return <Alert type="error" showIcon title="页面未能显示"
      description="可能是页面版本已更新。已提交的任务由本机服务处理，可先在「创作任务」查看进度，无需重复提交。"
      action={<Button onClick={()=>location.reload()}>重新加载页面</Button>}/>
  }
}
type Extensions={
  account?:ReactNode
  settings?:(refresh:()=>void)=>ReactNode
  bookTools?:(id:string,refresh:()=>void)=>BookTools
}
export function LibraryApp({settings,bookTools,account}:Extensions={}){
  const mobile=useSyncExternalStore(subscribeLayout,()=>narrow.matches)
  const [path,setPath]=useState(route)
  const {message}=App.useApp()
  useEffect(()=>{
    const warn=()=>message.warning('偏好设置未能同步，请检查连接后重新设置。')
    window.addEventListener('preference-error',warn)
    return ()=>window.removeEventListener('preference-error',warn)
  },[message])
  const [home,setHome]=useState<Home>()
  const [error,setError]=useState('')
  const [version,refresh]=useState(0)
  const [collapsed,setCollapsed]=useState(()=>localStorage.getItem('fold')==='1')
  const [name,id]=path.split('/')
  const reading=name==='book'&&/^[a-f0-9-]{36}$/.test(id)
  const section=menu.find(item=>item.key===name)??menu[0]
  useEffect(()=>{
    const navigate=()=>{setPath(route());window.scrollTo(0,0)}
    window.addEventListener('hashchange',navigate)
    return ()=>window.removeEventListener('hashchange',navigate)
  },[])
  useEffect(()=>{
    let disposed=false,timer:ReturnType<typeof setTimeout>
    async function load(){
      try{
        const state=await api<Home>('home')
        if(disposed)return
        if(!Array.isArray(state.manuscripts)||!state.ageHints||!state.textProviders||!state.jobs||!state.styles||!state.audiences)throw Error('请在绘制完成后重启本机服务，让新版界面生效。')
        setHome(state)
        discover(state)
        setError('')
        if(state.jobs.length||state.tests?.length||state.manuscripts.some(inProgress)||state.designs?.some(designing))timer=setTimeout(load,2200)
      }catch(e){if(!disposed){setError(reason(e));timer=setTimeout(load,5000)}}
    }
    function wake(){if(document.visibilityState==='visible')refresh(n=>n+1)}
    document.addEventListener('visibilitychange',wake)
    load()
    return ()=>{disposed=true;clearTimeout(timer);document.removeEventListener('visibilitychange',wake)}
  },[path,version,name])
  function reload(){refresh(n=>n+1)}
  const fold=collapsed?'展开侧栏':'收起侧栏'
  const bar=<>
    <a className="brand" href="#shelf" aria-label="返回我的书架"><img src="/logo.svg" alt=""/></a>
    <Menu mode={mobile?'horizontal':'inline'} inlineIndent={16} selectedKeys={[section.key]}
      items={menu} onClick={({key})=>{location.hash=key}} disabledOverflow={mobile}/>
    {home&&<Tasks data={home} refresh={reload}/>}
    {account}
    {!mobile&&<Tooltip title={fold}><Button type="text" className="fold" aria-label={fold} icon={collapsed?<MenuUnfoldOutlined/>:<MenuFoldOutlined/>}
      onClick={()=>{localStorage.setItem('fold',collapsed?'0':'1');setCollapsed(!collapsed)}}>{!collapsed&&fold}</Button></Tooltip>}
  </>
  return <Layout className="shell">
    {!mobile&&<Layout.Sider width={154} collapsed={collapsed} collapsedWidth={64} theme="light">{bar}</Layout.Sider>}
    <Layout.Content>
      {mobile&&<nav className="mobile" aria-label="主导航">{bar}</nav>}
      {reading&&<Breadcrumb className="book-path" items={[{title:'我的书架',href:'#shelf'},{title:'绘本详情'}]}/>}
      {error&&<Alert type="error" title={error} action={<Button onClick={reload}>刷新</Button>}/>}
      <PageBoundary key={name==='new'?name:path}>
        <Suspense fallback={<Spin/>}>{home?reading?<BookDetail key={id} data={home} id={id} refresh={reload} tools={bookTools?.(id,reload)}/>:
          name==='chat'?<TextAI data={home}/>:name==='new'?<CreateBook data={home} id={id} refresh={reload} history={id&&bookTools?close=>bookTools(id,reload).dialog('history',close):undefined}/>:name==='settings'?settings?.(reload)??<Services data={home} refresh={reload} kind={id==='text'?'text':'image'}/>:<Shelf data={home} refresh={reload}/>:
          !error&&<Spin className="loading"/>}</Suspense>
      </PageBoundary>
    </Layout.Content>
  </Layout>
}
