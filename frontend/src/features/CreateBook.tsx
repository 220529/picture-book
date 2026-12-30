import {useDraftSync} from './DraftSync'
import {useEffect,useState} from 'react'
import {Alert,App,Button,Card,Checkbox,ConfigProvider,Dropdown,Input,Modal,Select,Space,Skeleton,Spin,Upload,Tag,Popover,Divider,Tooltip} from 'antd'
import {FileTextOutlined,MoreOutlined,PictureOutlined,SettingOutlined} from '@ant-design/icons'
import {api,isOnline,reason,type Drawing,type Page,type Trial,type Home,type Manuscript,type StorySource} from '../api'
import {ArtOptions,StyleSelect,DrawingControls,Field,TextControls,layouts} from '../shared/Controls'
import {age,saveAge,textChoice,rememberText,newDrawing,rememberDrawing} from '../shared/catalog'
import {artPreferences,rememberArt} from '../shared/artPreferences'
import {planBudget,retryLimits} from '../../../shared/planLimits'
import {storyNeedsReview} from '../../../shared/storyReview'
import {writingHint} from '../../../shared/storyLength'
import {Pages,PromptInfo} from '../shared/Pages'
import {PlanInfo,StoryReview,Storyline} from './StoryReview'
import {UsageInfo} from '../shared/UsageInfo'
import {SceneReference,useSceneChoice} from '../shared/SceneReference'
import {drawIssue} from '../shared/options'
import {cacheKey,createBook,openManuscript,type PageTrial,type Stored} from './manuscript'
import {TrialStatus} from '../shared/TrialStatus'
import {capabilities,frameFor,formatFromSize,formats} from '../../../shared/bookFormat'
import {PurposeSelect} from '../shared/ArtPicker'
import {SettingEditor} from './SettingEditor'
import {settingFields} from '../../../shared/visualSetting'
import {PageEditor} from './PageEditor'
import {PageTrialImage,SceneTrial} from './SceneTrial'
import {thumbnail} from '../shared/thumbnail'
import {StorySources} from '../shared/StorySources'
import {wordCount} from '../shared/storyText'
import {PageCount} from './PageCount'
import {storyUnits,pageProblem} from '../../../shared/pagination'
import {readReference} from './settings/Trial'

import {inProgress} from './Tasks'
import {ManuscriptStatus} from './TaskStatus'
import {draft as local,clearDraft,rememberDraft as rememberLocal,currentPreview,type Draft,type PromptPlan} from './draft'

function ReadDraft({title,pages,close}:{title:string;pages:Page[];close:()=>void}){
  const [index,move]=useState(0)
  const page=pages[index]
  return <Modal open centered title={'逐页试读 · '+title} onCancel={close} footer={
    <div className="row">
      <Button disabled={!index} onClick={()=>move(index-1)}>上一页</Button>
      <span>{index+1} / {pages.length}</span>
      <Button type="primary" onClick={()=>index+1===pages.length?close():move(index+1)}>{index+1===pages.length?'返回分镜':'下一页'}</Button>
    </div>}>
    <div key={index} aria-live="polite">
      <p style={{font:'600 23px/1.85 "Songti SC",serif',whiteSpace:'pre-line',margin:'30px 0'}}>{page.text.trim()}</p>
    </div>
  </Modal>
}

type Props={data:Home;refresh:()=>void;history?:(close:()=>void)=>React.ReactNode}

export function CreateBook({data,id,refresh,history}:Props & {id?:string}){
  const [viewing,view]=useState(false)
  const [saved,set]=useState<Stored>()
  const [retry,retryOpen]=useState(0)
  const [error,fail]=useState('')
  const task=data.manuscripts.find(t=>t.id===id)
  useEffect(()=>{
    if(!id){set(undefined);fail('');return}
    let disposed=false
    fail('')
    openManuscript(id).then(result=>{
      if(disposed)return
      set(result)
    }).catch(e=>{if(!disposed)fail(reason(e))})
    return ()=>{disposed=true}
  },[id,task?.revision,task?.state,retry])
  if(!id)return <Editor data={data} refresh={refresh} submitted={set}/>
  if(error)return <Alert type="warning" title={error} action={<Space><Button href="#shelf">回书架</Button><Button onClick={()=>retryOpen(n=>n+1)}>重新读取</Button></Space>}/>
  if(saved?.task.id!==id)return <div className="split"><Card><Skeleton active paragraph={{rows:9}}/></Card><Card><Skeleton active paragraph={{rows:7}}/></Card></div>
  return <>
    {viewing&&history?.(()=>view(false))}
    <Editor history={history} openHistory={()=>view(true)} key={saved.task.id+':'+saved.task.revision+':'+saved.task.state} data={data} refresh={refresh} saved={saved} submitted={set}/></>
}

function Editor({data,refresh,saved,submitted,history,openHistory}:Props & {openHistory?:()=>void;saved?:Stored;submitted:(draft:Stored)=>void}){
  const {message,modal}=App.useApp()
  const [setting,adjust]=useState(false)
  const [advanced,setAdvanced]=useState(false)
  const [showSource,setShowSource]=useState(false)
  const status=saved&&data.manuscripts.find(t=>t.id===saved.task.id)
  const working=saved&&inProgress(saved.task)?(status&&inProgress(status)?status:saved.task):undefined
  const [draft]=useState<Draft>(()=>saved?{text:saved.text,original:saved.original,plan:saved.plan,choice:saved.choice}:local)
  const [revision,setRevision]=useState(saved?.task.revision??0)
  useEffect(()=>{
    if(saved?.task.state==='failed')document.getElementById('story-planning')?.scrollIntoView({block:'center'})
  },[saved?.task.state])
  function rememberDraft(version=revision){
    if(isOnline())draft.choice??=drawing
    sync.mark(version)
    cache(version)
  }
  function cache(version=revision){
    if(!saved){rememberLocal();return}
    try{sessionStorage.setItem(cacheKey(saved.task.id),JSON.stringify({text:draft.text,original:draft.original,choice:draft.choice,revision:version}))}catch{}
  }
  const ref=saved?{id:saved.task.id,revision}:undefined
  const [text,setText]=useState(()=>{
    draft.text={audience:age(data),layout:'float',freedom:'balanced',...draft.text}
    if(!Object.hasOwn(layouts,draft.text.layout??''))draft.text.layout='below'
    return draft.text
  })
  const [drawing,setDrawing]=useState<Drawing>(()=>saved?.choice?.provider?saved.choice:{...newDrawing(data,draft.choice),...(saved?.choice?.size&&{size:saved.choice.size})})
  const [choice,select]=useState(()=>saved&&data.textProviders.some(p=>p.id===saved.target.textProvider&&!p.issue&&!p.needsKey)
    ?saved.target:textChoice(data,'plan'))
  const [writer,chooseWriter]=useState(()=>textChoice(data,'write'))
  const [editing,edit]=useState<Page>()
  const [reference,attach]=useState<string|undefined>(saved?.reference)
  const [trialPage,setTrialPage]=useState<number>()
  const [reading,read]=useState(false)
  const [trying,tryScene]=useState(false)
  const [trials,list]=useState<PageTrial[]>(saved?.trials??[])
  const [sample,show]=useState<{src:string;ticket?:string}>()
  const [alsoReference,checkReference]=useState(false)
  const currentTrial=trials.find(t=>t.ticket===sample?.ticket)
  const adopted=trials.filter(t=>t.adopted)
  const changed=adopted.some(t=>t.provider!==drawing.provider||t.model!==drawing.model||
    (t.quality??'auto')!==(drawing.quality??'auto')||(t.size??'auto')!==(drawing.size??'auto'))
  const trialWarning=trials.length?'成功后会清除原有试画和采用记录。':''
  const [plan,setPlan]=useState(draft.plan)
  const sync=useDraftSync(saved?.task.id??'new',revision,draft,content=>{
    draft.text=content?.text??saved?.plan?.input??{title:'',story:'',style:0,layout:'float',freedom:'balanced',audience:age(data),...artPreferences()}
    draft.original=content?.original
    draft.choice=content?.choice??saved?.choice
    if(!saved){draft.plan=undefined;setPlan(undefined)}
    setText(draft.text)
    setDrawing(newDrawing(data,draft.choice))
    draft.submission=undefined
    cache()
  })
  const spread=!!drawing.format?.spread
  const units=storyUnits(text.story.replace(/\r\n?/g,'\n').trim())
  const issue=units.length?pageProblem(text,spread,units):''
  const preview=currentPreview(plan,text,drawing.size,drawing.format)
  const needsReview=!!preview&&storyNeedsReview(preview)
  const [error,setError]=useState(saved?.error??'')
  const [storySources,setStorySources]=useState<{text:string;sources?:StorySource[];searched?:boolean}>()
  const [retryLimit,setRetryLimit]=useState<number>()
  const [saving,setSaving]=useState(false)
  const filled=!!text.story.trim()
  const tooLong=text.story.trim().length>6000
  function update(changes:Partial<Manuscript>,reset=false){
    if(reset){delete draft.original;draft.plan=undefined;setPlan(undefined)}
    if(!saved)draft.submission=undefined
    if(changes.audience!==undefined)saveAge(changes.audience)
    draft.text={...text,...(changes.story!==undefined&&changes.story!==text.story&&{pageEnds:undefined}),...changes}
    const {style,layout,freedom}=changes
    if(style!==undefined||layout||freedom)rememberArt({...(style!==undefined&&{style}),...(layout&&{layout}),...(freedom&&{freedom})})
    rememberDraft()
    setText(draft.text)
    setError('')
  }
  async function restorePlan(){
    if(!plan)return
    if(text.story!==plan.input.story&&!await modal.confirm({title:'恢复上次分镜的故事和插画要求？',content:'当前改动的正文将被替换。',okText:'恢复上次书稿',cancelText:'保留修改'}))return
    const next={...drawing,size:plan.size,format:plan.format}
    draft.choice=next
    setDrawing(next)
    rememberDrawing(next)
    update({targetPages:undefined,pageEnds:undefined,adapt:undefined,...plan.input,title:text.title})
  }
  async function confirmStory(){
    if(!plan||!needsReview||saving)return
    setSaving(true)
    try{
      if(ref){
        const next=await api<{revision:number;plan:PromptPlan}>('manuscripts/confirm-story',ref)
        draft.plan=next.plan
        setRevision(next.revision)
        rememberDraft(next.revision)
        refresh()
      }else{
        draft.plan={...plan,book:{...plan.book,storyNotes:[]}}
        rememberDraft()
      }
      setPlan(draft.plan)
      message.success('已保留正文。')
    }catch(e){message.error(reason(e))}finally{setSaving(false)}
  }
  const imageGroup=data.imageProviders.find(p=>p.id===drawing.provider)
  const useScenes=useSceneChoice(imageGroup,drawing.model)
  const textGroup=data.textProviders.find(s=>s.id===choice.textProvider&&!s.issue&&!s.needsKey)
  const budget=planBudget(choice.effort,retryLimit??textGroup?.planTokens)
  const hasText=data.textProviders.some(s=>!s.issue&&!s.needsKey)
  const [task,setTask]=useState<'write'|'plan'|'rewrite'>()
  const thinking=!!task||!!working
  async function submit(rewrite=false){
    const path=location.hash
    const snapshot=draft.text
    const id=ref?.id??draft.submission??crypto.randomUUID()
    if(!ref){draft.submission=id;if(isOnline())draft.choice=drawing;cache()}
    rememberText('plan',choice)
    const scratchToken=await sync.beforeSubmit()
    if(snapshot!==draft.text)throw Error('同步后书稿有变化，请核对再生成。')
    const result=await api<{id:string;book?:string;task?:Stored['task']}>('manuscripts/start',{
      id,revision,rewrite,scratchToken,text:rewrite?text:{...text,adapt:text.adapt??true},choice:drawing,target:choice,reference,retryLimit
    })
    const current=draft.text===snapshot
    if(current)sync.finish()
    if(!saved&&current)clearDraft()
    if(saved&&current)try{sessionStorage.removeItem(cacheKey(id))}catch{}
    if(location.hash===path&&current){
      // 入队回执已包含任务状态，切换书稿地址时可以直接展示本次提交的内容。
      if(result.task)submitted({task:result.task,text,choice:drawing,target:choice,reference})
      location.hash=result.book?'book/'+result.book:'new/'+result.id
    }else message.success('书稿已保存，可在创作任务中查看。')
    refresh()
  }
  async function ai(mode:'write'|'plan'){
    if(thinking||saving||tooLong)return
    const writing=mode==='write'
    const target=writing?writer:choice
    const group=data.textProviders.find(s=>s.id===target.textProvider)
    if(!group||!target.textModel.trim())return
    if(!writing&&plan&&!await modal.confirm({title:'重新分镜？',
      content:(text.adapt!==false?'将按故事线重新分镜，逐段编写共读稿，保留故事原文。':'将逐字保留故事原文。')+'成功后会替换上次分镜和手动编辑的提示词。'+trialWarning,okText:'重新分镜',cancelText:'保留原稿'}))return
    const snapshot=draft.text
    setTask(mode)
    setError('')
    try{
      rememberText(writing?'write':'plan',target)
      if(writing){
        const result=await api<{text:string;sources?:StorySource[];searched?:boolean}>('write',{...target,title:text.title,audience:text.audience})
        if(snapshot===draft.text){setStorySources(result);update({story:result.text})}
      }else{
        await submit()
      }
    }catch(e){
      if(snapshot===draft.text)setError((writing?'没能填入故事正文。':plan?'本次生成未完成，已保留上次的分镜和提示词。':'分镜未完成，故事已保留。')+reason(e))
    }finally{setTask(undefined)}
  }
  async function rewriteAll(){
    if(!plan||!preview||!textGroup||thinking||saving)return
    if(!await modal.confirm({title:'保留分页，重写所有提示词？',content:'成功后替换全部提示词，包含手改页。'+trialWarning,okText:'重写提示词',cancelText:'取消'}))return
    setTask('rewrite')
    setError('')
    try{await submit(true)}catch(e){setError(reason(e))}finally{setTask(undefined)}
  }
  async function example(){
    if((filled||text.title.trim())&&!await modal.confirm({title:'用示例替换当前书名和故事？',okText:'填入示例',cancelText:'保留原文'}))return
    attach(undefined)
    update({cast:undefined,title:'小兔的月亮',story:'天快黑了，小白兔穿着蓝色背带裤，提着空篮子沿山路回家。它发现月亮也在跟着自己走。\n\n小兔停下来，仰头问：“你也要去我家吃晚饭吗？”月亮弯弯的，像在笑。'},true)
  }
  async function referenceCopy(src:string){
    const payload=src.slice(src.indexOf(',')+1)
    const bytes=payload.length/4*3-(payload.endsWith('==')?2:payload.endsWith('=')?1:0)
    if(bytes<=4*1024*1024)return src
    const reduced=await thumbnail(src)
    message.info('试画超过 4 MB，已缩小参考副本。')
    return reduced
  }
  async function saveReference(next?:string){
    if(saving||thinking)return
    try{
      setSaving(true)
      if(next)next=await referenceCopy(next)
      if(ref){
        const result=await api<{revision:number}>('manuscripts/reference',{...ref,reference:next??null})
        setRevision(result.revision)
        rememberDraft(result.revision)
      }else draft.submission=undefined
      attach(next)
      show(undefined)
      tryScene(false)
      message.success(next?(ref?'参考图已保存到本书稿。':'参考图已选好，提交书稿时保存。'):'本书已移除参考图。')
    }catch(e){message.error(reason(e))}finally{setSaving(false)}
  }
  async function trial(page:Page){
    if(saving||thinking||!preview)return
    try{
      const issue=drawIssue(imageGroup,drawing,data.drawLimits.max)
      if(issue)throw Error(issue)
      setSaving(true)
      setTrialPage(page.num)
      checkReference(false)
      if(ref){
        const result=await api<{src:string;ticket:string;trials:PageTrial[]}>('manuscripts/trial',{...ref,num:page.num,choice:drawing})
        list(result.trials)
        show({src:result.src,ticket:result.ticket})
        return
      }
      show(await api<Trial>('test',{id:drawing.provider,model:drawing.model,size:drawing.size,quality:drawing.quality,
        reference,exact:true,prompt:page.prompt}))
    }catch(e){message.error(reason(e))}finally{setSaving(false);setTrialPage(undefined)}
  }
  async function viewTrial(item:PageTrial){
    if(!ref||saving)return
    try{
      setSaving(true)
      const {src}=await api<{src:string}>('manuscripts/trial-image',{id:ref.id,ticket:item.ticket})
      checkReference(false)
      show({src,ticket:item.ticket})
    }catch(e){message.error(reason(e))}finally{setSaving(false)}
  }
  async function chooseTrial(item:PageTrial){
    if(!ref||saving)return
    try{
      setSaving(true)
      const anchor=alsoReference&&!item.adopted&&!adopted.length&&!reference&&sample?.ticket===item.ticket?await referenceCopy(sample.src):undefined
      const next=await api<{revision:number;trials:PageTrial[]}>('manuscripts/adopt',{...ref,ticket:item.ticket,adopted:!item.adopted,choice:drawing,anchor})
      if(anchor)attach(anchor)
      setRevision(next.revision)
      rememberDraft(next.revision)
      list(next.trials)
      show(undefined)
      message.success(item.adopted?'已取消采用。':'第 '+item.num+' 页已采用，生成绘本时将跳过这页。')
    }catch(e){message.error(reason(e))}finally{setSaving(false)}
  }
  async function save(draw:boolean){
    if(saving||thinking||!preview||!plan)return
    try{
      if(changed)throw Error('请恢复试画时的绘图设置或取消采用。')
      setSaving(true)
      const scratchToken=await sync.beforeSubmit()
      if(text!==draft.text)throw Error('同步后书稿有变化，请核对再生成。')
      const {id,selection}=await createBook(data,{text,drawing,plan,draw,reference,adopted,manuscript:ref,scratchToken})
      sync.finish()
      if(selection)rememberDrawing(selection)
      const current=text===draft.text
      if(current&&!saved)clearDraft()
      refresh()
      if(current&&location.hash===(saved?'#new/'+saved.task.id:'#new'))location.hash='book/'+id
      else message.success('绘本已保存到书架。')
    }catch(e){message.error(reason(e))}finally{setSaving(false)}
  }
  const planned=saved&&!working&&preview
  const cannotPlan=!filled||tooLong||!!issue||!choice.textModel.trim()||saving||thinking
  return <>
    <div className="row heading create-heading">
      {planned?<div className="plan-title">
        <Tooltip title={preview.title}><h1>{preview.title}</h1></Tooltip>
        <p>分镜已保存 · {preview.pages.length}{spread?' 幅跨页 · '+preview.pages.length*2+' 页正文':' 页'} · {preview.style.split('，')[0]} · {data.audiences[text.audience??data.defaultAudience]}{preview.original&&' · 共读稿 '+wordCount(preview.pages.map(p=>p.text).join(''))+' 字'}</p>
      </div>:<h1>制作绘本</h1>}
      <Space wrap size={8}>
        {planned&&<Button disabled={saving||thinking} aria-expanded={showSource} onClick={()=>setShowSource(v=>!v)}>{showSource?'收起原文与设置':'原文与设置'}</Button>}
        {planned?<Dropdown disabled={saving||thinking} styles={{root:{zIndex:990}}} trigger={['click']} menu={{items:[
            ...(!needsReview&&adopted.length!==preview.pages.length?[{key:'save',label:'另存为绘本草稿',disabled:changed}]:[]),
            ...(history?[{key:'history',label:'版本与生成记录'}]:[]),
            {key:'settings',label:'高级配置',icon:<SettingOutlined/>},
            {key:'setting',label:'统一画面设定'},
            {key:'plan',label:'重新分镜',icon:<FileTextOutlined/>,disabled:!hasText||cannotPlan},
            {key:'rewrite',label:'重新设计全书画面',icon:<PictureOutlined/>,disabled:!textGroup||!choice.textModel.trim()},
            {type:'divider'},{key:'new',label:'另做一本'}
          ],onClick:({key})=>{
            if(key==='save')void save(false)
            if(key==='history')openHistory?.()
            if(key==='settings')setAdvanced(true)
            if(key==='setting')adjust(true)
            if(key==='plan')void ai('plan')
            if(key==='rewrite')void rewriteAll()
            if(key==='new')location.hash='new'
          }}}>
            <Button icon={<MoreOutlined/>} loading={task==='rewrite'||task==='plan'}>更多</Button>
          </Dropdown>:<>
          {saved?<Button href="#new">另做一本</Button>:filled&&<Button type="text" disabled={saving||thinking} onClick={async()=>{
            if(!await modal.confirm({title:'清空当前书稿？',content:'书架上已保存的绘本不会受影响。',okText:'清空书稿',cancelText:'取消',okButtonProps:{danger:true}}))return
            attach(undefined);update({story:'',title:'',prefix:'',cast:undefined,...artPreferences()},true)
          }}>清空书稿</Button>}
          <Button icon={<SettingOutlined/>} disabled={saving||thinking} onClick={()=>setAdvanced(true)}>高级配置</Button>
          {hasText?<Button type={preview?'default':'primary'} icon={<FileTextOutlined/>} loading={task==='plan'||!!working}
            disabled={cannotPlan} onClick={()=>ai('plan')}>
            {working?'分镜中':plan?'重新分镜':'生成分镜'}
          </Button>:<Button type="primary" href="#settings/text">配置文本模型</Button>}
        </>}
        {preview&&!working&&(needsReview?
          <Button type="primary" onClick={()=>document.getElementById('preview')?.scrollIntoView({behavior:'smooth'})}>检查故事</Button>:
          <>
            {!planned&&adopted.length!==preview.pages.length&&<Button disabled={saving||thinking||changed} onClick={()=>save(false)}>存为草稿</Button>}
            {!imageGroup?<Button type="primary" href="#settings">配置图片服务</Button>:
              <Button type="primary" icon={<PictureOutlined/>} disabled={thinking||changed||saving} loading={saving&&trialPage===undefined} onClick={()=>save(true)}>
                {adopted.length===preview.pages.length?'保存绘本':'生成绘本'}</Button>}
            {imageGroup&&adopted.length<preview.pages.length&&<UsageInfo>
              由「{imageGroup.name}」的 {drawing.model} 绘制 {preview.pages.length-adopted.length} 幅。已采用的试画直接复用。
              {preview.pages.length-adopted.length>data.drawLimits.max&&'提交一次即可，系统会自动续画剩余页面。'}
              {useScenes?'将自动参考本书同一视角的插画。':reference?'绘制时会附上角色参考图。':''}
            </UsageInfo>}
          </>)}
      </Space>
    </div>
    {sync.banner}
    {working&&<Alert type="info" className="plan-ready" showIcon icon={<Spin size="small"/>}
      title={<ManuscriptStatus task={working}/>} description="书稿已保存，完成后会在这里显示分镜。可离开页面，稍后从创作任务继续。"/>}
    <ConfigProvider componentDisabled={saving||thinking}>
    <div inert={!!working}>
    <div className="split" hidden={!!planned&&!showSource}>
      <Card className="manuscript">
        <Field label="书名" action={!saved&&<Button type="link" size="small" onClick={example}>填入小故事</Button>}>
          <Input aria-label="书名" maxLength={60} value={text.title} placeholder="输入书名，留空自动起名" onChange={e=>update({title:e.target.value})}/>
        </Field>
        <Field label="故事正文" action={hasText&&!filled?
          <Button type="link" disabled={!text.title.trim()||!writer.textModel} loading={task==='write'} onClick={()=>ai('write')}>
            {task==='write'?'正在找故事…':'按书名找故事'}
          </Button>:storySources?.text===text.story&&<Space className="story-info" wrap>
            <span className="hint">AI 讲述</span>
            <StorySources sources={storySources.sources} searched={storySources.searched}/>
          </Space>}>
          <Input.TextArea aria-label="故事正文" value={text.story} showCount={{formatter:({count})=>wordCount(text.story)+' 字 · '+count+' 个字符（含空格和换行）'}}
            styles={{textarea:{fontSize:15,lineHeight:1.5}}} status={tooLong?'error':undefined} autoSize={{minRows:10,maxRows:16}}
            placeholder={hasText?"粘贴故事正文，或填写书名后点「按书名找故事」":"粘贴故事正文"} onChange={e=>update({story:e.target.value})}/>
          {tooLong&&<Alert showIcon type="error" title="全文已保留。每册最多 6000 个字符，请按章节分册后再分镜。"/>}
        </Field>
        <PageCount text={text} units={units} spread={spread} print={!!drawing.format&&capabilities(drawing.format).print} issue={issue} onChange={update}
          actual={preview} target={textGroup&&choice.textModel?choice:undefined}
          apply={story=>{draft.original??=text.story;update({story})}}
          restore={draft.original?async()=>{
            if(!await modal.confirm({title:'恢复精简前的原文？',content:'制作页当前的精简稿和后续编辑将被替换。',okText:'恢复原文',cancelText:'取消'}))return
            const story=draft.original
            delete draft.original
            update({story})
          }:undefined}/>
        {hasText&&<p className="hint" id="story-planning">
          {filled?'分镜':'找故事'} · {filled?choice.textModel:writer.textModel}
          <UsageInfo>
            {filled?'将故事和插画要求发给文本服务，先梳理故事线，再按情节分镜、安排共读文字和画面。写完不会自动生图。':writingHint(text.audience)+' AI 会用自己的话讲述。需要逐字保留时请粘贴原文。'}
            {filled&&<p>输出上限 {budget.initial} Token。{budget.retry?'达到长度限制时提高至 '+budget.retry+' 重试一次。':'使用固定上限，不自动重试。'}</p>}
          </UsageInfo>
        </p>}
        {task==='plan'?<Space role="status"><Spin size="small"/>正在提交书稿…</Space>:
          plan&&!preview?<Alert type="warning" title="书稿或画面设置有改动，请重新分镜。"
            action={<Button size="small" onClick={restorePlan}>恢复上次书稿</Button>}/>:
          !working&&!preview&&<Alert showIcon type="info" title={hasText?'提交后自动保存书稿，分镜完成时会提醒你。':'请先添加文本服务。'}/>}
        {error&&!preview&&<Alert type="error" showIcon title={error}/>}
      </Card>
      <Card className="options">
        <PurposeSelect gemini={data.imageProviders.find(p=>p.id===drawing.provider)?.protocol==='gemini'} styles={data.styles} style={text.style}
          layout={text.layout} size={drawing.size} value={drawing.format??formatFromSize(drawing.size)??formats.screen} onChange={format=>{
          const next={...drawing,format,size:frameFor(format)}
          draft.choice=next
          if(spread!==!!format.spread)update({pageEnds:undefined})
          rememberDraft();rememberDrawing(next);setDrawing(next);setError('')
        }}/>
        {drawing.format&&capabilities(drawing.format).social&&text.layout!=='float'&&<Button size="small" type="link"
          onClick={()=>update({layout:'float'})}>用全图浮字，在插画上方预留正文位置</Button>}
        <div className="art-pair">
          <StyleSelect preferences styles={data.styles} value={text.style} onChange={style=>update({style})}/>
          <ArtOptions basic preferences style={text.style} data={data} value={text} onChange={update}/>
        </div>
        <div className="row">
          <span className="hint">{reference?'已添加角色参考图':imageGroup?imageGroup.name+' · '+drawing.model:'尚未配置图片服务'}</span>
          {!preview&&imageGroup&&<Button icon={<PictureOutlined/>} onClick={()=>tryScene(true)}>先试画一张</Button>}
          {!imageGroup&&<Button href="#settings">配置图片服务</Button>}
        </div>
        {advanced&&<Modal open title="高级配置" width={700} onCancel={()=>setAdvanced(false)} mask={{closable:false}}
          footer={<Button type="primary" onClick={()=>setAdvanced(false)}>完成</Button>}>
          <p className="hint">调整后立即应用到当前书稿。</p>
          {hasText&&<>
          <Divider titlePlacement="start">{filled?'分镜与提示词':'故事创作'}</Divider>
          <TextControls data={data} value={filled?choice:writer} onChange={next=>{
            if(filled)select(next);else chooseWriter(next)
            rememberText(filled?'plan':'write',next)
          }}/>
          {filled&&saved?.task.state==='failed'&&<Field label="本次重试的文本输出上限"
            hint="指定上限只对这一次生效，不自动重试。请按服务支持的范围选择。">
            <Select aria-label="本次重试的文本输出上限" value={retryLimit??0} onChange={n=>setRetryLimit(n||undefined)}
              options={[{value:0,label:textGroup?.planTokens?'分组设置 · '+textGroup.planTokens+' Token':'自动 · '+planBudget(choice.effort).initial+' Token 起'},
                ...retryLimits.map(n=>({value:n,label:n+' Token'}))]}/>
          </Field>}
          </>}
          <Divider titlePlacement="start">画面要求</Divider>
          <Field label="全书插画要求（选填）" hint="AI 会统一全书的时代、服饰和建筑，包括配角和路人。想指定背景时可写在这里。">
            <Input.TextArea aria-label="全书插画要求" placeholder="例如，故事发生在古典欧洲小镇，街坊穿亚麻衬衫、马甲或长裙。" maxLength={300}
              value={text.prefix??''} onChange={e=>update({prefix:e.target.value})} autoSize={{minRows:2,maxRows:5}}/>
          </Field>
        <Field label="角色外观（选填）">
          <Input.TextArea aria-label="角色外观" placeholder="小兔：白毛，蓝色背带裤；小熊：红色围巾" maxLength={1200}
            value={text.cast??preview?.cast??''} autoSize={{minRows:2,maxRows:6}}
            onChange={e=>update({cast:e.target.value})}/>
          <p className="hint">用“名字：外观”描述角色，多个角色用分号隔开。AI 分镜会按出场角色补充提示词。</p>
        </Field>
        {!preview&&plan?.book.cast&&!text.cast&&plan.input.story===text.story&&<Button type="link" size="small"
          onClick={()=>update({cast:plan.book.cast})}>沿用上次分镜的角色外观</Button>}
        <Divider titlePlacement="start">绘图服务</Divider>
        <DrawingControls data={data} value={drawing} count={preview?.pages.length} onChange={d=>{
          const next={...d,format:d.format??formatFromSize(drawing.size)??formats.screen}
          draft.choice=next;rememberDraft();rememberDrawing(next);setDrawing(next)
          if(d.size!==drawing.size)setError('')
        }}/>
        <SceneReference service={imageGroup} model={drawing.model}/>
        <div className="reference">
          {reference&&<img src={reference} alt="角色参考图"/>}
          <Upload disabled={!!adopted.length||saving||thinking} accept="image/png,image/jpeg,image/webp" showUploadList={false} beforeUpload={file=>{
            readReference(file).then(saveReference).catch(e=>message.error(reason(e)));return false
          }}><Button disabled={!!adopted.length||saving||thinking}>{reference?'更换参考图':'添加角色参考图'}</Button></Upload>
          {reference&&!adopted.length&&<Button type="text" onClick={()=>saveReference()}>移除</Button>}
        </div>
        {adopted.length>0&&<Alert showIcon type="info" title="更换参考图前请先取消已采用的试画。"/>}
        <p className="hint">参考图可选，最多 4 MB。{saved?'更改后自动存入这份书稿。':'提交书稿时保存，提交前请留在本页。'}只在试画和正式绘图时发给图片服务。</p>
        </Modal>}
      </Card>
    </div>
    {error&&preview&&<Alert type="error" showIcon title={error}/>}
    {preview&&!working&&plan&&<Card id="preview">
      {reading&&<ReadDraft title={preview.title} pages={preview.pages} close={()=>read(false)}/>}
      {needsReview&&<StoryReview book={preview} busy={thinking||saving} keep={confirmStory} apply={story=>{
        update({story})
        message.success('补句已放入故事原文。请检查后重新分镜。')
        requestAnimationFrame(()=>document.querySelector('.manuscript')?.scrollIntoView({behavior:'smooth'}))
      }}/>}
      <div className="row">
        <Space wrap>
          <Button size="small" onClick={()=>read(true)}>逐页试读</Button>
          <Storyline book={preview} spread={spread}/>
          <PlanInfo book={preview} from={plan.from} providers={data.textProviders}/>
          {(preview.cast||preview.setting)&&<Popover title="人物与场景" content={<div className="prompt-info">
            {preview.setting&&settingFields.map(({key,label})=><p key={key}><strong>{label}　</strong>{preview.setting![key]}</p>)}
            {preview.cast&&<p>{preview.cast}</p>}
          </div>}>
            <Button type="link" size="small">人物与场景</Button>
          </Popover>}
        </Space>
        {!planned&&textGroup&&<Button size="small" loading={task==='rewrite'} onClick={rewriteAll} disabled={!choice.textModel||thinking||saving}>重新设计全书画面</Button>}
      </div>
      {!!plan.edits?.length&&<Alert type="info" title="已编辑的页面将按修改后的提示词绘制。"/>}
      {trials.length>adopted.length&&<p className="hint">每页保留最近一张试画。存稿或生成绘本时只保留已采用的插画，其他试画将清除。</p>}
      {adopted.length>0&&<Alert type={changed?'warning':'success'} showIcon
        title={changed?'绘图设置已变化，请恢复原设置，或取消采用后再生成。':'已采用 '+adopted.length+' 页试画，还需绘制 '+(preview.pages.length-adopted.length)+' 页。'}/>}
      <Pages pages={preview.pages} spread={spread}>{p=>{
        const item=trials.find(t=>t.num===p.num)
        return <Card size="small" className="page-card excerpt" key={p.num}>
        <div className="row"><strong>第 {spread?p.num*2-1+'–'+p.num*2:p.num} 页　<Tag>{layouts[p.layout]}</Tag>{plan.edits?.some(e=>e.num===p.num)&&'已编辑'}</strong>
          <PromptInfo page={p}/></div>
          <p className="story-text">{p.text.trim()}</p>
          <Space wrap className="page-actions">
            {item&&<Button size="small" onClick={()=>viewTrial(item)}>查看试画</Button>}
            {item?.adopted?<><Tag color="green">已采用</Tag><Button size="small" onClick={()=>chooseTrial(item)}>取消采用</Button></>:<>
              <Button size="small" onClick={()=>edit(p)}>调整画面</Button>
              {data.imageProviders.length>0&&<Button size="small" disabled={needsReview||saving||thinking} loading={trialPage===p.num} onClick={()=>trial(p)}>{item?'重新试画本页':'试画本页'}</Button>}
            </>}
          </Space>
          {trialPage===p.num&&<TrialStatus provider={drawing.provider}/>}
        </Card>
      }}</Pages>
    </Card>}
    </div>
    {setting&&ref&&preview&&<SettingEditor draft book={preview} close={()=>adjust(false)}
      saveSetting={async value=>{
        const next=await api<{revision:number;plan:PromptPlan}>('manuscripts/setting',{...ref,setting:value})
        draft.plan=next.plan
        setRevision(next.revision)
        rememberDraft(next.revision)
        setPlan(next.plan)
        adjust(false)
        message.success('已将画面设定应用到全部分镜')
        refresh()
      }}/>}
    {editing&&preview&&plan&&<PageEditor setting={preview.setting} data={data} page={editing} choice={choice} cast={preview.cast} pages={preview.pages}
      style={preview.style} size={drawing.size} format={drawing.format} audience={text.audience} prefix={text.prefix} layout={text.layout} close={()=>edit(undefined)}
      save={async({num,text,prompt})=>{
        if(ref){
          const next=await api<{revision:number;plan:PromptPlan}>('manuscripts/edit',{...ref,num,text,prompt})
          draft.plan=next.plan
          setRevision(next.revision)
          rememberDraft(next.revision)
          setPlan(next.plan)
        }else{
          draft.plan={...plan,edits:[...(plan.edits??[]).filter(e=>e.num!==num),{num,text,prompt:prompt.trim()}]}
          rememberDraft()
          setPlan(draft.plan)
        }
      }}/>}
    {trying&&<SceneTrial data={data} text={text} drawing={drawing} reference={reference} saving={saving}
      close={()=>tryScene(false)} useReference={saveReference}/>}
    {sample&&<Modal open title={currentTrial?'第 '+currentTrial.num+' 页试画':'本页试画'} onCancel={()=>show(undefined)}
      footer={<Space wrap>
        <Button disabled={saving} onClick={()=>show(undefined)}>关闭</Button>
        {!adopted.length&&<Button disabled={saving||alsoReference} onClick={()=>saveReference(sample.src)}>用作角色参考图</Button>}
        {currentTrial&&<Button loading={saving} type="primary" onClick={()=>chooseTrial(currentTrial)}>
          {currentTrial.adopted?'取消采用':'采用为本页插画'}</Button>}
      </Space>}>
      <PageTrialImage src={sample.src} text={text.layout==='float'&&currentTrial?preview?.pages.find(p=>p.num===currentTrial.num)?.text:undefined}/>
      {currentTrial&&<p>{currentTrial.model} · {currentTrial.size??'默认画幅'} · {currentTrial.quality??'默认画质'}</p>}
      <p className="hint">{currentTrial?'采用后将原图用于本页，正式绘制时跳过这一页。画面描述、模型、画质和参考图需与试画时一致。':'试画仅供参考，正式绘制时会重新请求。'}</p>
      {currentTrial&&!adopted.length&&!reference&&(preview?.pages.length??0)>1&&<Checkbox checked={alsoReference}
        onChange={e=>checkReference(e.target.checked)}>采用本页时，同时用作其余页的角色参考图</Checkbox>}
      {!adopted.length&&<p className="hint">单独用作角色参考图时，本页仍需重新绘制。</p>}
    </Modal>}
    </ConfigProvider>
  </>
}
