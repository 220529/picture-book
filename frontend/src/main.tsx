import {createRoot} from 'react-dom/client'
import {Root} from './app/Root'
import {LibraryApp} from './app/LibraryApp'

createRoot(document.getElementById('root')!).render(<Root><LibraryApp/></Root>)
