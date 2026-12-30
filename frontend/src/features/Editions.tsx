import {useEffect,useState,type ReactNode} from 'react'
import {Alert,App,Button,ConfigProvider,Dropdown,Input,Modal,Select,Space,Spin,type MenuProps} from 'antd'
import {DeleteOutlined,MoreOutlined,ReloadOutlined,SkinOutlined,CopyOutlined,PictureOutlined} from '@ant-design/icons'
import {api,isOnline,reason,type Detail,type Home} from '../api'
import {Field,TextControls,StyleSelect} from '../shared/Controls'
import {UsageInfo} from '../shared/UsageInfo'
import {textChoice,rememberText,newDrawing} from '../shared/catalog'
import {SettingEditor} from './SettingEditor'
import {draft,rememberDraft} from './draft'
import {frameFor} from '../../../shared/bookFormat'
import {forgetEdition} from '../shared/reading'
import {drawIssue,editionOptions} from '../shared/options'
import {designing} from './bookTasks'
import {DesignStatus} from './TaskStatus'

type Props={controls:ReactNode;extra?:MenuProps['items'];detail:Detail;useScenes?:string;data:Home;busy:boolean;canRedraw:boolean;redraw:()=>void;refresh:()=>void}

export function Editions({controls,extra,detail,data,busy,useScenes,canRedraw,redraw,refresh}:Props){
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
  const [drawingNow,drawNow]=useState(false)
  const [submitted,track]=useState<string>()
  const [modelOpen,expandModel]=useState(false)
  const [error,fail]=useState('')
  const options=editionOptions(editions)
  const name=options.find(o=>o.value===book.id)?.label
  const multiple=editions.length>1
  const task=data.designs?.find(t=>t.source===book.id)
  const running=task&&designing(task)
  const blocked=busy||working||!!running||!!detail.progress||detail.task?.finished===null
  // 只跟随本页刚提交的任务。离开后不跳转，更不能在阅读中途换书。
  useEffect(()=>{
    if(!submitted||task?.id!==submitted||designing(task))return
    track(undefined)
    if(task.result&&location.hash==='#book/'+book.id&&!document.querySelector('[role=dialog]'))location.hash='book/'+task.result
  },[submitted,task,book.id])
  const textGroup=data.textProviders.find(g=>g.id===choice.textProvider&&!g.issue&&!g.needsKey)
  const canDesign=!!textGroup&&!!choice.textModel.trim()
  const drawing=detail.drawing
  const images=data.imageProviders.find(g=>g.id===drawing?.provider)
  const canDraw=drawing&&images&&!drawIssue(images,drawing,data.drawLimits.max)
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
      content:(isOnline()?'将永久删除绘本及其专属文件，无法恢复。':'绘本文件将移入系统废纸篓，应用内无法恢复。')+(!all&&multiple?'其他画风不受影响。':''),
      okText:isOnline()?'永久删除':'移入废纸篓',focusable:{autoFocusButton:'cancel'},okButtonProps:{danger:true},cancelText:'取消'
    }))return
    setWorking(true)
    try{
      await api('books/remove',{id:book.id,ids})
      const story=data.shelf.find(row=>row.id===book.id)?.storyId??book.id
      for(const id of ids)forgetEdition(story,id)
      message.success(isOnline()?'已删除，正在清理文件':'已移入系统废纸篓')
      location.hash='shelf'
      refresh()
    }catch(e){message.error(reason(e));setWorking(false)}
  }
  async function restyle(draw:boolean){
    if(!canDesign||blocked||!open||draw&&!canDraw)return
    drawNow(draw)
    setWorking(true)
    fail('')
    try{
      rememberText('plan',choice)
      const render=draw&&drawing?{count:book.pages.length,latest:editions.at(-1)?.id,useScenes,
        provider:drawing.provider,model:drawing.model,size:drawing.size,quality:drawing.quality}:undefined
      const {id}=await api<{id:string}>('books/start-design',{
        id:book.id,request:crypto.randomUUID(),latest:editions.at(-1)?.id,
        ...(fresh?{design:design.trim()}:{style}),...choice,render})
      if(isOnline()){
        if(location.hash==='#book/'+book.id)location.hash='book/'+id
        show(undefined)
        return
      }
      track(id)
      message.success('已提交插画设计，可在创作任务中查看进度。')
      show(undefined)
    }catch(e){
      if(e instanceof TypeError){
        show(undefined)
        message.warning('未收到本机服务的回执，请先查看创作任务，避免重复提交。')
      }else fail(reason(e))
    }finally{setWorking(false);refresh()}
  }
  return <>
    <div className="row editions">
      {multiple?<Select aria-label="切换画风版本" options={options} value={book.id} disabled={working}
        onChange={id=>{location.hash='book/'+id}}/>:<strong>书页管理</strong>}
      <Space wrap size={6}>
        {controls}
        <Button icon={<SkinOutlined/>} disabled={blocked} onClick={()=>{fail('');show('style')}}>换画风另做一本</Button>
        <Dropdown styles={{root:{zIndex:990,display:open?'none':undefined}}} trigger={['click']} disabled={blocked}
          menu={{style:{maxHeight:'75dvh',overflowY:'auto'},items:[
          ...(extra??[]),
          {key:'setting',label:'统一画面设定',icon:<SkinOutlined aria-hidden="true"/>},
          {key:'design',label:'重新设计插画',icon:<PictureOutlined aria-hidden="true"/>},
          {key:'copy',label:book.original?'复制共读稿重新分镜':'复制全文重新分镜',icon:<CopyOutlined aria-hidden="true"/>},
          ...(book.original?[{key:'original',label:'复制原文重新分镜',icon:<CopyOutlined aria-hidden="true"/>}]:[]),
          {key:'redraw',label:'整本重画',disabled:!canRedraw,icon:<ReloadOutlined aria-hidden="true"/>},
          {type:'divider'},
          {key:'remove',label:multiple?'删除当前版本':'删除绘本',danger:true,icon:<DeleteOutlined aria-hidden="true"/>},
          ...(multiple?[{key:'all',label:'删除全部版本',danger:true,icon:<DeleteOutlined aria-hidden="true"/>}]:[])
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
    {task&&running&&<Alert type="info" showIcon title={<DesignStatus task={task}/>}
      description={(task.draw?'完成后会自动绘制 '+book.pages.length+' 幅插画。':'完成后会保存为绘本草稿，不会自动绘制。')+'可以离开本页，请保持本机服务运行。'}/>}
    {task?.error&&<Alert type="warning" showIcon title="插画设计未完成，绘本已保留" description={task.error}
      action={<Button size="small" onClick={async()=>{
        try{await api('books/dismiss-design',{id:task.id});refresh()}catch(e){message.error(reason(e))}
      }}>知道了</Button>}/>}
    {setting&&<SettingEditor book={book} close={()=>adjust(false)} saveSetting={async value=>{
      await api('books/setting',{id:book.id,setting:value,before:book.setting})
      adjust(false)
      message.success('全书提示词已更新，已有插画已保留。')
      refresh()
    }}/>}
    {open&&<Modal open title={'为《'+book.title+'》'+(fresh?'重新设计插画':'换画风')} width={640}
      mask={{closable:false}} closable={!working} onCancel={()=>{if(!working)show(undefined)}}
      footer={<Space wrap>
        <Button disabled={working} onClick={()=>show(undefined)}>取消</Button>
        <Button type={canDraw?'default':'primary'} disabled={!canDesign||working} loading={working&&!drawingNow}
          onClick={()=>restyle(false)}>只存草稿</Button>
        {canDraw&&<Button type="primary" disabled={!canDesign||working} loading={working&&drawingNow}
          onClick={()=>restyle(true)}>设计并绘制 {book.pages.length} 幅</Button>}
      </Space>}>
      <ConfigProvider componentDisabled={working}>
        {fresh?<>
          <p style={{marginBottom:14}}>沿用 {book.pages.length} 幅画的分页、正文与画风，重新设计角色和场景。完成后另存一本，当前绘本保留。</p>
          <Field label="画面要求（选填）">
            <Input.TextArea aria-label="画面要求" autoSize={{minRows:2,maxRows:5}} maxLength={500} value={design} onChange={e=>describe(e.target.value)}
              placeholder="留空即可自动设计。也可以写下偏好，例如主角戴一顶蓝帽子。"/>
          </Field>
        </>:<>
          <p className="hint">沿用全部 {book.pages.length} 页的文字、角色设定与分页，不带入参考图。完成后另存一本，当前绘本保留。</p>
          <StyleSelect styles={data.styles} value={style} onChange={setStyle} exclude={book.style}/>
        </>}
        {data.textProviders.some(g=>g.model&&!g.issue&&!g.needsKey)?<details className="model-details" open={modelOpen||!canDesign} onToggle={e=>expandModel(e.currentTarget.open)}>
          <summary>文本服务设置{textGroup&&' · '+textGroup.name}</summary>
          <TextControls data={data} value={choice} onChange={select}/>
        </details>:<a href="#settings/text">请先配置可用的文本服务</a>}
        <div className="hint">
          {canDraw?'两种方式都会调用文本服务。选择绘制还会用「'+images.name+'」的 '+drawing.model+' 生成插画，可能产生费用。':
            '本书还没有可用的绘图设置。可先用文本服务生成草稿，可能产生费用。'}
          {canDraw&&useScenes&&'将自动参考本次绘制中同一视角的插画。'}
          <UsageInfo>{fresh?'把书名、逐页正文和画面要求发送给所选文本服务。旧角色表、旧提示词和图片不会发送。':'将原文、角色设定与旧提示词发送到所选文本服务，为新画风重写提示词。'}</UsageInfo>
        </div>
        {working&&<Space role="status"><Spin size="small"/>正在提交…</Space>}
        {error&&<Alert type="error" showIcon title={error}/>}
      </ConfigProvider>
    </Modal>}
  </>
}
