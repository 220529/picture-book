import {jsonFile} from './storage.mjs'
import {Notice} from './errors.ts'
import {groups,validTypography,type ReadingText,type TextGroup} from '../shared/typography.ts'

type Preferences=Partial<Record<TextGroup,ReadingText>>

// 仅接受已知设置。每次局部修改前读取其余分组，原子替换文件，损坏的配置留给用户修复。
export function preferences(root:string){
  const file=jsonFile(root,'preferences.json')
  function read():Preferences{
    try{
      const data=file.read()
      if(!data||Array.isArray(data)||typeof data!=='object')throw Error()
      for(const [key,value] of Object.entries(data)){
        const group=groups.find(k=>k===key)
        if(!group||!validTypography(group,value)||Object.keys(value).some(k=>k!=='face'&&k!=='scale'))throw Error()
      }
      return data
    }catch{
      throw new Notice('无法读取 preferences.json，请检查文件格式，原设置已保留。')
    }
  }
  return ({scope,value}:{scope:TextGroup;value?:ReadingText})=>{
    if(!groups.includes(scope))throw new Notice('请选择有效的偏好分组。')
    const prefs=read()
    if(value!==undefined){
      if(!validTypography(scope,value))throw new Notice('请选择有效的字体和字号。')
      prefs[scope]={face:value.face,scale:value.scale}
      try{file.write(prefs)}
      catch{throw new Notice('无法保存 preferences.json，请检查目录权限。')}
    }
    return {value:prefs[scope]}
  }
}
