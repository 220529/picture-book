import {useEffect,useRef,useState} from 'react'
import {Alert,App,Button,Card,Progress,Space,Spin,Tag,Checkbox,Popover,Descriptions,Modal,Typography,Dropdown} from 'antd'
import {DownOutlined,InfoCircleOutlined,SettingOutlined,PauseCircleOutlined,PictureOutlined,RedoOutlined,FormOutlined,CopyOutlined,BookOutlined} from '@ant-design/icons'
import {api,reason,isOnline,imageUrl,type Home,type Detail,type Drawing,type Page,type ImageInfo} from '../api'
import {ReadButton} from './ReadButton'
import {Pages,PromptInfo} from '../shared/Pages'
import {PurposeTag} from '../shared/PurposeTag'
import {StoryExport} from './StoryExport'
import {Editions} from './Editions'
import {PageEditor} from './PageEditor'
import {IllustrationReview} from './IllustrationReview'
import {designing,retryPlan} from './bookTasks'
import {DrawingStatus} from './TaskStatus'
import {formatDuration} from '../shared/elapsed'
import {TransferStatus} from '../shared/TrialStatus'
import {initialDrawing,drawIssue} from '../shared/options'
import {UsageInfo} from '../shared/UsageInfo'
import {DrawingControls} from '../shared/Controls'
import {Picture} from '../shared/Picture'
import {SceneReference,useSceneChoice,type SceneChange} from '../shared/SceneReference'
import {saveSceneChoice} from '../shared/scenePreference'
import {sceneKey} from '../../../shared/scene'

function Info({info,url}:{info:ImageInfo;url:string}){
  const [dimensions,set]=useState('')
  function measure(open:boolean){
    if(!open||dimensions)return
    const img=new Image()
    img.onerror=()=>set('图片无法读取')
    img.onload=()=>set(img.naturalWidth+' × '+img.naturalHeight)
    img.src=url
  }
  return <Popover onOpenChange={measure} content={
    <Descriptions size="small" column={1}
      style={{width:'min(320px, calc(100vw - 56px))',maxHeight:'max(120px, calc(50dvh - 52px))',overflowY:'auto'}}
      styles={{label:{whiteSpace:'nowrap',flexShrink:0},content:{minWidth:0,overflowWrap:'anywhere'}}}
      items={'reading' in info?[
        ...(info.sent?[{key:'sent',label:'请求时间',children:new Date(info.sent).toLocaleString('zh-CN')}]:[]),
        ...(info.model?[{key:'model',label:'请求模型',children:info.model}]:[]),
        {key:'pixels',label:'阅读图尺寸',children:dimensions||'读取中'},
        {key:'bytes',label:'阅读图大小',children:info.bytes?(info.bytes/1024).toFixed(1)+' KB':'未知'},
        ...(info.originalBytes?[{key:'original',label:'原图大小',children:(info.originalBytes/1024).toFixed(1)+' KB'}]:[])
      ]:[
      {key:'time',label:'生成时间',children:new Date(info.finished).toLocaleString('zh-CN')},
      {key:'provider',label:'服务地址',children:info.origin},
      {key:'model',label:'请求模型',children:info.model},
      {key:'size',label:'请求画幅',children:info.size&&info.size!=='auto'?info.size.replace('x',' × '):'服务默认'},
      {key:'quality',label:'请求画质',children:info.quality&&info.quality!=='auto'?info.quality:'服务默认'},
      {key:'pixels',label:'实际尺寸',children:dimensions||'读取中'},
      {key:'bytes',label:'文件大小',children:info.bytes?(info.bytes/1024).toFixed(1)+' KB':'未知'},
      {key:'elapsed',label:'本次耗时',children:formatDuration((info.finished-info.started)/1000,1)},
      {key:'count',label:'已重画',children:(info.versions-1)+' 次'}
    ]}/>}>
      <Button size="small" type="text" aria-label="查看生成信息" icon={<InfoCircleOutlined/>}/>
  </Popover>
}

export type BookAction='history'|'edit'|'sample'|'copy'
export type BookTools={dialog:(action:BookAction,close:()=>void)=>React.ReactNode;offline:React.ReactNode}

export function BookDetail({data,id,refresh,tools}:{data:Home;id:string;refresh:()=>void;tools?:BookTools}){
  const [action,openTool]=useState<BookAction>()
  const {message,modal}=App.useApp()
  const [detail,setDetail]=useState<Detail>()
  const [drawing,setDrawing]=useState<Drawing>()
  const [error,setError]=useState('')
  const [refreshId,reload]=useState(0)
  const [editing,edit]=useState<Page & {suggestion?:string}>()
  const [useRefImage,setUseRefImage]=useState(true)
  const useScenes=useSceneChoice(data.imageProviders.find(g=>g.id===drawing?.provider),drawing?.model)
  const [busy,setBusy]=useState(false)
  const [settings,configure]=useState<{drawing:Drawing;reference:boolean;scenes?:SceneChange}>()
  const wasRunning=useRef(false)
  useEffect(()=>{
    let disposed=false,timer:ReturnType<typeof setTimeout>
    async function load(){
      try{
        const result=await api<Detail>('book/'+id)
        if(disposed)return
        if(!Array.isArray(result.reviews)||!Array.isArray(result.editions))throw Error('请在任务结束后重启本机服务，加载绘制记录。')
        setDetail(result)
        setError('')
        setDrawing(old=>old??initialDrawing(data,result.drawing))
        if(result.progress)timer=setTimeout(load,2000)
        else if(wasRunning.current||data.jobs.some(j=>j.id===id))refresh()
        wasRunning.current=!!result.progress
      }catch(e){
        if(disposed)return
        setError(reason(e))
        if(wasRunning.current)timer=setTimeout(load,3000)
      }
    }
    load()
    return ()=>{disposed=true;clearTimeout(timer)}
  },[id,refreshId,data])
  if(error)return <Alert type="error" title={error} action={<Button onClick={()=>reload(i=>i+1)}>重试</Button>}/>
  if(!detail||!drawing)return <Spin/>
  const {book,progress,task,exportPending}=detail
  const useReference=useRefImage&&detail.hasReference
  const reviews=new Map(detail.reviews.map(r=>[r.num,r]))
  const {missing:left,retryPages,retryReviews,replace,failed,draft,label}=retryPlan(detail)
  const ready=book.pages.length-left
  const waiting=task?.pages.filter(p=>p.state==='queued')??[]
  const redraw=waiting.length===1&&book.pages.find(p=>p.num===waiting[0].num&&p.image)
  const interrupted=task?.state==='interrupted'?'上次绘制中断':task?.state==='stopped'?'上次绘制已停止':task?.state==='failed'?'上次绘制遇到错误':''
  const group=data.imageProviders.find(g=>g.id===(progress?.providerId??drawing.provider))
  const active=new Map(progress?.active.map(p=>[p.num,p]))
  const needsRestart=!progress&&task?.finished===null
  const designActive=data.designs?.some(d=>d.source===id&&designing(d))
  const disabled=!!progress||busy||!data.imageProviders.length||exportPending||needsRestart
  async function saveSettings(){
    if(!settings||busy)return
    const value=settings.drawing
    const service=data.imageProviders.find(p=>p.id===value.provider)
    const issue=drawIssue(service,value,data.drawLimits.max)
    if(issue){message.error(issue);return}
    setBusy(true)
    try{
      await api('drawing',{id,...value})
      setDrawing(value)
      setUseRefImage(settings.reference)
      const change=settings.scenes
      if(change&&change.key===sceneKey(service?.sceneScope,value.model)&&!saveSceneChoice(change.key,change.enabled)){
        message.error('浏览器未能保存，参考设置没有改变。')
        return
      }
      configure(undefined)
      message.success('绘图设置已更新')
      refresh()
    }catch(e){message.error(reason(e))}finally{setBusy(false)}
  }
  async function run(action:'draw'|'stop'|'keep'|'export',page?:number,redrawAll=false,previousImage?:string){
    if(!drawing||busy)return
    const reviewJob=page?reviews.get(page)?.job:undefined
    const batch=!page&&!redrawAll&&failed
    let submitted=false
    try{
      if(action==='draw'){
        const issue=drawIssue(data.imageProviders.find(p=>p.id===drawing.provider),drawing,data.drawLimits.max)
        if(issue)throw Error(issue)
        if(redrawAll&&!await modal.confirm({title:'重画《'+book.title+'》全部 '+book.pages.length+' 页？',
          content:'成功的页面将逐页替换，失败页保留原图。',okText:'确认整本重画',cancelText:'取消'}))return
        if((reviewJob||batch)&&!await modal.confirm({title:batch?'重试 '+retryPages.length+' 幅插画？':'重新发送第 '+page+' 页？',
          content:<>
            {batch&&<p>补齐 {left} 幅缺图。{replace.length?'重画第 '+replace.join('、')+' 幅，成功后才替换原图。':''}每幅只请求一次，可能产生费用。</p>}
            {(reviewJob||retryReviews)&&<Alert showIcon type="warning" title={<>第 {batch?retryReviews?.map(r=>r.num).join('、'):page} 幅上次请求结果不明，重新发送可能重复计费。</>}/>}
          </>,
          okText:'确认重试',cancelText:'取消'}))return
      }
      if(action==='stop'&&!await modal.confirm({title:'停止这本书的绘制？',content:'其他绘本不受影响，已发出的请求可能仍在处理。',okText:'停止本书',cancelText:'继续绘制'}))return
      if(action==='keep'&&!await modal.confirm({title:'保留第 '+page+' 页原图？',content:'关闭这条提醒，不再发送请求。',okText:'保留原图',cancelText:'取消'}))return
      setBusy(true)
      submitted=true
      await api(action,action==='draw'?{id,page,reviewJob,...(batch&&{retryPages,retryReviews}),...(previousImage?{previousImage}:{useReference,useScenes}),redrawAll,count:book.pages.length,after:task?.id??0,...drawing}:{id,page,reviewJob})
    }catch(e){message.error(reason(e))}finally{
      setBusy(false)
      if(submitted){
        reload(i=>i+1)
        refresh()
      }
    }
  }
  return <>
    <div className="row heading book-heading"><div><h1>{book.title}</h1><p><PurposeTag format={book.format} size={detail.imageDetails.find(p=>p.num===1)?.size??drawing.size}/> {book.style.split('，')[0]} · {data.audiences[book.audience]} · {book.format?.spread&&book.pages.length*2+' 页正文 · '}{draft?'草稿 · '+book.pages.length+' 幅待绘制':ready+' / '+book.pages.length+(book.format?.spread?' 幅跨页':' 页')+'已配图'}<span className="book-created"> · {new Date(book.created).toLocaleDateString('zh-CN')}</span></p></div>
      <Space wrap>
        {!left&&<StoryExport book={book} offline={tools?.offline} size={detail.imageDetails.find(p=>p.num===1)?.size??drawing.size} disabled={busy||!!progress||needsRestart||!!reviews.size}/>}
        {ready>0&&!isOnline()&&<IllustrationReview key={id} book={book} providers={data.textProviders} disabled={!!progress||busy||needsRestart||!!designActive}
          edit={(page,suggestion)=>edit({...page,suggestion})}/>}
        <ReadButton id={id} storyId={data.shelf.find(b=>b.id===id)?.storyId??id} primary={!left} label={left?'预览绘本':'开始阅读'}/>
      </Space></div>
    <Card className="book-tools" size="small">
      {settings&&<Modal open title="绘图设置" width={600} onCancel={()=>configure(undefined)} mask={{closable:false}}
        okText="保存设置" onOk={saveSettings} confirmLoading={busy} okButtonProps={{disabled:!!progress||!data.imageProviders.length}}>
        <DrawingControls data={data} count={retryPages.length||book.pages.length} value={{...settings.drawing,format:book.format}} onChange={value=>configure({...settings,drawing:value})}/>
        {detail.hasReference&&<Checkbox checked={settings.reference} onChange={e=>configure({...settings,reference:e.target.checked})}>本次打开期间，绘制时附上角色参考图</Checkbox>}
        <SceneReference service={data.imageProviders.find(g=>g.id===settings.drawing.provider)} model={settings.drawing.model}
          edit={settings.scenes} change={scenes=>configure({...settings,scenes})} disabled={busy||needsRestart}/>
      </Modal>}
      <Editions data={data} detail={detail} busy={busy} refresh={refresh} useScenes={useScenes}
        extra={tools?[
          {key:'edit-pages',label:'编辑分镜',icon:<FormOutlined aria-hidden="true"/>,disabled:!!reviews.size,onClick:()=>openTool('edit')},
          {key:'history',label:'版本与生成记录',icon:<BookOutlined aria-hidden="true"/>,onClick:()=>openTool('history')},
          {key:'copy-art',label:'复制插画',icon:<CopyOutlined aria-hidden="true"/>,disabled:!ready,onClick:()=>openTool('copy')},
          {key:'sample',label:'样品设置',icon:<BookOutlined aria-hidden="true"/>,disabled:!!left||!!reviews.size,onClick:()=>openTool('sample')},
          {type:'divider'}
        ]:undefined}
        controls={!progress&&<>
          <Button icon={<SettingOutlined/>} disabled={busy||needsRestart} onClick={()=>configure({drawing,reference:useRefImage})}>绘图设置</Button>
          {!!retryPages.length&&<Button type="primary" icon={failed?<RedoOutlined/>:<PictureOutlined/>} loading={busy} disabled={disabled} onClick={()=>run('draw')}>{label}</Button>}
          <UsageInfo>绘制和重画会将对应页面的提示词{useReference||useScenes?'及可用的参考图':''}交给「{group?.name??'所选图片服务'}」的 {drawing.model}。
            {useScenes&&'将自动参考本书同一视角的插画。'}</UsageInfo>
        </>}
        canRedraw={!disabled&&ready>0&&!reviews.size} redraw={()=>run('draw',undefined,true)}/>
      {!progress&&!data.imageProviders.length&&!!retryPages.length&&<Alert type="info" showIcon title="绘制前请先添加图片服务。"
        action={<Button size="small" href="#settings">配置图片服务</Button>}/>}
      {needsRestart&&<Alert type="error" showIcon title="上次绘制未能写入书库，请检查本地存储并重启服务。恢复前请勿重画。"/>}
      {exportPending&&<Alert type="warning" showIcon title="离线文件尚未更新，请检查本机目录和可用空间。"
        action={<Button disabled={!!progress||busy} onClick={()=>run('export')}>重新导出</Button>}/>}
      {!progress&&!!reviews.size&&<Alert type="warning" showIcon
        title={<>第 {[...reviews.keys()].join('、')} 页的请求结果不明</>}
        description="重发可能重复计费。一键重试会补齐缺图并重试失败的重画。想跳过有旧图的待核对页，请先点「保留原图」。"/>}
      {progress?<>
        <div className="row">
          <Space wrap><Tag color="processing"><DrawingStatus job={progress}/></Tag>
            <strong>{group?.name} · {progress.model}</strong>
            <span>{active.size} 页正在绘制 · {progress.waiting} 页待画{progress.failed?' · 失败 '+progress.failed+' 页':''}</span></Space>
          <Button icon={<PauseCircleOutlined/>} loading={busy} onClick={()=>run('stop')}>停止本书</Button>
        </div>
        {task&&<Progress percent={Math.round(100*task.pages.filter(p=>p.state==='saved').length/task.pages.length)}/>}
        {progress.paused&&<Alert type="warning" title="已暂停本书的新请求，等待其他在绘页面完成。"/>}
      </>:<>
        {interrupted&&!!waiting.length&&<Alert type="info" showIcon
          title={redraw?'第 '+redraw.num+' 页的重画请求未发送。原图已保留，可单独重画。':interrupted+'，还有 '+waiting.length+' 页未发送。'}/>}
      </>}
    </Card>
    <Pages pages={book.pages} spread={book.format?.spread}>{p=>{
      const info=detail.imageDetails.find(m=>m.num===p.num)
      const transfer=active.get(p.num)
      const review=reviews.get(p.num)
      const previous=book.pages[p.num-2]
      return <Card className="page-card" key={p.num} size="small" cover={draft?undefined:
        p.image?<Picture src={imageUrl(id,p.image)} alt={'第 '+p.num+' 页插画'}/>:<div className="cover">{transfer?<Spin/>:<PictureOutlined/>}</div>}>
        <div className="row">
          <Space size={4}><strong>第 {book.format?.spread?p.num*2-1+'–'+p.num*2:p.num} 页</strong>{info&&p.image&&<Info key={p.image} info={info} url={imageUrl(id,p.image)}/>}</Space>
          <PromptInfo page={p}/>
        </div>
        <Typography.Paragraph className="story-text" ellipsis={draft?false:{rows:3,expandable:'collapsible',symbol:open=>open?'收起':'展开'}}>{p.text.trim()}</Typography.Paragraph>
        {transfer?<p><TransferStatus transfer={transfer}/></p>:review?<div>
          <Alert showIcon type="warning" title={'待核对 · '+review.error}/>
          <p className="hint">{new Date(review.started).toLocaleString('zh-CN')} · {data.imageProviders.find(g=>g.id===review.provider)?.name??'原分组已删除'} · {review.model}</p>
        </div>:p.error&&<Alert showIcon type="error" title={p.error}/>}
        <Space wrap size={6} className="page-actions">
          <Button size="small" disabled={!!progress||busy||needsRestart||designActive} onClick={()=>edit(p)}>编辑本页</Button>
          {review&&p.image&&!isOnline()&&<Button size="small" disabled={busy||!!progress} onClick={()=>run('keep',p.num)}>保留原图</Button>}
          <Space.Compact size="small">
            <Button type="link" disabled={disabled} onClick={()=>run('draw',p.num)}>{review?'重试本页':p.image?'重画本页':'画这一页'}</Button>
            {p.image&&previous?.image&&<Dropdown trigger={['click']} disabled={disabled} menu={{items:[{
              key:'previous',label:<div style={{maxWidth:'min(300px, 76vw)',whiteSpace:'normal',overflowWrap:'anywhere'}}>
                <strong>沿用上一幅场景重画</strong>
                <div className="hint">将第 {previous.num} 幅发给「{group?.name??'所选图片服务'}」参考。</div>
                <div className="hint">只重画第 {p.num} 幅，可能计费，成功后替换。</div>
              </div>,onClick:()=>run('draw',p.num,false,previous.image)
            }]}}>
              <Button type="link" aria-label={'第 '+p.num+' 幅重画选项'} disabled={disabled} icon={<DownOutlined/>}/>
            </Dropdown>}
          </Space.Compact>
        </Space>
      </Card>
    }}</Pages>
    {editing&&<PageEditor setting={book.setting} page={editing} instruction={editing.suggestion} cast={book.cast} data={data} pages={book.pages}
      style={book.style} size={drawing?.size} format={book.format} audience={book.audience} layout={book.layout} close={()=>edit(undefined)}
      save={async({num,text,prompt})=>{
        await api('edit',{id,page:num,text,prompt,before:editing})
        reload(i=>i+1)
      }}/>}
    {action&&tools?.dialog(action,()=>openTool(undefined))}
    {!tools&&<p className="hint">原文和插图保存在 data/library/books/{detail.folder}/。打开其中的 index.html 即可离线阅读。</p>}
  </>
}
