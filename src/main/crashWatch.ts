/**
 * 窗口出了事都记进 main.log，并给一个重新载入的办法（task-h0ybb：0.2.7 用户点右栏开关后整窗只剩红黄绿，
 * main.log 里一行都没有，因为以前界面的报错、页面进程没了、卡住都不记）。
 * - 界面报上来的（错误边界接住的、React 根的出错回调、没接住的异常）：写法和画布笔记同一份（@cn/design/crash-report 的 formatReport）。
 * - 页面进程没了（render-process-gone）：记一行，弹提示「重新载入 / 关闭窗口」。
 * - 没有响应（unresponsive）：记一行，弹提示「等待 / 重新载入」；又有响应了提示自己收起。
 * 只记错误和堆栈，不记论文、笔记、对话内容。
 */
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { formatReport } from '@cn/design/crash-report'
import { t } from '../shared/i18n'

/** 一分钟最多记几条界面报上来的（渲染里一个错一秒报几百次时不把日志写爆） */
const PER_MINUTE = 60

export function setupCrashLog(log: (msg: string) => void, logFile: string): void {
  let minute = -1
  let count = 0
  let dropped = 0
  ipcMain.on('crash:report', (e, r: unknown) => {
    if (!BrowserWindow.fromWebContents(e.sender)) return
    const f = formatReport(r)
    if (!f) return
    const m = Math.floor(Date.now() / 60000)
    if (m !== minute) {
      if (dropped) log(`[log] 上一分钟太多了，省略了 ${dropped} 条`)
      minute = m
      count = 0
      dropped = 0
    }
    if (++count > PER_MINUTE) return void dropped++
    log(`[${f.what}] ${f.text.replace(/\n/g, '\n  ')}`)
  })
  ipcMain.handle('crash:reload', (e) => e.sender.reload())
  ipcMain.handle('crash:revealLog', () => shell.showItemInFolder(logFile))
  app.on('child-process-gone', (_e, d) => {
    if (d.reason !== 'clean-exit') log(`[child-process-gone] ${d.type}${d.name ? ` (${d.name})` : ''} reason=${d.reason} exitCode=${d.exitCode}`)
  })
}

/** 每建一个窗口接一次（主窗口、设置窗口） */
export function watchWindow(w: BrowserWindow, what: string, log: (msg: string) => void): void {
  const wc = w.webContents
  /** 没有响应时选了「重新载入」：是我们自己结束的页面进程，不再问一遍 */
  let killing = false
  wc.on('preload-error', (_e, path, err) => log(`[preload-error] ${what} ${path}\n  ${err?.stack ?? String(err)}`))
  wc.on('did-fail-load', (_e, code, desc, url, mainFrame) => {
    if (mainFrame) log(`[did-fail-load] ${what} ${code} ${desc} ${url}`)
  })
  wc.on('render-process-gone', (_e, d) => {
    log(`[render-process-gone] ${what} reason=${d.reason} exitCode=${d.exitCode}`)
    // 退出软件、关窗口时是 clean-exit，不问
    if (d.reason === 'clean-exit' || w.isDestroyed()) return
    // 没有响应时选了「重新载入」：页面进程是我们结束的，等它真没了再载入（结束和载入写在一起时载入会落到正要退出的那个进程上，页面回不来）
    if (killing) {
      killing = false
      return wc.reload()
    }
    void dialog
      .showMessageBox(w, { type: 'warning', message: t('窗口出错了'), detail: t('页面进程意外退出（{0}）。', d.reason), buttons: [t('重新载入'), t('关闭窗口')], defaultId: 0, cancelId: 1 })
      .then(({ response }) => {
        if (w.isDestroyed()) return
        log(`[render-process-gone] ${what} ${response === 0 ? '重新载入' : '关闭窗口'}`)
        if (response === 0) wc.reload()
        else w.close()
      })
  })
  let asking: AbortController | null = null
  w.on('unresponsive', () => {
    log(`[unresponsive] ${what} 没有响应`)
    if (asking) return
    const ask = (asking = new AbortController())
    void dialog
      .showMessageBox(w, { type: 'warning', message: t('窗口没有响应'), buttons: [t('继续等待'), t('重新载入')], defaultId: 0, cancelId: 0, signal: ask.signal })
      .then(({ response }) => {
        if (asking === ask) asking = null
        if (response !== 1 || w.isDestroyed()) return
        log(`[unresponsive] ${what} 重新载入`)
        // 卡死的页面 reload 等不到它让出来：先结束页面进程，进程没了（render-process-gone）再载入
        killing = true
        wc.forcefullyCrashRenderer()
      })
  })
  w.on('responsive', () => {
    log(`[responsive] ${what} 又有响应了`)
    asking?.abort()
    asking = null
  })
}
