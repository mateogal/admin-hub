import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { savedTheme, setTheme } from './ui.tsx'
import './style.css'
setTheme(savedTheme())
createRoot(document.getElementById('root')!).render(<App />)
