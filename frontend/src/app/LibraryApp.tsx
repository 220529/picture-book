import {lazy,Suspense,useEffect,useState} from 'react'
import {Alert,Badge,Button,Layout,Menu,Spin} from 'antd'
import {BookOutlined,CommentOutlined,FormOutlined,MenuFoldOutlined,MenuUnfoldOutlined,SettingOutlined} from '@ant-design/icons'
import {api,reason,type Home} from '../api'
const Shelf=lazy(()=>import('../features/Shelf').then(m=>({default:m.Shelf})))
const CreateBook=lazy(()=>import('../features/CreateBook').then(m=>({default:m.CreateBook})))
const BookDetail=lazy(()=>import('../features/BookDetail').then(m=>({default:m.BookDetail})))
const Services=lazy(()=>import('../features/settings/Services').then(m=>({default:m.Services})))

const TextAI=lazy(()=>import('../features/TextAI').then(m=>({default:m.TextAI})))

const menu=[
  {key:'shelf',label:'我的书架',icon:<BookOutlined/>},
  {key:'new',label:'制作绘本',icon:<FormOutlined/>},
  {key:'chat',label:'文本 AI',icon:<CommentOutlined/>},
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
        if(!state.textProviders||!state.jobs||!state.styles||!state.audiences)throw Error('请在绘制完成后重启本机服务，让新版界面生效。')
        setHome(state)
        setError('')
        if(state.jobs.length&&name!=='book')timer=setTimeout(load,3000)
      }catch(e){if(!disposed)setError(reason(e))}
    }
    load()
    return ()=>{disposed=true;clearTimeout(timer)}
  },[path,version,name])
  function reload(){refresh(n=>n+1)}
  const fold=collapsed?'展开侧栏':'收起侧栏'
  const navigation=(mobile=false)=><Menu mode={mobile?'horizontal':'inline'} selectedKeys={[section.key]}
    items={menu} onClick={({key})=>{location.hash=key}} disabledOverflow={mobile}/>
  return <Layout className="shell">
    <Layout.Sider width={216} collapsed={collapsed} collapsedWidth={76} theme="light">
      <a className="brand" href="#shelf" aria-label="小小绘本馆"><img src="/logo.svg" alt=""/>{!collapsed&&'小小绘本馆'}</a>
      {navigation()}
      <Button type="text" className="fold" aria-label={fold} title={fold} icon={collapsed?<MenuUnfoldOutlined/>:<MenuFoldOutlined/>}
        onClick={()=>{localStorage.setItem('fold',collapsed?'0':'1');setCollapsed(!collapsed)}}>{!collapsed&&fold}</Button>
    </Layout.Sider>
    <Layout.Content>
      <div className="mobile"><img src="/logo.svg" alt="小小绘本馆"/>{navigation(true)}</div>
      {(reading||!!home?.jobs.length)&&<div className="top row">
        <strong>{reading?<><a href="#shelf">我的书架</a>　/　绘本详情</>:section.label}</strong>
        {!!home?.jobs.length&&<a href="#shelf"><Badge status="processing" text={home.jobs.length+' 本绘制中'}/></a>}
      </div>}
      {error&&<Alert type="error" title={error} action={<Button onClick={reload}>刷新</Button>}/>}
      <Suspense fallback={<Spin/>}>{home?reading?<BookDetail key={id} data={home} id={id} refresh={reload}/>:
        name==='chat'?<TextAI data={home}/>:name==='new'?<CreateBook data={home}/>:name==='settings'?<Services data={home} refresh={reload}/>:<Shelf data={home}/>:
        !error&&<Spin className="loading"/>}</Suspense>
    </Layout.Content>
  </Layout>
}
