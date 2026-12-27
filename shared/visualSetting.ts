// 这些是全书适用的造型规则，不要求每幅画画出所有角色或建筑。
export const settingFields=[
  {key:'period',label:'时代与地域',example:'例如，当代中国乡村，春末的田野'},
  {key:'wardrobe',label:'服装与造型',example:'例如，小动物保留自然毛色和体态，用神态和姿势表现情绪'},
  {key:'places',label:'环境与器物',example:'例如，自然草地、浅色泥土，建筑以白墙灰瓦为主'}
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
  return marker+settingFields.map(({key,label})=>label+'：'+value[key].replace(/[。；]+$/u,'')).join('；')+
    '。以上仅规定画风、年代与造型，适用于配角和远处路人。服饰或器物风格冲突时以全书设定为准。具体物件是否出现、位置及状态以本页为准。'
}
export function withoutSetting(prompt:string){
  return prompt.split('\n').filter(line=>!line.trimStart().startsWith(marker)).join('\n').trim()
}
export function withSetting(prompt:string,value?:VisualSetting){
  return value?settingLine(value)+'\n'+withoutSetting(prompt):prompt
}
