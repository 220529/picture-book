// 这些是全书适用的造型规则，不要求每幅画画出所有角色或建筑。
export const settingFields=[
  {key:'period',label:'时代与地域',example:'如，蒸汽时代的欧洲海港小镇'},
  {key:'wardrobe',label:'服装与造型',example:'如，水手穿亚麻衬衫和帆布背心，街坊穿长裙、围裙和皮鞋'},
  {key:'places',label:'建筑与器物',example:'如，红瓦坡屋顶、石板路、木帆船和煤油灯，街上没有汽车'}
] as const
export type VisualSetting=Record<typeof settingFields[number]['key'],string>
export const settingLimit=200
export function visualSetting(raw:unknown):VisualSetting|undefined{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return
  const result={} as VisualSetting
  for(const {key} of settingFields){
    const value=(raw as Partial<VisualSetting>)[key]
    if(typeof value!=='string'||!value.trim()||value.trim().length>settingLimit)return
    result[key]=value.trim().replace(/\s+/gu,' ')
  }
  return result
}

const marker='【全书画面设定】'
export function settingLine(value:VisualSetting){
  return marker+settingFields.map(({key,label})=>label+'：'+value[key]).join('；')+
    '。以上规则适用于主角、配角、儿童、远处路人和背景。与本页服饰或器物描述冲突时，以全书设定为准。只画本页实际出现的对象。'
}
export function withoutSetting(prompt:string){
  return prompt.split('\n').filter(line=>!line.trimStart().startsWith(marker)).join('\n').trim()
}
export function withSetting(prompt:string,value?:VisualSetting){
  return value?settingLine(value)+'\n'+withoutSetting(prompt):prompt
}
