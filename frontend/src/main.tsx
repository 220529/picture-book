import {createRoot} from 'react-dom/client'
import {App,ConfigProvider} from 'antd'
import zhCN from 'antd/locale/zh_CN'
import {theme} from './app/theme'
import {LibraryApp} from './app/LibraryApp'
import 'antd/dist/reset.css'
import './app/layout.css'

createRoot(document.getElementById('root')!).render(
  <ConfigProvider locale={zhCN} theme={theme}>
    <App><LibraryApp/></App>
  </ConfigProvider>
)
