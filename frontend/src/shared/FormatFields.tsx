import {Button,InputNumber,Segmented,Select,Space,Typography,Tooltip} from 'antd'
import {SwapOutlined} from '@ant-design/icons'
import {capabilities,formatError,outputPixels,type BookFormat} from '../../../shared/bookFormat'

export function FormatFields({value:f,onChange}:{value:BookFormat;onChange:(f:BookFormat)=>void}){
  const {print,editable}=capabilities(f)
  if(!editable)return null
  const presets=print?
    [[210,210,'方本'],[210,297,'A4'],[148,210,'A5'],[240,180,'横版'] ] as const:
    [[1080,1440,'图文 3∶4'],[1080,1080,'方形'],[1920,1080,'横屏'],[1080,1920,'竖屏']] as const
  const issue=formatError(f)
  const px=outputPixels(f)
  const unit=print?'mm':'px'
  const dimension=(label:string,key:'width'|'height')=>
    <label>{label} <InputNumber aria-label={'成品'+label} value={f[key]||null} precision={print?1:0}
      suffix={unit} style={{width:110}} onChange={v=>onChange({...f,[key]:v??0})}/></label>
  return <div className="format-fields">
    <Space wrap>
      <Segmented aria-label="插画跨页" options={[{label:'一页一图',value:'single'},{label:'两页一图',value:'spread'}]}
        value={f.spread?'spread':'single'} onChange={v=>onChange({...f,spread:v==='spread'})}/>
      <span className="hint">{f.spread?'左右共用一幅画，每幅占 2 页。尺寸按单页填写。':'每个正文页单独配图。'}</span>
    </Space>
    <Space wrap size={[8,8]}>
      <Select aria-label="常用尺寸" placeholder="常用尺寸" value={undefined} style={{width:120}} popupMatchSelectWidth={215}
        options={presets.map(([w,h,name],value)=>({value,label:name+' · '+w+' × '+h}))}
        onChange={i=>{const [width,height]=presets[Number(i)];onChange({...f,width,height})}}/>
      {dimension('宽','width')}
      <Tooltip title="切换横竖版"><Button aria-label="互换宽高" icon={<SwapOutlined/>}
        onClick={()=>onChange({...f,width:f.height,height:f.width})}/></Tooltip>
      {dimension('高','height')}
      {print&&<label>每边出血 <InputNumber aria-label="每边出血" precision={1} step={.5} value={f.bleed}
        suffix="mm" style={{width:94}} onChange={v=>onChange({...f,bleed:v??0})}/></label>}
    </Space>
    {issue?<Typography.Text type="danger">{issue}</Typography.Text>:print?
      <span className="hint">单页含出血 {px.width} × {px.height} px，按 300 PPI 排版。实际清晰度取决于原图。</span>:
      f.spread&&<span className="hint">整幅 {2*f.width} × {f.height} px，另附左右单页和 PDF。</span>}
  </div>
}
