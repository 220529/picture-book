import {useState} from 'react'
import {Button,InputNumber,Modal,Segmented,Space,Typography} from 'antd'
import type {Manuscript,Preview} from '../api'
import {wordCount,readingBudget,pageDensity} from '../../../shared/readingDensity'
import {CondenseStory} from './CondenseStory'
import type {TextChoice} from '../shared/catalog'
import {suggestEnds,type Pagination} from '../../../shared/pagination'

type Props={
  text:Manuscript;units:string[];issue:string;spread:boolean;print:boolean
  onChange:(changes:Pagination & Pick<Manuscript,'adapt'>)=>void
  actual?:Preview;target?:TextChoice;apply:(story:string)=>void;restore?:()=>void
}
export function PageCount({text,units,issue,spread,print,onChange,target,apply,restore,actual}:Props){
  const [cuts,set]=useState<number[]>()
  const {targetPages:total,pageEnds}=text
  const fixed=total!==undefined
  const images=total?(spread?total/2:total):0
  const adapt=text.adapt!==false
  const average=images?Math.ceil(wordCount(text.story)/images):0
  const [shortening,shorten]=useState(false)
  const {high}=readingBudget(text.audience)
  const planned=pageEnds&&!issue?pageEnds.map((n,i)=>units.slice(pageEnds[i-1]??0,n).join('')):undefined
  const final=actual?.pages.map(p=>p.text)??planned
  const density=final?pageDensity(final,text.audience):undefined
  const dense=density?density.max>high:average>high
  const estimate=cuts&&pageDensity(cuts.map((end,i)=>units.slice(cuts[i-1]??0,end).join('')),text.audience)
  const presets=spread?[10,12,14,16]:[10,12,15,16]
  const change=(targetPages?:number)=>onChange({targetPages,pageEnds:undefined})
  return <div className="page-count">
    <Space wrap size={[10,6]}>
      <strong>正文页数</strong>
      <Segmented aria-label="分页方式" value={fixed?'fixed':'auto'}
        options={[{label:'按情节分页',value:'auto'},{label:'指定页数',value:'fixed'}]}
        onChange={v=>change(v==='fixed'?12:undefined)}/>
      {fixed&&<>
        <InputNumber aria-label="指定正文页数" value={total||null} style={{width:100}} suffix="页"
          step={spread?2:1} precision={0} onChange={v=>change(v??0)}/>
        <Space.Compact>
          {presets.map(n=><Button key={n} size="small" type={total===n?'primary':'default'} onClick={()=>change(n)}>{n} 页</Button>)}
        </Space.Compact>
      </>}
    </Space>
    <Space wrap size={[10,6]}>
      <strong>共读文字</strong>
      <Segmented aria-label="共读文字" value={adapt?'adapt':'original'}
        options={[{label:'适龄改写',value:'adapt'},{label:'保留原文',value:'original'}]}
        onChange={v=>onChange({adapt:v==='adapt'})}/>
    </Space>
    <div className="hint" aria-live="polite">
      {issue?<Typography.Text type="danger">{issue}</Typography.Text>:<>
        {fixed&&!!units.length&&<>
          <span>{images} 幅插画。</span>
          {(actual||!adapt)&&<>
            <span>{actual?.original?'共读稿':'原文'}平均每{spread?'跨页':'页'}约 {actual&&density?Math.round(density.words/images):average} 字。</span>
            {density&&<span>最多一幅 {density.max} 字。</span>}
            {dense&&<Typography.Text type="warning">{density?density.over+' 幅偏密':'正文偏密'}，建议试读确认。</Typography.Text>}
          </>}
          {!adapt&&target&&text.story.length<=6000&&wordCount(text.story)>images*2&&<Button size="small" type="link" onClick={()=>shorten(true)}>AI 精简</Button>}
          <Button size="small" type="link" onClick={()=>set(pageEnds??actual?.outline.pages.map(p=>p.end)??suggestEnds(units,images,text.audience))}>
            {pageEnds?'调整已锁定分页':'预览分页'}
          </Button>
          {pageEnds&&<Button size="small" type="link" onClick={()=>change(total)}>解除锁定</Button>}
        </>}
        {pageEnds?'沿用已锁定的翻页点。':fixed?'AI 在指定页数内按情节安排翻页。':'AI 通读故事，按情节转折决定页数，每幅画讲一个关键瞬间。'}
        {adapt?'按年龄改写成共读稿，保留原稿供对照。':'正文逐字保留，长段落可能需要滚动阅读。'}
        {spread?(print?'每幅占左右两页，印刷另加 1 页扉页。':'每幅占左右两页，可导出整幅和单页。'):print?'封面、扉页另计。':''}
      </>}
    </div>
    {restore&&<Button size="small" type="link" onClick={restore}>恢复精简前原文</Button>}
    {shortening&&target&&<CondenseStory text={text} images={images} target={target} close={()=>shorten(false)}
      apply={story=>{shorten(false);apply(story)}}/>}
    {cuts&&estimate&&<Modal title={'分页预览 · '+total+' 页正文'} open width={690} onCancel={()=>set(undefined)}
      onOk={()=>{onChange({pageEnds:cuts});set(undefined)}} okText="锁定这组分页" cancelText="取消">
      <p className="hint">{actual?'按当前分镜展示原文范围。':'本地按标点和篇幅试排，仅供手动调整。'}锁定后 AI 沿用这些翻页点，未锁定时由 AI 分析故事线。{adapt&&'共读稿会在分镜时逐段编写。'}</p>
      <p className="hint" aria-live="polite">共 {estimate.words} 字，最多一幅 {estimate.max} 字。{estimate.over>0&&
        <Typography.Text type="warning">有 {estimate.over} 幅超过 {high} 字，可移到相邻页或返回精简。</Typography.Text>}</p>
      <div className="cut-list">{cuts.map((end,i)=>{
        const start=cuts[i-1]??0
        const paragraph=units.slice(start,end).join('').trim()
        function shift(delta:number){set(cuts!.map((n,j)=>j===i?n+delta:n))}
        return <div key={i}>
          <div className="row">
            <strong>{spread?'正文第 '+(2*i+1)+'–'+(2*i+2)+' 页':'正文第 '+(i+1)+' 页'} · <Typography.Text type={estimate.counts[i]>high?'warning':undefined}>{estimate.counts[i]} 字</Typography.Text></strong>
            {i<cuts.length-1&&<Space size={4}>
              <Button size="small" disabled={end===start+1} onClick={()=>shift(-1)}>末段移到下页</Button>
              <Button size="small" disabled={end+1===cuts[i+1]} onClick={()=>shift(1)}>移入下页首段</Button>
            </Space>}
          </div>
          <p>{paragraph}</p>
        </div>
      })}</div>
    </Modal>}
  </div>
}
