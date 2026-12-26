import {useState} from 'react'
import {Alert,App,Button,ConfigProvider,Dropdown,Modal,Select,Space} from 'antd'
import {DeleteOutlined,MoreOutlined,ReloadOutlined,SkinOutlined} from '@ant-design/icons'
import {api,reason,type Detail,type Home} from '../api'
import {TextControls,StyleSelect} from '../shared/Controls'
import {UsageInfo} from '../shared/UsageInfo'
import {textChoice,rememberText} from '../shared/catalog'
import {editionOptions} from '../shared/options'

type Props={detail:Detail;data:Home;busy:boolean;canRedraw:boolean;redraw:()=>void;refresh:()=>void}

export function Editions({detail,data,busy,canRedraw,redraw,refresh}:Props){
  const {book,editions}=detail
  const {message,modal}=App.useApp()
  const [choice,select]=useState(()=>textChoice(data,'plan'))
  const styles=data.styles.map((style,value)=>({value,label:style.split('，')[0],disabled:style===book.style}))
  const [style,setStyle]=useState(()=>styles.find(o=>!o.disabled)?.value??0)
  const [open,show]=useState(false)
  const [working,setWorking]=useState(false)
  const [error,fail]=useState('')
  const options=editionOptions(editions)
  const name=options.find(o=>o.value===book.id)?.label
  const multiple=editions.length>1
  const blocked=busy||working||!!detail.progress||detail.task?.finished===null
  const textGroup=data.textProviders.find(g=>g.id===choice.textProvider&&!g.issue&&!g.needsKey)
  async function remove(all:boolean){
    const ids=all?editions.map(e=>e.id):[book.id]
    if(!await modal.confirm({
      title:all?'删除《'+book.title+'》的全部 '+ids.length+' 个版本？':'删除《'+book.title+'》的「'+name+'」版？',
      content:'移入回收站后可以恢复，本机文件会保留。'+(!all&&multiple?'其他画风不受影响。':''),
      okText:'移入回收站',okButtonProps:{danger:true},cancelText:'取消'
    }))return
    setWorking(true)
    try{
      await api('books/trash',{id:book.id,ids})
      message.success('已移入回收站')
      location.hash='shelf'
      refresh()
    }catch(e){message.error(reason(e));setWorking(false)}
  }
  async function restyle(){
    if(!choice.textModel||!textGroup||working)return
    setWorking(true)
    fail('')
    try{
      rememberText('plan',choice)
      const {id}=await api<{id:string}>('books/restyle',{id:book.id,style,...choice})
      message.success('新版草稿已保存，请检查提示词后再绘制。')
      show(false)
      if(location.hash==='#book/'+book.id)location.hash='book/'+id
      refresh()
    }catch(e){fail(reason(e))}
    finally{setWorking(false)}
  }
  return <>
    <div className="row editions">
      {multiple?<Select aria-label="切换画风版本" options={options} value={book.id} disabled={working}
        onChange={id=>{location.hash='book/'+id}}/>:<strong>插画版本</strong>}
      <Space wrap>
        <Button icon={<SkinOutlined/>} disabled={blocked} onClick={()=>{fail('');show(true)}}>换画风做新版</Button>
        <Dropdown trigger={['click']} disabled={blocked} menu={{items:[
          {key:'redraw',label:'整本重画',disabled:!canRedraw,icon:<ReloadOutlined/>},
          {type:'divider'},
          {key:'trash',label:multiple?'删除当前版本':'删除绘本',danger:true,icon:<DeleteOutlined/>},
          ...(multiple?[{key:'all',label:'删除全部版本',danger:true,icon:<DeleteOutlined/>}]:[])
        ],onClick:({key})=>key==='redraw'?redraw():void remove(key==='all')}}>
          <Button disabled={blocked} aria-label="管理绘本" icon={<MoreOutlined/>}>更多</Button>
        </Dropdown>
      </Space>
    </div>
    {open&&<Modal open title={'为《'+book.title+'》换画风'} width={640}
      mask={{closable:false}} closable={!working} onCancel={()=>{if(!working)show(false)}} cancelText="取消"
      okText="AI 写提示词并存为新版" onOk={restyle} okButtonProps={{disabled:!textGroup||!choice.textModel}}
      confirmLoading={working} cancelButtonProps={{disabled:working}}>
      <ConfigProvider componentDisabled={working}>
        <p className="hint">保留原版和全部 {book.pages.length} 页的文字、角色设定与分页。新版使用独立插图，不附带旧版参考图。</p>
        <StyleSelect styles={data.styles} value={style} onChange={setStyle} exclude={book.style}/>
        {data.textProviders.length?<TextControls data={data} value={choice} onChange={select}/>:<a href="#settings/text">请先配置文本模型</a>}
        <div className="hint">新版先保存为草稿，检查提示词后再决定是否绘制。
          <UsageInfo>将原文、角色设定与旧提示词发送到所选文本服务，为新画风重写提示词。</UsageInfo>
        </div>
        {error&&<Alert type="error" showIcon title={error}/>}
      </ConfigProvider>
    </Modal>}
  </>
}
