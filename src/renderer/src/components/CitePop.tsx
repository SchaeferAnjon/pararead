// 正文里引用编号的小卡（2026-12-14 task-ewzem 方向 A）：鼠标停 0.3 秒出、移开 0.2 秒收、移进小卡里不收；点编号直接转到参考文献。
// 重排、原文、对照、译文四种看法共用这一份（以前是 ReflowView 里点了才出的 CitePop）。出卡收卡（useCiteHover）、放哪（usePopPlace）在 @cn/pdf-view 的 note-card.tsx，和划线笔记卡同一套。
// 顶上「参考文献 [4]」（一处指好几条时一排数字，点哪个看哪条），题目、作者 · 出处 · 年份（先用参考文献原文拆出来的，网上查到了换成查到的，
// 有摘要放摘要），底下「转到参考文献」「拷贝」「Google 学术」；「加入文献库」「DOI」「打开」收进右上角「⋯」。
// 小卡不抢键盘（按钮按下不拿焦点，空格照旧翻页）。参考文献表里没有这一条时只写「参考文献表中未找到第 n 条。」。
import { BookOpen, Check, Copy, CornerDownRight, Ellipsis, ExternalLink, Plus, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { usePopPlace } from '@cn/pdf-view'
import { t } from '@shared/i18n'
import { refParts } from '@shared/refs'
import { api, errText, type SearchHit } from '../api'
import { showMenu } from '../lib/menu'
import { authorsShort, useToast } from '../lib/ui'

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '')

/** 作者一行：「P. Schmidt et al.」写成「P. Schmidt 等」，人多的照 authorsShort */
function authorsLine(a: string[]): string {
  const etal = a[a.length - 1] === 'et al.'
  const names = etal ? a.slice(0, -1) : a
  return etal ? t('{0} 等', names.join(', ')) : authorsShort(names)
}

export interface CitePopProps {
  /** 这一处指的几条（顶上一排数字）；只有一条时写 [n] */
  ns: string[]
  /** 正在看的那条 */
  n: string
  /** 顶上那排的字：数字体就是编号，作者-年份体是 1、2… */
  label?: (n: string) => string
  /** 参考文献原文；null 是参考文献表里没有这一条 */
  entry: { text: string } | null
  /** 小卡贴着哪（编号在屏幕上的位置）、不出哪个框 */
  anchor: () => DOMRect | null
  bounds: () => DOMRect | null
  /** 没找到这一条、但认得出参考文献表在第几页时：「转到第 3 页」 */
  missingGo?: { label: string; run: () => void } | null
  onN: (n: string) => void
  onGo: () => void
  onClose: () => void
  onOpenPaper: (id: string) => void
  onMouseEnter?: () => void
  onMouseLeave?: () => void
}

export function CitePop(props: CitePopProps) {
  const toast = useToast()
  const { entry } = props
  const [hit, setHit] = useState<SearchHit | null | undefined>(undefined)
  const [mineId, setMineId] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const pos = usePopPlace(ref, props.anchor, props.bounds)
  const parts = entry ? refParts(entry.text) : null

  useEffect(() => {
    setHit(undefined)
    setMineId(null)
    if (!entry) return
    let alive = true
    void api
      .refsLookup(entry.text)
      .then(async (h) => {
        if (!alive) return
        setHit(h)
        const mine = await api.listPapers()
        const want = norm(h?.title ?? parts?.title ?? entry.text)
        const p = mine.find((x) => (h?.doi && x.doi?.toLowerCase() === h.doi.toLowerCase()) || (norm(x.title).length > 12 && want.includes(norm(x.title).slice(0, 40))))
        if (alive) setMineId(p?.id ?? null)
      })
      .catch(() => alive && setHit(null))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry?.text])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') props.onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [props])

  const add = async (): Promise<void> => {
    if (!hit) return
    try {
      const r = await api.scholarAdd(hit)
      if (r.status === 'failed') throw new Error(r.error)
      setMineId(r.paper.id)
      toast(r.linkOnly ? t('没有开放下载的 PDF，已保存为仅链接') : t('已加入文献库'))
    } catch (e) {
      toast.error(t('加入失败：{0}', errText(e)))
    }
  }
  const link = hit?.doi ? `https://doi.org/${hit.doi}` : (hit?.url ?? null)
  const more = async (btn: Element): Promise<void> => {
    const id = await showMenu(
      [
        // 网上还没查到（或查不到）这篇时「加入文献库」点不了
        mineId ? { id: 'open', label: t('打开'), icon: <BookOpen size={16} /> } : { id: 'add', label: t('加入文献库'), icon: <Plus size={16} />, enabled: !!hit },
        ...(link ? [{ id: 'link', label: hit?.doi ? 'DOI' : t('网页'), icon: <ExternalLink size={16} /> }] : [])
      ],
      { el: btn, align: 'right' }
    )
    if (id === 'open' && mineId) props.onOpenPaper(mineId)
    if (id === 'add') void add()
    if (id === 'link' && link) window.open(link, '_blank')
  }
  const copy = (): void => {
    if (!entry) return
    void navigator.clipboard.writeText(entry.text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const title = hit?.title ?? parts?.title ?? entry?.text ?? ''
  const meta = hit ? [authorsShort(hit.authors), hit.venue, hit.year].filter(Boolean).join(' · ') : parts ? [authorsLine(parts.authors), parts.venue, parts.year].filter(Boolean).join(' · ') : ''
  const label = props.label ?? ((n: string) => n)
  return (
    <div
      ref={ref}
      className="citepop"
      data-testid="citepop"
      style={{ position: 'fixed', ...(pos ?? { left: -9999, top: -9999 }) }}
      // 按钮按下不拿焦点：小卡开着时空格、方向键照旧给阅读区
      onMouseDown={(e) => (e.stopPropagation(), e.preventDefault())}
      onMouseUp={(e) => e.stopPropagation()}
      onMouseEnter={props.onMouseEnter}
      onMouseLeave={props.onMouseLeave}
    >
      <div className="cp-h">
        <span className="hint">{t('参考文献')}</span>
        {props.ns.length > 1 ? (
          <span className="cp-ns">
            {props.ns.slice(0, 12).map((n) => (
              <button key={n} className={'cp-n num' + (n === props.n ? ' on' : '')} onClick={() => props.onN(n)}>
                {label(n)}
              </button>
            ))}
          </span>
        ) : (
          /^\d+$/.test(props.n) && <span className="hint num">[{props.n}]</span>
        )}
        {entry && (
          <button className="icon-btn cp-more" title={t('更多')} onClick={(e) => void more(e.currentTarget)}>
            <Ellipsis size={16} />
          </button>
        )}
      </div>
      {!entry ? (
        <>
          <div className="hint">{t('参考文献表中未找到第 {0} 条。', props.n)}</div>
          {props.missingGo && (
            <div className="cp-ft">
              <button className="btn sm" onClick={props.missingGo.run}>
                <CornerDownRight size={14} />
                {props.missingGo.label}
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="cp-t">{title}</div>
          {meta && <div className="hint">{meta}</div>}
          {hit && (hit.tldr || hit.abstract) && <div className="cp-abs">{hit.tldr || hit.abstract}</div>}
          <div className="cp-ft">
            <button className="btn sm" onClick={props.onGo}>
              <CornerDownRight size={14} />
              {t('转到参考文献')}
            </button>
            <button className={'btn sm' + (copied ? ' done' : '')} onClick={copy}>
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? t('已拷贝') : t('拷贝')}
            </button>
            <a className="btn sm" href={`https://scholar.google.com/scholar?q=${encodeURIComponent(title.slice(0, 250))}`} target="_blank" rel="noreferrer" title={t('在 Google 学术中搜索题目')}>
              <Search size={14} />
              {t('Google 学术')}
            </a>
          </div>
        </>
      )}
    </div>
  )
}
