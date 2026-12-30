import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react'
import {Alert,App,Button,Checkbox,Collapse,ConfigProvider,Input,Modal,Popover,Progress,Segmented,Select,Space,Spin,Typography} from 'antd'
import {DownloadOutlined} from '@ant-design/icons'
import {api,reason,type Book,type Detail} from '../api'
import {Field} from '../shared/Controls'
import {FormatFields} from '../shared/FormatFields'
import {PositionFields} from '../shared/PositionFields'
import {capabilities,formatFromSize,formats,kinds,names,sizeLabel,type BookFormat} from '../../../shared/bookFormat'
import {useTypography} from '../shared/useTypography'
import {faceOptions,typefaces,outputSizes,type Typeface} from '../../../shared/typography'
import {positionsFor} from '../shared/positions'
import {download,exportStory} from './storyArchive'
import {renderSheet} from './sheetRenderer'
import {sheets,sheetLabel,pageTotal,type Typesetting,type Layout,type Sheet} from './storyCards'
import {layouts} from '../shared/artPreferences'

const changed=(book:Book)=>JSON.stringify([book.title,book.layout,book.format,...book.pages.map(p=>[p.num,p.text,p.image])])
const sheetId=(s:Sheet)=>s.cover?-1:s.front?-2:s.extra!==undefined?-3-s.extra:s.index
export function StoryExport({book,disabled,size,offline}:{book:Book;disabled:boolean;size?:string;offline?:ReactNode}){
  const [snapshot,select]=useState<Book>()
  return <>
    <Button icon={<DownloadOutlined/>} disabled={disabled} onClick={()=>select(book)}>导出绘本</Button>
    {snapshot&&<ExportModal book={snapshot} offline={offline} disabled={disabled} initial={snapshot.format??formatFromSize(size)??formats.screen}
      close={()=>select(undefined)}/>}
  </>
}

function ExportModal({book,disabled,initial,close,offline}:{book:Book;disabled:boolean;initial:BookFormat;close:()=>void;offline?:ReactNode}){
  const [tab,setTab]=useState<'layout'|'offline'>('layout')
  const [opened,visit]=useState(false)
  const packing=tab==='offline'
  const {message}=App.useApp()
  const [choices,remember]=useState({...formats,[initial.kind]:initial})
  const [typography,setTypography]=useTypography('output')
  const [options,setLayout]=useState<Typesetting>(()=>({format:initial,cover:0,title:book.title,mode:'book',scale:1,
    positions:positionsFor(book.id),fill:false}))
  const layout=useMemo(()=>({...options,...typography}),[options,typography])
  // 用原书页定位，切换排版、尺寸和分张方式时可以比较同一幅画。
  const [anchor,locate]=useState({page:0,part:0})
  const [title,setTitle]=useState('《'+book.title+'》')
  const [intro,describe]=useState(()=>book.pages.map(p=>p.text).join('').trim().match(/^.{1,90}?[。？！…!?][”’」』]?/u)?.[0]??'')
  const [tags,tag]=useState('#亲子共读 #儿童绘本')
  const [originals,include]=useState(capabilities(initial).print)
  const [encoding,support]=useState<boolean>()
  const [duration,time]=useState(5)
  const abort=useRef<AbortController>(undefined)
  const [step,advance]=useState<number>()
  const [error,fail]=useState('')
  const [info,report]=useState<{source?:string;ppi?:number;sounds?:string;mismatch?:boolean}>()
  const [correction,correct]=useState<string>()
  const [notice,notify]=useState('')
  const [guides,toggle]=useState(true)
  const [syncing,sync]=useState(false)
  async function scheme(save:boolean){
    const value={layout,title,intro,tags,originals,duration}
    sync(true)
    try{
      const result=await api<typeof value|undefined>('export-scheme',{id:book.id,value:save?value:undefined})
      if(save){message.success('已保存本书的导出方案');return}
      if(!result){message.info('本书还没有保存过导出方案');return}
      const {layout:s}=result
      const last=book.pages.length-1
      const next={...s,cover:Math.min(last,s.cover),extras:s.extras?.map(e=>({...e,index:Math.min(last,e.index)}))}
      remember({...choices,[s.format.kind]:s.format})
      setLayout(next)
      setTypography({face:s.face??'song',scale:s.scale})
      setTitle(result.title)
      describe(result.intro)
      tag(result.tags)
      include(result.originals)
      time(result.duration)
      locate({page:-1,part:0})
      message.success('已载入导出方案，请核对封面和附页')
    }catch(e){message.error(reason(e))}finally{sync(false)}
  }
  const preview=useRef<HTMLDivElement>(null)
  const {format:f,mode,fill,scale,positions,cover}=layout
  const {print,video,post:mobilePost,social,split}=capabilities(f)
  const seconds=video&&encoding?duration:0
  useEffect(()=>{
    if(video&&encoding===undefined)import('./storyVideo').then(m=>m.videoSupported(f)).then(support).catch(()=>support(false))
  },[video,encoding,f])
  useEffect(()=>()=>abort.current?.abort(),[])
  const art=mode==='only'
  const {cards,problem}=useMemo(()=>{
    try{return {cards:sheets(book,layout),problem:''}}
    catch(e){return {cards:[],problem:reason(e)}}
  },[book,layout])
  const busy=step!==undefined
  const count=cards.length+(originals?book.pages.length:0)
  const matches=cards.flatMap((s,i)=>sheetId(s)===anchor.page?[i]:[])
  const current=matches[Math.min(anchor.part,matches.length-1)]??0
  const sheet=cards[current]
  const page=sheet&&!sheet.cover?book.pages[sheet.index].num:0
  function move(index:number){
    const target=cards[index]
    if(!target)return
    const part=index-cards.findIndex(s=>sheetId(s)===sheetId(target))
    locate({page:sheetId(target),part})
  }
  function update(patch:Partial<Typesetting>){
    setLayout({...layout,...patch})
    if(patch.cover!==undefined||patch.title!==undefined||patch.subtitle!==undefined)locate({page:-1,part:0})
    else if(patch.titlePage)locate({page:-2,part:0})
    else if(anchor.page<0&&(patch.mode||patch.scale||patch.format||patch.ruby||patch.titlePage===false))locate({page:0,part:0})
    notify('')
  }
  function changeFormat(format:BookFormat){
    remember({...choices,[format.kind]:format})
    update({format,fill:format.kind===f.kind&&fill})
  }
  useEffect(()=>{
    let stale=false
    fail('')
    report(undefined)
    preview.current?.replaceChildren()
    if(sheet)renderSheet(book,sheet,layout).then(a=>{
      if(stale){a.width=0;return}
      report({source:a.dataset.source,ppi:Number(a.dataset.ppi)||undefined,sounds:a.dataset.sounds,mismatch:!!a.dataset.mismatch})
      a.setAttribute('aria-label',sheet.lines.join('')||'第 '+page+' 页插画')
      preview.current?.replaceChildren(a)
    }).catch(e=>{if(!stale)fail(reason(e))})
    return ()=>{stale=true}
  },[book,sheet,layout,page])
  async function save(){
    if(busy||disabled||problem||!info)return
    const task=new AbortController()
    abort.current=task
    advance(0)
    fail('')
    notify('')
    try{
      const verify=async()=>{
        const fresh=await api<Detail>('book/'+book.id)
        if(fresh.progress||fresh.task?.finished===null||fresh.reviews.length||changed(fresh.book)!==changed(book))
          throw Error('绘本内容或任务状态已变化，请刷新详情再导出。')
      }
      await verify()
      const post=social?[title.trim(),intro.trim(),tags.trim(),'发布时请主动声明 AI 生成内容，并核对配乐的使用范围。'].filter(Boolean).join('\r\n\r\n'):''
      task.signal.throwIfAborted()
      const {file,low,videoFailed}=await exportStory(book,cards,layout,{post,originals,seconds,signal:task.signal,onStep:advance})
      await verify()
      task.signal.throwIfAborted()
      download(file,[book.title,book.style.split('，')[0],names[f.kind],sizeLabel(f).replaceAll(' ',''),art?'纯插画':'图文'].join('-')+'.zip')
      if(videoFailed)notify('本次视频编码失败，已保留逐页图片和发布文案，可导入剪映。')
      else if(low)notify('已下载，其中 '+low+' 张原图低于 300 PPI，详见 specs.txt。交印前请与厂家确认。')
      else message.success({key:'book-export',content:'已发起下载。解压后可查看成品和规格说明。',duration:2})
    }catch(e){
      if(!task.signal.aborted)fail(reason(e))
    }finally{advance(undefined);abort.current=undefined}
  }
  const styles:Record<Layout,string>={book:'随书排版',float:'全图浮字',below:'图上文下',only:'纯插画'}
  const bleedX=(f.bleed??0)/(f.width*(sheet?.spread?2:1)+2*(f.bleed??0))*100
  const bleedY=(f.bleed??0)/(f.height+2*(f.bleed??0))*100
  const extras=layout.extras??[]
  const syllables=correction?.trim().split(/\s+/).filter(Boolean)??[]
  const expected=info?.sounds?.split(' ').length
  function updateExtra(i:number,changes:Partial<(typeof extras)[number]>){
    update({extras:extras.map((e,j)=>j===i?{...e,...changes}:e)})
    locate({page:-3-i,part:0})
  }
  return <Modal open width={940} title={'导出绘本 · '+book.title} onCancel={()=>busy?abort.current?.abort():close()} className="export-modal"
    closable={!busy} mask={{closable:false}} keyboard={!busy} cancelText={busy?"停止导出":"关闭"}
    footer={packing?null:buttons=><>
      {busy&&<Progress percent={Math.floor(step*100/count)}/>}
      {(problem||error)&&<Alert type="error" showIcon title={problem||error}/>}
      {notice&&<Alert type="warning" showIcon title={notice}/>}
      {buttons}
    </>}
    okText="下载 ZIP" confirmLoading={busy} okButtonProps={{disabled:disabled||video&&encoding===undefined||!!problem||!info||!art&&!layout.title.trim()}} onOk={save}>
    <ConfigProvider componentDisabled={busy}>
      {offline&&<Segmented<'layout'|'offline'> aria-label="导出方式" className="export-tabs" value={tab}
        options={[{value:'layout',label:'排版导出'},{value:'offline',label:'离线包'}]}
        onChange={next=>{setTab(next);if(next==='offline')visit(true)}}/>}
      {opened&&<div hidden={!packing}>{offline}</div>}
      {offline&&!packing&&<Space wrap style={{marginBottom:8}}>
        <Button size="small" disabled={syncing} onClick={()=>void scheme(true)}>保存导出方案</Button>
        <Button size="small" disabled={syncing} onClick={()=>void scheme(false)}>载入导出方案</Button>
        <span className="hint">含封面、排版、附页与发布文案</span>
      </Space>}
      <div className="story-export" hidden={packing}>
        <div className="export-preview">
          <div className="sheet-preview">
            <div style={{position:'relative',lineHeight:0}}>
              <div ref={preview}/>
              {print&&guides&&info&&!!f.bleed&&<div className="trim-guide" style={{inset:bleedY+'% '+bleedX+'%'}}/>}
              {sheet?.spread&&info&&guides&&<div className="fold-guide"/>}
            </div>
            {!info&&(problem||error?<Typography.Text type="secondary">{problem?'请检查成品设置':'无法预览'}</Typography.Text>:
              <Space role="status"><Spin size="small"/>正在排版…</Space>)}
          </div>
          <div className="row group-actions">
            <Button disabled={!current||busy} onClick={()=>move(current-1)}>上一张</Button>
            <strong>{sheet&&sheetLabel(sheet)}{sheet&&' · '+(current+1)+' / '+cards.length}</strong>
            <Button disabled={current>=cards.length-1||busy} onClick={()=>move(current+1)}>下一张</Button>
          </div>
          <Space wrap size={[8,6]}>
            {sheet?.mode==='float'&&!sheet.front&&sheet.extra===undefined&&<Popover trigger="click" placement="top"
              content={<PositionFields manualOnly={sheet.spread||sheet.ruby||sheet.cover} value={positions} page={page} onChange={positions=>update({positions})}/>}>
              <Button size="small">浮字位置</Button>
            </Popover>}
            {sheet?.spread&&!art&&<Segmented<'left'|'right'> aria-label="本幅文字位置"  size="small" value={layout.sides?.[page]??(page%2?'left':'right')}
              options={[{label:'左页',value:'left'},{label:'右页',value:'right'}]} onChange={v=>update({sides:{...layout.sides,[page]:v}})}/>}
            {(sheet?.spread||print&&!!f.bleed)&&<Checkbox checked={guides} onChange={e=>toggle(e.target.checked)}>{sheet?.spread?'显示分界线':'预览裁切线'}</Checkbox>}
            {info?.sounds&&<Button size="small" onClick={()=>correct(info.sounds)}>校对拼音</Button>}
            {info?.source&&<span className="hint">原图 {info.source} px{print&&' · 约 '+info.ppi+' PPI'}</span>}
          </Space>
          {correction!==undefined&&<Modal open title={'校对拼音 · 第 '+page+' 幅'} onCancel={()=>correct(undefined)}
            okText="应用到本页" okButtonProps={{disabled:syllables.length!==expected}} onOk={()=>{
              update({annotations:{...layout.annotations,[page]:syllables.join(' ')}})
              correct(undefined)
            }}>
            <p>{book.pages[sheet.index].text}</p>
            <Input.TextArea aria-label="本页拼音" autoSize={{minRows:3,maxRows:8}} value={correction} onChange={e=>correct(e.target.value)}/>
            <p className="hint">每个汉字对应一个音节，用空格分隔。已填 {syllables.length} / {expected} 个，标点不用填写。</p>
          </Modal>}
          {!!cards.length&&<p className="hint">{print?'内页 PDF 共 '+pageTotal(cards)+' 页'+(art?'':'，封面另存'):'共 '+(pageTotal(cards)+(art?0:1))+' 张图片'}
            {f.spread&&'，另附 '+book.pages.length+' 张完整跨页图。'}</p>}
          {info?.ppi&&info.ppi<300?<Alert type="warning" showIcon title="本页原图低于 300 PPI，放大无法增加细节。"/>:null}
          {info?.mismatch&&<Alert type="warning" showIcon title="原图和跨页比例相差较大" description="跨页会共用一幅画。建议在分镜前选「两页一图」，让插画按展开的尺寸构图，主体避开中线。"/>}
          {print&&<p className="hint">RGB 单页图像 PDF。封面仅供打样，整封、书脊与颜色请按厂家模板确认。</p>}
        </div>
        <div>
          <Field label="成品用途" hint={print?undefined:sizeLabel(f)+(video?' · 9∶16 竖屏':mobilePost?' · 3∶4 图文':'')}>
            <Segmented className="format-options" block aria-label="成品用途" value={f.kind} options={kinds.map(value=>({value,label:names[value]}))}
              onChange={v=>changeFormat(choices[v])}/>
            <FormatFields value={f} onChange={changeFormat}/>
            {print&&<Space wrap style={{marginTop:8}}>
              {f.spread?<span className="hint">{art?'首张空白，跨页从第 2 页开始':'含 1 页扉页，跨页从第 2 页开始'}</span>:
                !art&&<Checkbox checked={layout.titlePage??false} onChange={e=>update({titlePage:e.target.checked})}>添加扉页</Checkbox>}
              {!art&&<Checkbox checked={layout.folios??false} onChange={e=>update({folios:e.target.checked})}>标注页码</Checkbox>}
            </Space>}
          </Field>
          {video&&(encoding?<Field label="无声视频" hint={duration?'每张停留 '+duration+' 秒，共 '+duration*cards.length+' 秒，可在剪映中配音。':'仅打包图片、正文和发布文案。'}>
            <Segmented aria-label="视频时长" value={duration} onChange={time} options={[{label:'仅图片',value:0},...[3,5,8].map(value=>({value,label:value+' 秒 / 张'}))]}/>
          </Field>:encoding===undefined?<Space role="status"><Spin size="small"/>正在检查本机视频编码支持…</Space>:
            <Alert showIcon type="warning" title="浏览器无法编码 MP4，仍可导出逐页图片和文案。"/>)}
          <Field label="图文排版" hint={art?'导出无字成品，不加封面。':(mode==='book'?'本书为「'+layouts[book.layout]+'」。':'')+'调整只用于本次导出。'}>
            <Segmented<Layout> block aria-label="导出排版" value={mode}
              options={(Object.keys(styles) as Layout[]).map(value=>({value,label:styles[value]}))}
              onChange={mode=>update({mode})}/>
          </Field>
          <Field label="画面范围" hint={fill?'居中裁切，请检查人物和关键道具是否完整。':print?'保留完整插画，空余处用纸色填充。':'保留完整插画，空余处用柔化的背景填满。'}>
            <Segmented value={fill?'fill':'fit'} options={[{label:'完整插画',value:'fit'},{label:'铺满画面',value:'fill'}]}
              onChange={value=>update({fill:value==='fill'})}/>
          </Field>
          {!art&&<>
            <Field label="正文样式" hint="记住导出字体和字号，使用本机可用字体。长文可换图上文下。">
              <Segmented<Typeface> aria-label="导出字体" value={layout.face??'song'} style={{marginBottom:8}}
                options={faceOptions.map(o=>({...o,label:<span style={{fontFamily:typefaces[o.value].family}}>{o.label}</span>}))}
                onChange={face=>setTypography({...typography,face})}/>
              <br/>
              <Space wrap>
                <Segmented aria-label="导出字号" value={scale} options={outputSizes}
                  onChange={scale=>setTypography({...typography,scale})}/>
                {split&&!layout.ruby&&<Checkbox checked={layout.splitText??video} onChange={e=>update({splitText:e.target.checked})}>长文分张</Checkbox>}
                <Checkbox checked={layout.ruby??false} onChange={e=>update({ruby:e.target.checked})}>正文注音</Checkbox>
              </Space>
              {layout.ruby&&<p className="hint">请校对多音字。气泡和画内留白的正文会排到图下。</p>}
            </Field>
            <Field label="封面">
              <Space.Compact block>
                <Input aria-label="封面标题" value={layout.title} maxLength={60} placeholder="封面标题"
                  onChange={e=>update({title:e.target.value})}/>
                <Select aria-label="封面插图" style={{minWidth:125}} value={cover}
                  onChange={cover=>update({cover})} options={book.pages.map((p,i)=>({value:i,label:'用第 '+p.num+' 页'}))}/>
              </Space.Compact>
              <Input aria-label="封面副标题" style={{marginTop:6}} value={layout.subtitle} maxLength={40} placeholder="副标题或署名（选填）"
                onChange={e=>update({subtitle:e.target.value})}/>
            </Field>
            <Collapse size="small" items={[{key:'extra',label:'附加页（选填）',children:<>
              <p className="hint">在正文后另加寄语、问题或其他内容，使用书中已有插画。留空不导出。</p>
              {extras.map((e,i)=><Field key={i} label={'附页 '+(i+1)} action={<Space>
                <Select size="small" aria-label={'附页'+(i+1)+'插图'} value={e.index} onChange={index=>updateExtra(i,{index})}
                  options={book.pages.map((p,j)=>({value:j,label:'插画 '+p.num}))}/>
                <Button size="small" type="text" danger onClick={()=>{update({extras:extras.filter((_,j)=>j!==i)});locate({page:0,part:0})}}>移除</Button>
              </Space>}>
                <Input.TextArea aria-label={'附页'+(i+1)+'文字'} autoSize={{minRows:2,maxRows:6}} value={e.text} onChange={event=>updateExtra(i,{text:event.target.value})}/>
              </Field>)}
              <Button size="small" onClick={()=>update({extras:[...extras,{index:book.pages.length-1,text:''}]})}>添加一页</Button>
            </>} ]}/>
          </>}
          {social&&<Collapse size="small" items={[{key:'post',label:'发布文案',children:<>
            <Field label="发布标题"><Input value={title} maxLength={120} onChange={e=>setTitle(e.target.value)}/></Field>
            <Field label="描述"><Input.TextArea rows={3} value={intro} maxLength={1000} onChange={e=>describe(e.target.value)}/></Field>
            <Field label="话题"><Input value={tags} onChange={e=>tag(e.target.value)}/></Field>
          </>} ]}/>}
          <Checkbox checked={originals} onChange={e=>include(e.target.checked)}>另附未裁切的无字原图</Checkbox>
          <p className="hint">包含{seconds>0?'无声 MP4、':''}逐页 JPG、可编辑正文、尺寸清单{print?'、内页 PDF'+(art?'':' 和封面样张'):video?'':' 和整本 PDF'}{social?'、发布文案':''}{split&&!layout.ruby&&!art&&(layout.splitText??video)?'。长段落可能拆成多张':''}。</p>
        </div>
      </div>
    </ConfigProvider>
  </Modal>
}
