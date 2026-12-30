// 仅在本标签保存未收到回执的操作号。键只含请求摘要，不写入故事、参考图或请求头。
const memory=new Map<string,string>()
export async function receipt(scope:string,input:unknown){
  const bytes=new TextEncoder().encode(JSON.stringify(input))
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  const key='picture-book:pending:'+scope+':'+Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')
  let operation=memory.get(key)
  try{operation??=sessionStorage.getItem(key)??undefined}catch{}
  operation??=crypto.randomUUID()
  memory.set(key,operation)
  try{sessionStorage.setItem(key,operation)}catch{}
  return {operation,done(){
    if(memory.get(key)===operation)memory.delete(key)
    try{if(sessionStorage.getItem(key)===operation)sessionStorage.removeItem(key)}catch{}
  }}
}
