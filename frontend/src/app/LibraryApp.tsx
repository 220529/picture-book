import {lazy,Suspense,useEffect,useState} from 'react'
import {Alert,Button,Layout,Menu,Spin} from 'antd'
import {BookOutlined,CommentOutlined,FormOutlined,MenuFoldOutlined,MenuUnfoldOutlined,SettingOutlined} from '@ant-design/icons'
import {Tasks,inProgress} from '../features/Tasks'
import {discover} from '../shared/catalog'
import {api,reason,type Home} from '../api'
const Shelf=lazy(()=>import('../features/Shelf').then(m=>({default:m.Shelf})))
const CreateBook=lazy(()=>import('../features/CreateBook').then(m=>({default:m.CreateBook})))
const BookDetail=lazy(()=>import('../features/BookDetail').then(m=>({default:m.BookDetail})))
const Services=lazy(()=>import('../features/settings/Services').then(m=>({default:m.Services})))

const TextAI=lazy(()=>import('../features/TextAI').then(m=>({default:m.TextAI})))

const menu=[
  {key:'shelf',label:'我的书架',icon:<BookOutlined/>},
  {key:'chat',label:'文本 AI',icon:<CommentOutlined/>},
  {key:'new',label:'制作绘本',icon:<FormOutlined/>},
  {key:'settings',label:'模型设置',icon:<SettingOutlined/>}
]
const route=()=>location.hash.slice(1)||'shelf'
export function LibraryApp(){
  const [path,setPath]=useState(route)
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
        if(!Array.isArray(state.manuscripts)||!Array.isArray(state.trash)||!state.ageHints||!state.textProviders||!state.jobs||!state.styles||!state.audiences)throw Error('请在绘制完成后重启本机服务，让新版界面生效。')
        setHome(state)
        discover(state)
        setError('')
        if(state.jobs.length||state.tests?.length||state.manuscripts.some(inProgress))timer=setTimeout(load,2200)
      }catch(e){if(!disposed){setError(reason(e));timer=setTimeout(load,5000)}}
    }
    function wake(){if(document.visibilityState==='visible')refresh(n=>n+1)}
    document.addEventListener('visibilitychange',wake)
    load()
    return ()=>{disposed=true;clearTimeout(timer);document.removeEventListener('visibilitychange',wake)}
  },[path,version,name])
  function reload(){refresh(n=>n+1)}
  const fold=collapsed?'展开侧栏':'收起侧栏'
  const navigation=(mobile=false)=><Menu mode={mobile?'horizontal':'inline'} selectedKeys={[section.key]}
    items={menu} onClick={({key})=>{location.hash=key}} disabledOverflow={mobile}/>
  return <Layout className="shell">
    <Layout.Sider width={168} collapsed={collapsed} collapsedWidth={64} theme="light">
      <a className="brand" href="#shelf" aria-label="返回我的书架"><img src="/logo.svg" alt=""/></a>
      {navigation()}
      <Button type="text" className="fold" aria-label={fold} title={fold} icon={collapsed?<MenuUnfoldOutlined/>:<MenuFoldOutlined/>}
        onClick={()=>{localStorage.setItem('fold',collapsed?'0':'1');setCollapsed(!collapsed)}}>{!collapsed&&fold}</Button>
    </Layout.Sider>
    <Layout.Content>
      <div className="mobile"><img src="/logo.svg" alt="小小绘本馆"/>{navigation(true)}</div>
      {home&&<div className="top row">
        {reading&&<strong><a href="#shelf">我的书架</a>　/　绘本详情</strong>}
        <Tasks data={home} refresh={reload}/>
      </div>}
      {error&&<Alert type="error" title={error} action={<Button onClick={reload}>刷新</Button>}/>}
      <Suspense fallback={<Spin/>}>{home?reading?<BookDetail key={id} data={home} id={id} refresh={reload}/>:
        name==='chat'?<TextAI data={home}/>:name==='new'?<CreateBook key={path} data={home} id={id} refresh={reload}/>:name==='settings'?<Services data={home} refresh={reload} kind={id==='text'?'text':'image'}/>:<Shelf data={home} refresh={reload}/>:
        !error&&<Spin className="loading"/>}</Suspense>
    </Layout.Content>
  </Layout>
}
