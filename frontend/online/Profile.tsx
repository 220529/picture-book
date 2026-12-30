import {useState} from 'react'
import {Alert,Button,ConfigProvider,Drawer,Tooltip} from 'antd'
import {LogoutOutlined,RightOutlined,UserOutlined} from '@ant-design/icons'
import {Account} from './Account'
import {request,type Actor,type Run} from './api'

type Props={actor:Actor;clear:()=>void;preview:boolean}

export function Profile({actor,clear,preview}:Props){
  const [open,show]=useState(false)
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  const role=actor.role==='admin'?'管理员':'创作者'
  const run:Run=async task=>{
    if(busy)return
    setBusy(true)
    setNotice('')
    try{await task()}catch(e){setNotice((e as Error).message)}finally{setBusy(false)}
  }
  return <>
    <Tooltip title={'我的账号 · '+actor.login}><Button className="profile-trigger" type="text" aria-label={'我的账号，'+actor.login} aria-haspopup="dialog"
      onClick={()=>{setNotice('');show(true)}}>
      <span className="profile-avatar"><UserOutlined/></span>
      <span className="profile-caption"><b>{actor.login}</b><span>{preview?'体验账号':role}</span></span>
      <RightOutlined className="profile-arrow"/>
    </Button></Tooltip>
    <Drawer title="我的账号" className="profile-drawer" open={open} onClose={()=>show(false)} destroyOnHidden size={420}>
      <div className="profile-summary">
        <span className="profile-avatar"><UserOutlined/></span>
        <div><h2>{actor.login}</h2><p className="hint">已登录 · {role}{preview&&' · 本机体验'}</p></div>
      </div>
      {preview&&<Alert type="warning" showIcon title="关闭体验窗口后，临时书库会清空。"/>}
      <ConfigProvider componentDisabled={busy}>
        <div className="online-account">
          {notice&&<Alert type="error" title={notice}/>}
          <Account actor={actor} admin={actor.role==='admin'} run={run} clear={clear} expanded/>
          <Button block icon={<LogoutOutlined/>} onClick={()=>run(async()=>{
            await request('logout',actor,'POST',{})
            clear()
          })}>退出登录</Button>
        </div>
      </ConfigProvider>
    </Drawer>
  </>
}
