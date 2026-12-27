import {connect} from './database.mjs'
import {bootstrap} from './identity.ts'
import {factors} from './security.mjs'
if(!process.stdout.isTTY) throw Error('请在独立的交互终端完成初始化，禁止重定向凭证。')
const f=await factors(process.env.BOOK_FACTOR_KEY)
const db=await connect(process.env.BOOK_MIGRATION_URL,1)
try {
  const {seed,code}=await db.tx(q=>bootstrap(q,process.argv[2],f))
  console.log('请将以下密钥录入验证器（TOTP，6 位，30 秒），在 24 小时内激活管理员。')
  console.log('验证器密钥',seed,'\n激活码',code)
} finally {await db.close()}
