// 与单独打开的阅读文件共用每个版本的页码。
type ReaderSync={get:(id:string)=>number|undefined;put:(id:string,page:number)=>void}
let sync:ReaderSync|undefined
export function syncReading(value:ReaderSync){sync=value}
const pageKey=(id:string)=>'reading:/books/'+id+'/index.html'
const editionKey=(storyId:string)=>'reading-edition:'+storyId

export function lastEdition(storyId:string){
  try{return localStorage.getItem(editionKey(storyId))}catch{return null}
}
export function bookmark(id:string,total:number){
  try{
    const page=sync?.get(id)??Number(localStorage.getItem(pageKey(id)))
    return Number.isInteger(page)&&page>1&&page<=total?page:0
  }catch{return 0}
}
export function rememberPage(storyId:string,id:string,page:number){
  sync?.put(id,page)
  try{
    localStorage.setItem(pageKey(id),String(page))
    localStorage.setItem(editionKey(storyId),id)
  }catch{}
}
export function forgetEdition(storyId:string,id:string){
  try{
    localStorage.removeItem(pageKey(id))
    localStorage.removeItem('reading-position:'+id)
    if(lastEdition(storyId)===id)localStorage.removeItem(editionKey(storyId))
  }catch{}
}
