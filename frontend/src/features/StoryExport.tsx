import {useEffect,useMemo,useRef,useState} from 'react'
import {Alert,App,Button,Checkbox,Input,Modal,Progress,Segmented,Select} from 'antd'
import {DownloadOutlined} from '@ant-design/icons'
import {api,reason,type Book,type Detail} from '../api'
import {Field} from '../shared/Controls'
import {download,exportStory,renderSheet,sheets,type Format,type Typesetting} from './storyCards'

const changed=(book:Book)=>JSON.stringify([book.title,...book.pages.map(p=>[p.num,p.text,p.image])])
export function StoryExport({book,disabled,size}:{book:Book;disabled:boolean;size?:string}){
  const {message}=App.useApp()
  const [opened,open]=useState(false)
  const portrait=size==='1024x1536'||size==='1152x2048'
  const [height,resize]=useState<Format>(portrait?1920:1440)
  const [layout,setLayout]=useState<Typesetting>({floating:book.layout==='float',fill:portrait,positions:{}})
  const [spots,setSpots]=useState<number>()
  const [cover,pick]=useState(0)
  const [index,move]=useState(0)
  const [title,setTitle]=useState('《'+book.title+'》')
  const [intro,describe]=useState(()=>{
    const first=book.pages.map(p=>p.text).join('').trim().match(/^.{1,90}?[。？！…!?][”’」』]?/u)?.[0]
    return [first,'一起翻开这本故事书，猜猜接下来会发生什么。'].filter(Boolean).join('\n')
  })
  const [tags,tag]=useState('#亲子共读 #儿童绘本')
  const [originals,include]=useState(false)
  const [step,advance]=useState<number>()
  const [error,fail]=useState('')
  const preview=useRef<HTMLDivElement>(null)
  const [snapshot,select]=useState(book)
  const cards=useMemo(()=>opened?sheets(snapshot,cover):[],[opened,snapshot,cover])
  const busy=step!==undefined
  const count=cards.length+(originals?snapshot.pages.length:0)
  useEffect(()=>{
    if(!opened)return
    let stale=false
    fail('')
    preview.current?.replaceChildren()
    setSpots(undefined)
    renderSheet(snapshot,cards,index,height,layout).then(a=>{
      if(stale)return
      if(a.dataset.positions!==undefined)setSpots(Number(a.dataset.positions))
      a.setAttribute('aria-label',cards[index].lines.join(''))
      preview.current?.replaceChildren(a)
    }).catch(e=>{if(!stale)fail(reason(e))})
    return ()=>{stale=true}
  },[opened,snapshot,cards,index,height,layout])
  async function save(){
    if(busy||disabled)return
    advance(0)
    fail('')
    try{
      const verify=async()=>{
        const fresh=await api<Detail>('book/'+snapshot.id)
        if(fresh.progress||fresh.task?.finished===null||fresh.reviews.length||changed(fresh.book)!==changed(snapshot))
          throw Error('绘本内容或任务状态已变化，请刷新详情再导出。')
      }
      await verify()
      const post=[title.trim(),intro.trim(),tags.trim(),'发布时请主动声明 AI 生成内容，并核对配乐的使用范围。'].join('\r\n\r\n')
      const file=await exportStory(snapshot,cards,height,post,originals,advance,layout)
      await verify()
      download(file,snapshot.title+'-'+snapshot.style.split('，')[0]+'-'+height+(originals?'-素材包':'-手机图文')+'.zip')
      message.success('已发起下载。解压后按图片编号顺序发布。')
    }catch(e){fail(reason(e))}finally{advance(undefined)}
  }
  return <>
    <Button icon={<DownloadOutlined/>} disabled={disabled} onClick={()=>{select(book);move(0);open(true)}}>导出手机图文</Button>
    {opened&&<Modal open width={790} title={'导出手机图文 · '+snapshot.title} onCancel={()=>open(false)}
      closable={!busy} mask={{closable:false}} keyboard={!busy} cancelButtonProps={{disabled:busy}} cancelText="关闭"
      okText="下载 ZIP" confirmLoading={busy} okButtonProps={{disabled:disabled||!title.trim()}} onOk={save}>
      <div className="story-export">
        <div>
          <div className="sheet-preview" ref={preview}/>
          {layout.floating&&spots===0&&<div className="hint">这张图留白不足，正文已移到图下。</div>}
          {layout.floating&&spots!==undefined&&spots>1&&<Button type="link" disabled={busy}
            onClick={()=>setLayout({...layout,positions:{...layout.positions,[index]:((layout.positions[index]??0)+1)%spots}})}>
            换个文字位置</Button>}
          <div className="row group-actions">
            <Button disabled={index===0||busy} onClick={()=>move(index-1)}>上一张</Button>
            <strong>{index?index+' / '+(cards.length-1):'封面'}</strong>
            <Button disabled={index>=cards.length-1||busy} onClick={()=>move(index+1)}>下一张</Button>
          </div>
        </div>
        <div>
          <Field label="成品尺寸" hint={'1080 × '+height+' 像素 · '+cards.length+' 张（含封面）'}>
            <Segmented disabled={busy} value={height} options={[{label:'图文 3∶4',value:1440},{label:'全屏 9∶16',value:1920}]}
              onChange={v=>{resize(v as Format);setLayout({...layout,positions:{}})}}/>
          </Field>
          <Field label="图文排版">
            <Segmented disabled={busy} value={layout.floating?'float':'below'}
              options={[{label:'全图浮字',value:'float'},{label:'图上文下',value:'below'}]}
              onChange={value=>setLayout({...layout,floating:value==='float'})}/>
          </Field>
          {layout.floating&&<Field label="画面范围" hint={layout.fill?'画幅不同时会居中裁切，请逐张检查主体。':'按原比例保留整幅画，空余处用柔化的背景填满。'}>
            <Segmented disabled={busy} value={layout.fill?'fill':'fit'}
              options={[{label:'铺满画面',value:'fill'},{label:'完整原图',value:'fit'}]}
              onChange={value=>setLayout({...layout,fill:value==='fill',positions:{}})}/>
          </Field>}
          <Field label="封面插图"><Select disabled={busy} value={cover} onChange={v=>{pick(v);move(0);setLayout({...layout,positions:{...layout.positions,0:0}})}} options={
            snapshot.pages.map((p,i)=>({value:i,label:'第 '+p.num+' 页'}))}/></Field>
          <Field label="发布标题"><Input disabled={busy} value={title} maxLength={120} onChange={e=>setTitle(e.target.value)}/></Field>
          <Field label="描述"><Input.TextArea rows={3} disabled={busy} value={intro} maxLength={1000} onChange={e=>describe(e.target.value)}/></Field>
          <Field label="话题"><Input disabled={busy} value={tags} onChange={e=>tag(e.target.value)}/></Field>
          <Checkbox disabled={busy} checked={originals} onChange={e=>include(e.target.checked)}>另附当前版无字原图和故事正文</Checkbox>
          <p className="hint">留白不足时文字移到图下，长段会分张。按序上传 images 里的图片，文案见 post.txt。可在抖音另选配乐，请使用平台的 AI 内容声明。</p>
        </div>
      </div>
      {busy&&<Progress percent={Math.floor(step*100/count)}/>}
      {error&&<Alert type="error" title={error}/>}
    </Modal>}
  </>
}
