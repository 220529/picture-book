import {useState,type ReactNode} from 'react'
import {Alert,App,Button,ConfigProvider,Dropdown,Input,Modal,Select,Space} from 'antd'
import {DeleteOutlined,MoreOutlined,ReloadOutlined,SkinOutlined,CopyOutlined,PictureOutlined} from '@ant-design/icons'
import {api,reason,type Detail,type Home} from '../api'
import {Field,TextControls,StyleSelect} from '../shared/Controls'
import {UsageInfo} from '../shared/UsageInfo'
import {textChoice,rememberText,newDrawing} from '../shared/catalog'
import {SettingEditor} from './SettingEditor'
import {draft,rememberDraft} from './draft'
import {frameFor} from '../../../shared/bookFormat'
import {forgetEdition} from '../shared/reading'
import {editionOptions} from '../shared/options'

type Props={controls:ReactNode;detail:Detail;data:Home;busy:boolean;canRedraw:boolean;redraw:()=>void;refresh:()=>void}

export function Editions({controls,detail,data,busy,canRedraw,redraw,refresh}:Props){
  const {book,editions}=detail
  const {message,modal}=App.useApp()
  const [choice,select]=useState(()=>textChoice(data,'plan'))
  const styles=data.styles.map((style,value)=>({value,label:style.split('，')[0],disabled:style===book.style}))
  const [style,setStyle]=useState(()=>styles.find(o=>!o.disabled)?.value??0)
  const [setting,adjust]=useState(false)
  const [open,show]=useState<'style'|'design'>()
  const [design,describe]=useState('')
  const fresh=open==='design'
  const [working,setWorking]=useState(false)
  const [error,fail]=useState('')
  const options=editionOptions(editions)
  const name=options.find(o=>o.value===book.id)?.label
  const multiple=editions.length>1
  const blocked=busy||working||!!detail.progress||detail.task?.finished===null
  const textGroup=data.textProviders.find(g=>g.id===choice.textProvider&&!g.issue&&!g.needsKey)
  async function repaginate(original=false){
    if((draft.text.story||draft.text.title)&&!await modal.confirm({
      title:'替换制作页尚未提交的草稿？',content:'将《'+book.title+'》的全文复制到制作页。书架中的绘本和已提交的书稿都会保留。',
      okText:'复制全文',cancelText:'取消'
    }))return
    delete draft.original
    draft.text={title:book.title,story:original&&book.original?book.original:book.pages.map(p=>p.text).join(''),audience:book.audience,
      cast:book.cast,layout:book.layout,style:Math.max(0,data.styles.indexOf(book.style))}
    const choice=newDrawing(data,detail.drawing)
    draft.choice=book.format?{...choice,format:book.format,size:detail.drawing?.size??frameFor(book.format)}:choice
    delete draft.submission
    delete draft.plan
    rememberDraft()
    location.hash='new'
  }
  async function remove(all:boolean){
    const ids=all?editions.map(e=>e.id):[book.id]
    if(!await modal.confirm({
      title:all?'删除《'+book.title+'》的全部 '+ids.length+' 个版本？':'删除《'+book.title+'》的「'+name+'」版？',
      content:'绘本文件将移入系统废纸篓，应用内无法恢复。'+(!all&&multiple?'其他画风不受影响。':''),
      okText:'移入废纸篓',autoFocusButton:'cancel',okButtonProps:{danger:true},cancelText:'取消'
    }))return
    setWorking(true)
    try{
      await api('books/remove',{id:book.id,ids})
      const story=data.shelf.find(row=>row.id===book.id)?.storyId??book.id
      for(const id of ids)forgetEdition(story,id)
      message.success('已移入系统废纸篓')
      location.hash='shelf'
      refresh()
    }catch(e){message.error(reason(e));setWorking(false)}
  }
  async function restyle(){
    if(!choice.textModel||!textGroup||working||!open)return
    setWorking(true)
    fail('')
    try{
      rememberText('plan',choice)
      const {id}=await api<{id:string}>('books/restyle',{id:book.id,...(fresh?{design:design.trim()}:{style}),...choice})
      message.success('新版草稿已保存，请检查提示词后再绘制。')
      show(undefined)
      if(location.hash==='#book/'+book.id)location.hash='book/'+id
      refresh()
    }catch(e){fail(reason(e))}
    finally{setWorking(false)}
  }
  return <>
    <div className="row editions">
      {multiple?<Select aria-label="切换画风版本" options={options} value={book.id} disabled={working}
        onChange={id=>{location.hash='book/'+id}}/>:<strong>书页管理</strong>}
      <Space wrap>
        {controls}
        <Button icon={<SkinOutlined/>} disabled={blocked} onClick={()=>{fail('');show('style')}}>换画风做新版</Button>
        <Dropdown trigger={['click']} disabled={blocked} menu={{items:[
          {key:'setting',label:'统一画面设定',icon:<SkinOutlined/>},
          {key:'design',label:'重新设计插画',icon:<PictureOutlined/>},
          {key:'copy',label:book.original?'复制共读稿重新分镜':'复制全文重新分镜',icon:<CopyOutlined/>},
          ...(book.original?[{key:'original',label:'复制原文重新分镜',icon:<CopyOutlined/>}]:[]),
          {key:'redraw',label:'整本重画',disabled:!canRedraw,icon:<ReloadOutlined/>},
          {type:'divider'},
          {key:'remove',label:multiple?'删除当前版本':'删除绘本',danger:true,icon:<DeleteOutlined/>},
          ...(multiple?[{key:'all',label:'删除全部版本',danger:true,icon:<DeleteOutlined/>}]:[])
        ],onClick:({key})=>{
          if(key==='copy'||key==='original')void repaginate(key==='original')
          else if(key==='setting')adjust(true)
          else if(key==='design'){fail('');show('design')}
          else if(key==='redraw')redraw()
          else if(key==='remove'||key==='all')void remove(key==='all')
        }}}>
          <Button disabled={blocked} aria-label="管理绘本" icon={<MoreOutlined/>}>更多</Button>
        </Dropdown>
      </Space>
    </div>
    {setting&&<SettingEditor book={book} close={()=>adjust(false)} saveSetting={async value=>{
      await api('books/setting',{id:book.id,setting:value,before:book.setting})
      adjust(false)
      message.success('全书提示词已更新，已有插画已保留。')
      refresh()
    }}/>}
    {open&&<Modal open title={'为《'+book.title+'》'+(fresh?'重新设计插画':'换画风')} width={640}
      mask={{closable:false}} closable={!working} onCancel={()=>{if(!working)show(undefined)}} cancelText="取消"
      okText="AI 写提示词并存为新版" onOk={restyle} okButtonProps={{disabled:!textGroup||!choice.textModel}}
      confirmLoading={working} cancelButtonProps={{disabled:working}}>
      <ConfigProvider componentDisabled={working}>
        {fresh?<>
          <p style={{marginBottom:14}}>保留原书。新版沿用 {book.pages.length} 幅画的分页、正文与画风，重新设计角色和场景。</p>
          <Field label="画面要求（选填）" hint="故事背景不明确时，默认采用国内孩子熟悉的形象和环境。有鲜明文化背景的故事会沿用原作风格。">
            <Input.TextArea aria-label="画面要求" autoSize={{minRows:2,maxRows:5}} maxLength={500} value={design} onChange={e=>describe(e.target.value)}
              placeholder="例如，主角是白色小兔。用蜿蜒的小路衬托远处的目标。"/>
          </Field>
        </>:<>
          <p className="hint">保留原版和全部 {book.pages.length} 页的文字、角色设定与分页。新版使用独立插图，不附带旧版参考图。</p>
          <StyleSelect styles={data.styles} value={style} onChange={setStyle} exclude={book.style}/>
        </>}
        {data.textProviders.length?<TextControls data={data} value={choice} onChange={select}/>:<a href="#settings/text">请先配置文本模型</a>}
        <div className="hint">新版先保存为草稿，检查提示词后再决定是否绘制。
          <UsageInfo>{fresh?'把书名、逐页正文和画面要求发送给所选文本服务。旧角色表、旧提示词和图片不会发送。':'将原文、角色设定与旧提示词发送到所选文本服务，为新画风重写提示词。'}</UsageInfo>
        </div>
        {error&&<Alert type="error" showIcon title={error}/>}
      </ConfigProvider>
    </Modal>}
  </>
}
