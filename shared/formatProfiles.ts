// 新增同类用途只需在这里登记。决定画幅、包装和排字的是用途能力，书稿只保存用户选定的规格。
export type FormatProfile={
  name:string
  color:string
  scenario:string
  hint:string
  sizing:'fixed'|'pixels'|'paper'
  template:'screen'|'post'|'video'|'print'|'custom'
  defaults:{width:number;height:number;bleed?:number}
}
export const profiles={
  screen:{
    name:'屏幕阅读',color:'cyan',scenario:'电脑、平板一起读',sizing:'fixed',template:'screen',
    defaults:{width:1536,height:1024},
    hint:'横屏展示更多场景，适合多人同框。可导出整本 PDF 分享，也可逐页保存。'
  },
  post:{
    name:'手机图文',color:'magenta',scenario:'抖音、图文轮播',sizing:'fixed',template:'post',
    defaults:{width:1152,height:1536},
    hint:'3∶4 竖图，适合逐张滑动阅读。全图浮字会在上部留出正文位置，导出可加副标题和互动尾页。'
  },
  video:{
    name:'竖屏短视频',color:'purple',scenario:'抖音、视频号剪辑',sizing:'fixed',template:'video',
    defaults:{width:1080,height:1920},
    hint:'为右侧按钮和底部文案留空间。导出 9∶16 竖屏图片和文案。支持的浏览器还可生成无声 MP4。'
  },
  print:{
    name:'纸质印刷',color:'gold',scenario:'交给印厂做实体书',sizing:'paper',template:'print',
    defaults:{width:210,height:210,bleed:3},
    hint:'宽高填裁好后的单页大小。出血是每边多印、裁掉的部分，先按 3 毫米预留，交印时以厂家要求为准。'
  },
  custom:{
    name:'自定义',color:'blue',scenario:'指定成品尺寸',sizing:'pixels',template:'custom',
    defaults:{width:1080,height:1440},
    hint:'按成品像素设置宽高，支持横竖互换。生图使用接近的画幅，导出可保留整幅画或居中裁切。'
  }
} satisfies Record<string,FormatProfile>

export type Kind=keyof typeof profiles
export type BookFormat={kind:Kind;width:number;height:number;bleed?:number;spread?:boolean}
export const kinds=Object.keys(profiles) as Kind[]
function indexByKind<T>(select:(kind:Kind)=>T){
  return Object.fromEntries(kinds.map(k=>[k,select(k)])) as Record<Kind,T>
}
export const formats=indexByKind<BookFormat>(kind=>({kind,...profiles[kind].defaults}))
export const names=indexByKind(kind=>profiles[kind].name)

export function capabilities(f:BookFormat){
  const {sizing,template}=profiles[f.kind]
  const print=sizing==='paper'
  const editable=sizing!=='fixed'
  const video=template==='video',post=template==='post'
  const split=video||sizing==='pixels'&&!f.spread&&f.width<f.height
  return {print,editable,video,post,template,social:post||split,split}
}
