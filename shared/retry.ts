// 前后端按相同页序核对确认范围。已成功的插图只有在后一次重画失败时才需替换。
export function retryScope(pages:{num:number;image?:string|null;error?:string|null}[],reviews:{num:number;job:number}[]){
  const jobs=new Map(reviews.map(({num,job})=>[num,job]))
  const retryPages:number[]=[],replace:number[]=[],unknown:{num:number;job:number}[]=[]
  for(const {num,image,error} of pages){
    const job=jobs.get(num)
    if(image&&!error&&job===undefined)continue
    retryPages.push(num)
    if(image)replace.push(num)
    if(job!==undefined)unknown.push({num,job})
  }
  return {retryPages,replace,retryReviews:unknown.length?unknown:undefined}
}
