/**
 * 出错兜底（task-h0ybb，0.2.7 用户点右栏开关整窗变空）：React 渲染里一抛错，没有错误边界时整棵树卸掉，
 * 窗口只剩红黄绿三个按钮，毛玻璃透出后面一团模糊的灰。
 * - WindowGuard 包整个窗口：出错页「出错了」+「重新载入」「打开日志文件夹」+ 原始输出。
 * - PanelGuard 包阅读页的一块（左栏、中栏、右栏）：只那一块换成出错卡「这一块出错了 · 重新载入这一块」，别的照常能用。
 * 错误边界、报日志、测试注入和画布笔记同一套（@cn/design/crash）；样子、文字是 ParaRead 自己的（lucide 图标、ParaRead 的 token 和语言表）。
 * 测试模式（E2E=1）下 window.prTestCrash(area, 'throw' | 'loop') 让那一块在渲染时抛错。
 */
import { ChevronDown, ChevronRight, CircleAlert, Check, Copy, FolderOpen, RotateCw } from 'lucide-react'
import { Fragment, type ReactNode, useState } from 'react'
import { armTestCrash, Boom, Catch, type Caught, crashSummary, setCrashReporter, watchGlobalErrors } from '@cn/design/crash'
import { t } from '@shared/i18n'
import { api } from '../api'

/** main.tsx 画第一次之前调：报到主进程的 main.log；没接住的异常也记；测试模式挂上注入 */
export function installCrash(): void {
  setCrashReporter((r) => api.crashReport(r))
  watchGlobalErrors()
  if (api.e2e) (window as unknown as { prTestCrash: typeof armTestCrash }).prTestCrash = armTestCrash
}

const summary = (area: string, c: Caught): string => crashSummary(area, c, { where: t('出错的地方：'), comps: t('组件：') })

/** 「查看原始输出 ›」：点开是等宽的原文，能选能拷 */
function Detail({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  return (
    <div className="crash-detail">
      <div className="crash-detail-row">
        <button className="crash-tg" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? t('收起原始输出') : t('查看原始输出')}
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
        {open && (
          <button className="crash-tg" onClick={() => void navigator.clipboard.writeText(text).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>
            {copied ? <Check size={12} /> : <Copy size={12} />}
            {copied ? t('已拷贝') : t('拷贝')}
          </button>
        )}
      </div>
      {open && (
        <pre className="crash-raw" data-testid="crash-raw">
          {text}
        </pre>
      )}
    </div>
  )
}

function CrashPage({ caught }: { caught: Caught }) {
  return (
    <div className="crash-page" role="alert" data-testid="crash-page">
      <div className="crash-drag drag" />
      <div className="crash-box">
        <h1 className="crash-head">
          <CircleAlert size={16} className="crash-ic" />
          {t('出错了')}
        </h1>
        <div className="crash-acts">
          <button className="btn primary" onClick={() => void api.crashReload()}>
            <RotateCw size={14} />
            {t('重新载入')}
          </button>
          <button className="btn" onClick={() => void api.crashRevealLog()}>
            <FolderOpen size={14} />
            {t('打开日志文件夹')}
          </button>
        </div>
        <Detail text={summary(t('整个窗口'), caught)} />
      </div>
    </div>
  )
}

/** 包整个窗口 */
export function WindowGuard({ children }: { children: ReactNode }) {
  return (
    <Catch area="window" fallback={(c) => <CrashPage caught={c} />}>
      <Boom area="window" />
      {children}
    </Catch>
  )
}

/**
 * 包一块（area 记进日志和测试注入，label 写在原始输出「出错的地方」里）。「重新载入这一块」把这一块整个重新挂一遍，
 * 里面的状态从头来（对话、笔记都从主进程重新读）。
 */
export function PanelGuard({ area, label, children }: { area: string; label: string; children: ReactNode }) {
  const [n, setN] = useState(0)
  return (
    <Catch
      area={area}
      fallback={(c, reset) => (
        <div className="crash-card" role="alert" data-testid="panel-crash" data-area={area}>
          <div className="crash-card-t">
            <CircleAlert size={12} className="crash-ic" />
            <span>{t('这一块出错了')}</span>
            <span className="crash-dot">·</span>
            <button className="crash-link" onClick={() => (setN((x) => x + 1), reset())}>
              {t('重新载入这一块')}
            </button>
          </div>
          <Detail text={summary(label, c)} />
        </div>
      )}
    >
      <Fragment key={n}>
        <Boom area={area} />
        {children}
      </Fragment>
    </Catch>
  )
}
