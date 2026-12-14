import { createRoot } from 'react-dom/client'
import 'katex/dist/katex.min.css'
import './styles/tokens.css'
import './styles/base.css'
import '@cn/design/toast.css'
import './styles/library.css'
import './styles/dialogs.css'
import './styles/ai.css'
// 对话那一格的底子（消息列表、回答正文的 Markdown）：和画布笔记同一份
import '@cn/ai-chat/chat.css'
import './styles/aichat.css'
import './styles/reader.css'
import './styles/explain.css'
import './styles/ideas.css'
import './styles/settings.css'
import './styles/onboarding.css'
import './styles/print.css'
import './styles/crash.css'
import { App } from './App'
import { installCrash, WindowGuard } from './components/Crash'
import { rootErrors } from '@cn/design/crash'
import { PrintView } from './components/PrintView'
import { SettingsPage } from './components/SettingsPage'
import { uiLang } from '@shared/i18n'
import { ON_WIN } from '@shared/kbd'

// 界面语言写到 <html lang>：断词、字体回退跟着走，样式里也按它给长词多的语言放宽列（library.css）
document.documentElement.lang = uiLang() === 'zh' ? 'zh-Hans' : uiLang()

// Windows：没有红绿灯、没有毛玻璃，右上角是系统的窗口按钮（样式里按 .platform-win 调）
if (ON_WIN) document.documentElement.classList.add('platform-win')

// 主题：主进程 nativeTheme.themeSource 决定跟随系统还是固定，这里按 prefers-color-scheme 设 data-theme
const mq = window.matchMedia('(prefers-color-scheme: dark)')
const printing = location.hash.startsWith('#print')
// 导出 PDF 一律浅色
const applyTheme = (): void => document.documentElement.setAttribute('data-theme', mq.matches && !printing ? 'dark' : 'light')
applyTheme()
mq.addEventListener('change', applyTheme)

// 出错兜底（task-h0ybb）：整棵树包一层错误边界，出错页代替整窗空白；React 根的出错回调、没接住的异常都记进 main.log，带组件栈
installCrash()
const root = createRoot(document.getElementById('root')!, rootErrors(location.hash.startsWith('#settings') ? 'settings' : 'window'))
root.render(<WindowGuard>{location.hash.startsWith('#settings') ? <SettingsPage /> : printing ? <PrintView /> : <App />}</WindowGuard>)
