import {Module,type DynamicModule} from '@nestjs/common'
import {APP_FILTER} from '@nestjs/core'
import {Database} from '../adapters/db.js'
import {FileStore} from '../adapters/storage.js'
import {Identity} from '../modules/identity.js'
import {SessionService} from './session.service.js'
import {ProblemFilter} from './problem.filter.js'
import {BooksController} from './books.controller.js'
import {AccountController} from './account.controller.js'
import {AdminController} from './admin.controller.js'
import {WritingController} from './writing.controller.js'
import {TasksController} from './tasks.controller.js'
import {ExportsController} from './exports.controller.js'
import {WebController} from './web.controller.js'

@Module({})
class RuntimeModule {
  static register(db:Database,files:FileStore):DynamicModule {
    return {
      module:RuntimeModule,global:true,
      providers:[{provide:Database,useValue:db},{provide:FileStore,useValue:files},Identity,SessionService],
      exports:[Database,FileStore,Identity,SessionService]
    }
  }
}

@Module({controllers:[AccountController,AdminController]})
class AccountsModule {}

@Module({controllers:[BooksController,WritingController]})
class LibraryModule {}

@Module({controllers:[TasksController,ExportsController]})
class TasksModule {}

@Module({
  imports:[AccountsModule,LibraryModule,TasksModule],
  providers:[{provide:APP_FILTER,useClass:ProblemFilter}],
  // 热更新时由 Vite 提供页面，无需先构建 dist/web。
  controllers:process.env.PB_STAGE!=='isolated'&&process.env.PB_VITE==='1'?[]:[WebController]
})
export class AppModule {
  static register(db:Database,files:FileStore):DynamicModule {
    return {module:AppModule,imports:[RuntimeModule.register(db,files)]}
  }
}
