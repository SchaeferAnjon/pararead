// ParaRead × 画布笔记联动（src/main/cnLink.ts、src/shared/cnLink.ts）：库里那篇配对笔记是唯一一份。
// 用一个临时「画布笔记库」（真 git 仓库）和内存里的数据库，读写都用画布笔记读同一篇用的 @cn/format 核对。
import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, renameSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONFUSED, DEFAULT_KINDS, DOUBT_MARK, highlightsOf, kindsJson, KINDS_FILE, linkTo, notePathFor, openConfused, parseReadAt, parseReadingNote, prop, READ_AT_FILE, removeHlNote, upsertHighlight, upsertHlNote } from '@cn/format'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  shell: { openExternal: vi.fn() },
  dialog: {},
  BrowserWindow: { getAllWindows: () => [] },
  app: { getPath: () => tmpdir() }
}))

import { CnLink, followMove, movedPrefix } from '../src/main/cnLink'
import { addChat, getAnnotation, listAnnotations, listChats, openDb, saveAnnotation, type DB } from '../src/main/db'
import { writePairedNote } from '../src/main/pairedNote'
import { chatSections, writeSections } from '../src/shared/pairedNote'
import { annOfHl, cnFilter, inCnFolder, kindOf, parseCnFilter, rectOf, reconcile, shareable, withKind } from '../src/shared/cnLink'
import type { Annotation, ChatBox, CnVault } from '../src/shared/types'
import type { Ctx } from '../src/main/ctx'

const PDF = '课程/ecp/Paper One.pdf'
const NOTE = '课程/ecp/Paper One 笔记.md'

let dir: string
let vault: string
let data: string
let db: DB
let cn: CnLink
let settings: { cnVaults: CnVault[]; cnLastPlace: { root: string; folder: string } | null }

// core.quotepath=false：中文路径照原样列出（CI 上没有这个全局设置，ls-files 会把中文写成 \\351… 转义）；
// core.autocrlf=false：Windows 上 git 默认取出来换成 CRLF（revert 以后的笔记就和原来的不一样了）
const git = (...a: string[]) => execFileSync('git', ['-c', 'core.quotepath=false', '-c', 'core.autocrlf=false', '-C', vault, ...a], { encoding: 'utf8' })

function addPaper(id: string, hash: string, link: { root: string; path: string } | null, extra: Record<string, unknown> = {}): void {
  db.prepare("INSERT INTO papers (id, title, authors, tags, file_name, file_hash, page_count, created_at, vault, vault_path) VALUES (?, ?, '[]', '[]', ?, ?, 5, ?, ?, ?)").run(
    id,
    extra.title ?? 'Paper One',
    extra.fileName ?? 'Paper One.pdf',
    hash,
    1000,
    link?.root ?? null,
    link?.path ?? null
  )
}

const ann = (id: string, o: Partial<Annotation> = {}): Annotation => ({
  id,
  paperId: 'p1',
  mode: 'pdf',
  color: 'yellow',
  style: 'highlight',
  label: null,
  kind: 'key',
  text: 'we selected the AffectiveROAD dataset',
  note: '',
  page: 2,
  rects: [[0.1, 0.2, 0.3, 0.02], [0.1, 0.22, 0.2, 0.02]],
  blockId: null,
  blockHash: null,
  start: null,
  end: null,
  section: '',
  createdAt: 1000,
  updatedAt: 1000,
  ...o
})

/** 界面存一条：ann:save 的做法（先写进笔记，再带着身份存） */
function save(a: Annotation): Annotation {
  const out = cn.annSaved(getAnnotation(db, a.id), a)
  saveAnnotation(db, out)
  return getAnnotation(db, a.id)!
}

const note = () => readFileSync(join(vault, NOTE), 'utf8')

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pr-cnlink-'))
  vault = join(dir, 'vault')
  data = join(dir, 'data')
  mkdirSync(join(vault, '课程/ecp'), { recursive: true })
  mkdirSync(join(data, 'papers'), { recursive: true })
  writeFileSync(join(vault, PDF), '%PDF-1.4 one')
  execFileSync('git', ['init', '-q', vault])
  git('config', 'user.email', 't@example.com')
  git('config', 'user.name', 't')
  git('add', '-A')
  git('commit', '-qm', 'init')
  db = openDb(':memory:')
  settings = { cnVaults: [{ root: vault, folders: ['课程/ecp'], hidden: [] }], cnLastPlace: null }
  const ctx = {
    db,
    dataDir: data,
    library: {
      pageTexts: () => ['', 'we selected the AffectiveROAD dataset [14], which has 13 drives', 'page three'],
      reflowDoc: () => null,
      ownPdfPath: (id: string) => join(data, 'papers', `${id}.pdf`),
      importFile: vi.fn(async () => ({ status: 'added', paper: {} }))
    },
    settings: { get: () => settings, set: (p: Partial<typeof settings>) => Object.assign(settings, p), view: () => settings },
    broadcast: vi.fn(),
    log: vi.fn(),
    afterImport: vi.fn(),
    vaultListed: vi.fn(),
    mainWindow: () => null
  } as unknown as Ctx
  cn = new CnLink(ctx)
})

afterEach(() => {
  cn.closeAll()
  // Windows 上 git 的对象文件是只读的，rmSync 删只读文件报 EPERM：先都改成可写；刚关的文件监听要一会儿才放开文件夹，删不掉多试几次
  if (process.platform === 'win32') for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) if (f.isFile()) chmodSync(join(f.parentPath, f.name), 0o666)
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

describe('含义、框、对账（纯函数）', () => {
  it('老数据按颜色和标签算含义：红色没标签的算重点，看不懂的标签算看不懂', () => {
    expect(kindOf({ kind: null, label: null, color: 'yellow' })).toBe('key')
    expect(kindOf({ kind: null, label: null, color: 'green' })).toBe('def')
    expect(kindOf({ kind: null, label: null, color: 'blue' })).toBe('cite')
    expect(kindOf({ kind: null, label: null, color: 'red' })).toBe('key')
    expect(kindOf({ kind: null, label: 'confused', color: 'yellow' })).toBe(CONFUSED)
    expect(kindOf({ kind: 'def', label: null, color: 'yellow' })).toBe('def')
  })

  it('几行的框合成一个，三位小数', () => {
    expect(rectOf([[0.1, 0.2, 0.3, 0.02], [0.1, 0.22, 0.2, 0.02]])).toEqual([0.1, 0.2, 0.3, 0.04])
    expect(rectOf(null)).toBeUndefined()
  })

  it('能写进笔记的：有页码、有原文；整块框住的、译文上划的不写', () => {
    expect(shareable(ann('a'))).toBe(true)
    expect(shareable(ann('a', { page: null }))).toBe(false)
    expect(shareable(ann('a', { style: 'box' }))).toBe(false)
    expect(shareable(ann('a', { mode: 'reflow', blockId: 'b1:tr' }))).toBe(false)
  })

  it('对账：笔记里新的建、换了含义的改、删了的删', () => {
    const rows = [ann('a', { hl: 'p2-h1' }), ann('b', { hl: 'p2-h2' }), ann('c', { hl: null })]
    const hls = [
      { id: 'p2-h1', key: 'def', text: 'x', page: 2, file: PDF, name: '定义' },
      { id: 'p3-h1', key: 'key', text: 'y', page: 3, file: PDF, name: '重点' }
    ]
    const r = reconcile(rows, hls)
    expect(r.create.map((h) => h.id)).toEqual(['p3-h1'])
    expect(r.update).toEqual([{ id: 'a', kind: 'def', page: 2 }])
    expect(r.remove).toEqual(['b'])
  })

  it('换含义：颜色跟着走；换成看不懂打上标签，换走去掉', () => {
    const k = DEFAULT_KINDS
    expect(withKind(ann('a'), k, 'cite')).toMatchObject({ kind: 'cite', color: 'blue', label: null })
    expect(withKind(ann('a'), k, CONFUSED)).toMatchObject({ kind: CONFUSED, color: 'red', label: 'confused' })
    expect(withKind(ann('a', { label: 'confused', kind: CONFUSED }), k, 'key')).toMatchObject({ kind: 'key', label: null })
    expect(withKind(ann('a', { label: 'doubt' }), k, 'def')).toMatchObject({ label: 'doubt' })
    expect(annOfHl({ id: 'p2-h3', key: CONFUSED, text: 't', page: 2, file: PDF, name: '' }, 'p1', k, 'n1', 5)).toMatchObject({ label: 'confused', color: 'red', hl: 'p2-h3', rects: null })
  })

  it('有质疑的石墨灰：ParaRead 的 --lb-doubt 就是共用的那一份，深浅都过 3:1（对白纸、对面板）', () => {
    const css = readFileSync(join(__dirname, '../src/renderer/src/styles/tokens.css'), 'utf8')
    expect(css).toContain(`--lb-doubt: light-dark(${DOUBT_MARK.light.toLowerCase()}, ${DOUBT_MARK.dark.toLowerCase()});`)
    const lum = (h: string) => {
      const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
      return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!
    }
    const ratio = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05)
    for (const bg of ['#ffffff', '#f6f6f8', '#ececee']) expect(ratio(DOUBT_MARK.light, bg)).toBeGreaterThanOrEqual(3)
    for (const bg of ['#ffffff', '#1b1b1d', '#252528', '#141416']) expect(ratio(DOUBT_MARK.dark, bg)).toBeGreaterThanOrEqual(3)
  })

  it('左栏「画布笔记库」的筛选：库和文件夹带斜杠、引号也认得回来', () => {
    const f = cnFilter('/a/b "c"', '课程/ecp')
    expect(parseCnFilter(f)).toEqual({ root: '/a/b "c"', folder: '课程/ecp' })
    expect(inCnFolder({ root: '/v', path: '课程/ecp/x.pdf' }, '/v', '课程/ecp')).toBe(true)
    expect(inCnFolder({ root: '/v', path: '课程/ecp/sub/x.pdf' }, '/v', '课程/ecp')).toBe(false)
    expect(inCnFolder({ root: '/v', path: 'x.pdf' }, '/v', '')).toBe(true)
  })
})

describe('ParaRead 里划的写进配对笔记，画布笔记读得出来', () => {
  beforeEach(() => addPaper('p1', 'H1', { root: vault, path: PDF }))

  it('划一条重点：笔记里多一行，画布笔记读出同一条（含义、原文、页码、框）；只换了框不再写', async () => {
    const a = save(ann('a1'))
    expect(a.hl).toBe('p2-h1')
    const hs = highlightsOf(note(), NOTE)
    expect(hs).toEqual([{ id: 'p2-h1', key: 'key', text: 'we selected the AffectiveROAD dataset', page: 2, rect: [0.1, 0.2, 0.3, 0.04], file: PDF, name: '重点' }])
    await cn.settled()
    expect(git('log', '--format=%s', '-1')).toContain('ParaRead：Paper One 第 2 页划线 · 重点')
    const before = note()
    save({ ...a, rects: [[0.5, 0.5, 0.1, 0.1]] })
    expect(note()).toBe(before)
  })

  it('换成定义：同一行换掉，不另起一行', () => {
    const a = save(ann('a1'))
    save(withKind(a, DEFAULT_KINDS, 'def'))
    const hs = highlightsOf(note(), NOTE)
    expect(hs.map((h) => [h.id, h.key, h.name])).toEqual([['p2-h1', 'def', '定义']])
  })

  it('看不懂写成问题段：画布笔记认出是看不懂、还没问过；ParaRead 讲完以后回答写进去，算问过了', () => {
    const a = save(ann('c1', { kind: CONFUSED, label: 'confused', color: 'red' }))
    let hs = highlightsOf(note(), NOTE)
    expect(hs).toHaveLength(1)
    expect(hs[0]).toMatchObject({ id: a.hl, key: CONFUSED, text: 'we selected the AffectiveROAD dataset', page: 2, asked: false })
    expect(openConfused(hs)).toHaveLength(1)
    expect(note()).toMatch(/^## 第 2 页 · 看不懂：/m)
    // 讲解好了（explain.ts 存完以后调 explained）
    db.prepare('UPDATE annotations SET explain = ? WHERE id = ?').run(JSON.stringify({ versions: [{ focus: '', raw: '<one>这句说选了哪个数据集。</one>', at: 2000 }], misses: 0 }), 'c1')
    cn.explained('c1')
    hs = highlightsOf(note(), NOTE)
    expect(hs[0]).toMatchObject({ asked: true })
    expect(openConfused(hs)).toHaveLength(0)
    expect(parseReadingNote(note(), NOTE)[0]!.qas![0]!.a).toContain('这句说选了哪个数据集')
  })

  it('画布笔记那边接着问过的看不懂，ParaRead 讲解不盖掉它的回答；换成别的含义要报错', () => {
    const a = save(ann('c1', { kind: CONFUSED, label: 'confused', color: 'red' }))
    // 画布笔记那边问了 AI：回答接在问题后面
    const md = note().replace(/(> ==we selected the AffectiveROAD dataset== <!-- cn:hl=p2-h1 k=confused -->\n)/, '$1\n画布笔记里的回答。\n')
    writeFileSync(join(vault, NOTE), md)
    db.prepare('UPDATE annotations SET explain = ? WHERE id = ?').run(JSON.stringify({ versions: [{ focus: '', raw: '<one>ParaRead 的讲解。</one>', at: 2000 }], misses: 0 }), 'c1')
    cn.explained('c1')
    expect(note()).toContain('画布笔记里的回答。')
    expect(note()).not.toContain('ParaRead 的讲解。')
    expect(() => save(withKind(getAnnotation(db, a.id)!, DEFAULT_KINDS, 'key'))).toThrow(/问过 AI/)
  })

  it('删一条：只删那一行，那一段删空了连标题一起删', () => {
    const a = save(ann('a1'))
    save(ann('a2', { text: 'which has 13 drives' }))
    cn.annDeleted(a)
    expect(highlightsOf(note(), NOTE).map((h) => h.id)).toEqual(['p2-h2'])
    cn.annDeleted(getAnnotation(db, 'a2')!)
    expect(note()).not.toContain('划的线')
  })

  it('有质疑：线照写，另起一段问题段（画布笔记的问答段）', () => {
    save(ann('d1', { label: 'doubt' }))
    const secs = parseReadingNote(note(), NOTE)
    expect(secs.map((s) => s.title)).toEqual(['有质疑：we selected the AffectiveROAD dataset'])
    expect(highlightsOf(note(), NOTE)).toHaveLength(1)
  })

  it('画布笔记那边划的读进来，换了含义跟上，删了的删掉；ParaRead 还没写进去的写进去', () => {
    save(ann('a1'))
    // 画布笔记划了一条定义、把 ParaRead 那条换成想引用
    let md = upsertHighlight(note(), { id: 'p3-h1', key: 'def', text: 'page three', page: 3, file: PDF }, NOTE, '定义')
    md = upsertHighlight(md, { id: 'p2-h1', key: 'cite', text: 'we selected the AffectiveROAD dataset', page: 2, file: PDF }, NOTE, '想引用')
    writeFileSync(join(vault, NOTE), md)
    // ParaRead 这边有一条老的（还没写进去）
    saveAnnotation(db, ann('old', { kind: null, color: 'green', text: 'which has 13 drives', hl: null }))
    expect(cn.syncFromNote('p1')).toBe(true)
    const rows = listAnnotations(db, 'p1')
    expect(rows.find((r) => r.id === 'a1')).toMatchObject({ kind: 'cite', color: 'blue' })
    expect(rows.find((r) => r.hl === 'p3-h1')).toMatchObject({ kind: 'def', color: 'green', page: 3, mode: 'pdf', rects: null })
    expect(rows.find((r) => r.id === 'old')!.hl).toBe('p2-h2')
    expect(highlightsOf(note(), NOTE).map((h) => [h.id, h.key])).toEqual([
      ['p2-h1', 'cite'],
      ['p2-h2', 'def'],
      ['p3-h1', 'def']
    ])
    // 画布笔记删了 p3-h1
    writeFileSync(join(vault, NOTE), note().replace(/^- ==page three==.*\n/m, ''))
    cn.syncFromNote('p1')
    expect(listAnnotations(db, 'p1').some((r) => r.hl === 'p3-h1')).toBe(false)
    expect(cn.syncFromNote('p1')).toBe(false)
  })

  it('含义表用库里那份：画布笔记改了名字，ParaRead 写的是新名字；改名能把已写的一起改', async () => {
    mkdirSync(join(vault, '.canvas-notes'), { recursive: true })
    writeFileSync(join(vault, KINDS_FILE), kindsJson(DEFAULT_KINDS.map((k) => (k.key === 'def' ? { ...k, name: '术语' } : k))))
    save(ann('a1', { kind: 'def', color: 'green' }))
    expect(highlightsOf(note(), NOTE)[0]!.name).toBe('术语')
    expect(cn.countKind(vault, 'def')).toBe(1)
    expect(await cn.renameKind(vault, 'def', '概念', true)).toBe(1)
    expect(highlightsOf(note(), NOTE)[0]!.name).toBe('概念')
    expect(cn.kinds(vault).find((k) => k.key === 'def')!.name).toBe('概念')
  })

  it('读到哪写进库里那份（ParaRead 记的），关论文时笔记属性跟上；读到哪.json 跟着同步（以前写进 .git/info/exclude 的那一行去掉）', async () => {
    save(ann('a1'))
    mkdirSync(join(vault, '.git/info'), { recursive: true })
    writeFileSync(join(vault, '.git/info/exclude'), `*.tmp\n/${READ_AT_FILE}\n`)
    cn.readAtPut('p1', { page: 3, pct: 42, section: 'B. Architecture' })
    cn.readAtPut('p1', { addMs: 120_000 })
    await cn.settled()
    const r = parseReadAt(readFileSync(join(vault, READ_AT_FILE), 'utf8'))[PDF]!
    expect(r).toMatchObject({ page: 3, pct: 42, section: 'B. Architecture', by: 'pararead', ms: { pararead: 120_000 } })
    expect(readFileSync(join(vault, '.git/info/exclude'), 'utf8')).toContain('*.tmp\n')
    expect(readFileSync(join(vault, '.git/info/exclude'), 'utf8')).not.toContain(READ_AT_FILE)
    await cn.closed('p1')
    expect(prop(note(), '读到')).toBe('42% · B. Architecture')
    expect(prop(note(), '读了')).toBe('2 分钟')
    await cn.settled()
    expect(git('status', '--porcelain')).toBe('?? .canvas-notes/\n')
  })

  it('读到哪.json 里画布笔记网页「对着看」的那几条（书的网址）：ParaRead 写 PDF 那一半时原样留着（以前整份重写成只有 files）', async () => {
    save(ann('a1'))
    const web = { url: 'https://zh.d2l.ai/chapter_preliminaries/ndarray.html', text: '索引和切片', before: '', after: '', ratio: 0.3, at: '2026-12-10T01:00:00.000Z' }
    mkdirSync(join(vault, '.canvas-notes'), { recursive: true })
    writeFileSync(join(vault, READ_AT_FILE), JSON.stringify({ files: {}, 'https://zh.d2l.ai/': web }, null, 2) + '\n')
    cn.readAtPut('p1', { page: 5 })
    await cn.settled()
    const all = JSON.parse(readFileSync(join(vault, READ_AT_FILE), 'utf8')) as Record<string, unknown>
    expect(all['https://zh.d2l.ai/']).toEqual(web)
    expect(parseReadAt(readFileSync(join(vault, READ_AT_FILE), 'utf8'))[PDF]).toMatchObject({ page: 5, by: 'pararead' })
  })
})

describe('勾上的文件夹里的 PDF 列进文献库', () => {
  it('列着的时候改了勾的文件夹：列完再按新勾的列一遍（以前一个 await 都没有时 scanning 清不掉，之后再也不列）', async () => {
    settings.cnVaults = [{ root: vault, folders: [''], hidden: [] }]
    const first = cn.scan()
    cn.setFolders(vault, ['课程/ecp'])
    await first
    await cn.scan()
    const lib = (cn as unknown as { c: Ctx }).c.library as unknown as { importFile: ReturnType<typeof vi.fn> }
    expect(lib.importFile).toHaveBeenCalledWith(join(vault, PDF), { link: { root: vault, path: PDF } })
  })
})

// task-h0ybb：用户在画布笔记里把「课程/study project 2」挪到「项目/study project 2」，ParaRead 还记着旧路径：盯笔记文件夹报 ENOENT、打开是空白，
// 再划线会在旧位置新建文件夹和一篇空笔记
describe('库里的文件夹挪走、改名以后跟上', () => {
  const sha = (s: string) => createHash('sha256').update(s).digest('hex')
  const moveFolder = () => {
    mkdirSync(join(vault, '项目'), { recursive: true })
    renameSync(join(vault, '课程/ecp'), join(vault, '项目/ecp'))
  }

  it('挪走的是哪个文件夹：从后往前一样的几段跟着挪，文件名也改了的不算', () => {
    expect(movedPrefix('课程/study project 2/a.pdf', '项目/study project 2/a.pdf')).toEqual({ from: '课程', to: '项目' })
    expect(movedPrefix('课程/ecp/a.pdf', '课程/ecp 2/a.pdf')).toEqual({ from: '课程/ecp', to: '课程/ecp 2' })
    expect(movedPrefix('a.pdf', '收件箱/a.pdf')).toEqual(null)
    expect(movedPrefix('课程/a.pdf', '课程/b.pdf')).toEqual(null)
    expect(followMove(['课程/ecp', '课程/ecp/x.pdf', '课程/线代', '课程'], { from: '课程/ecp', to: '项目/ecp' })).toEqual(['项目/ecp', '项目/ecp/x.pdf', '课程/线代', '课程'])
  })

  it('PDF 跟着文件夹挪了：按文件名和内容找回来，记的路径、勾着的文件夹、藏起来的都跟上；笔记写到新位置，旧文件夹不会被建回来', () => {
    addPaper('p1', sha('%PDF-1.4 one'), { root: vault, path: PDF })
    settings.cnVaults = [{ root: vault, folders: ['课程/ecp'], hidden: ['课程/ecp/Old.pdf'] }]
    moveFolder()
    const link = cn.linkOf('p1')
    expect(link).toEqual({ root: vault, pdf: '项目/ecp/Paper One.pdf', note: '项目/ecp/Paper One 笔记.md' })
    expect((db.prepare('SELECT vault_path FROM papers WHERE id = ?').get('p1') as { vault_path: string }).vault_path).toBe('项目/ecp/Paper One.pdf')
    expect(settings.cnVaults[0]).toEqual({ root: vault, folders: ['项目/ecp'], hidden: ['项目/ecp/Old.pdf'] })
    save(ann('a1'))
    expect(existsSync(join(vault, '项目/ecp/Paper One 笔记.md'))).toBe(true)
    expect(existsSync(join(vault, '课程/ecp'))).toBe(false)
  })

  it('同名但内容不一样的不认；文件名也改了的列库时按内容找回来', async () => {
    addPaper('p1', sha('%PDF-1.4 one'), { root: vault, path: PDF })
    moveFolder()
    renameSync(join(vault, '项目/ecp/Paper One.pdf'), join(vault, '项目/ecp/renamed.pdf'))
    mkdirSync(join(vault, '别处'), { recursive: true })
    writeFileSync(join(vault, '别处/Paper One.pdf'), '%PDF-1.4 another')
    expect(cn.linkOf('p1')).toBe(null)
    await cn.scan()
    expect((db.prepare('SELECT vault_path FROM papers WHERE id = ?').get('p1') as { vault_path: string }).vault_path).toBe('项目/ecp/renamed.pdf')
  })

  it('找不回来：linkOf 回 null（不往旧路径写），设置里列出找不到的文件夹，阅读页拿到原来的路径好提示重新选', () => {
    addPaper('p1', sha('%PDF-1.4 one'), { root: vault, path: PDF })
    rmSync(join(vault, '课程'), { recursive: true })
    expect(cn.linkOf('p1')).toBe(null)
    expect(cn.missing('p1')).toEqual({ path: PDF })
    expect(cn.state().vaults[0].missingFolders).toEqual(['课程/ecp'])
    save(ann('a1'))
    expect(existsSync(join(vault, '课程'))).toBe(false)
    expect(listAnnotations(db, 'p1').map((a) => a.id)).toEqual(['a1'])
  })
})

describe('添加到画布笔记', () => {
  it('PDF 拷进那个文件夹、笔记写上划线和读到哪，这一条指到库里那份；一次提交', async () => {
    addPaper('p2', 'HASH-TWO', null, { title: 'Two', fileName: 'Two.pdf' })
    writeFileSync(join(data, 'papers', 'p2.pdf'), '%PDF-1.4 two')
    saveAnnotation(db, ann('x1', { paperId: 'p2', kind: null, color: 'blue', text: 'quoted line' }))
    db.prepare('UPDATE papers SET progress = 0.5, last_position = ? WHERE id = ?').run(JSON.stringify({ page: 2 }), 'p2')
    const pre = cn.placePreview('p2', vault, '课程/ecp')
    expect(pre).toMatchObject({ pdf: '课程/ecp/Two.pdf', note: '课程/ecp/Two 笔记.md', renamed: false, reuse: false, noteExists: false })
    await cn.place('p2', vault, '课程/ecp')
    expect(readFileSync(join(vault, '课程/ecp/Two.pdf'), 'utf8')).toBe('%PDF-1.4 two')
    const md = readFileSync(join(vault, '课程/ecp/Two 笔记.md'), 'utf8')
    expect(highlightsOf(md, '课程/ecp/Two 笔记.md').map((h) => [h.key, h.text])).toEqual([['cite', 'quoted line']])
    expect(prop(md, '读到')).toBe('50%')
    expect(cn.linkOf('p2')).toEqual({ root: vault, pdf: '课程/ecp/Two.pdf', note: '课程/ecp/Two 笔记.md' })
    expect(settings.cnLastPlace).toEqual({ root: vault, folder: '课程/ecp' })
    await cn.settled()
    expect(git('log', '--format=%s', '-1').trim()).toBe('ParaRead：放进 课程/ecp · Two')
    expect(git('status', '--porcelain')).toBe('?? .canvas-notes/\n')
  })

  it('同名的一份内容不一样：换成「名字 (2)」', () => {
    addPaper('p3', 'HASH-THREE', null, { title: 'Paper One', fileName: 'Paper One.pdf' })
    expect(cn.placePreview('p3', vault, '课程/ecp')).toMatchObject({ pdf: '课程/ecp/Paper One (2).pdf', renamed: true, reuse: false })
  })
})

describe('从旧版迁过来（一次，能撤回，老数据留着）', () => {
  it('老高亮按颜色换成含义；库里也有的那篇指到库里、标注写进笔记；撤回以后都换回来', async () => {
    const hash = (await import('node:crypto')).createHash('sha256').update(readFileSync(join(vault, PDF))).digest('hex')
    addPaper('own', hash, null)
    copyFileSync(join(vault, PDF), join(data, 'papers', 'own.pdf'))
    saveAnnotation(db, ann('r1', { paperId: 'own', kind: null, color: 'red' }))
    saveAnnotation(db, ann('c1', { paperId: 'own', kind: null, color: 'yellow', label: 'confused', text: 'which has 13 drives' }))
    const v = cn.migrate()
    expect(v).toMatchObject({ kinds: 2, papers: 1, notes: 1, undone: false })
    expect(getAnnotation(db, 'r1')).toMatchObject({ kind: 'key', color: 'yellow' })
    expect(getAnnotation(db, 'c1')).toMatchObject({ kind: CONFUSED, color: 'red' })
    expect(cn.linkOf('own')?.pdf).toBe(PDF)
    expect(highlightsOf(note(), NOTE).map((h) => h.key).sort()).toEqual([CONFUSED, 'key'])
    // 再迁一次什么都不动
    expect(cn.migrate()).toMatchObject({ kinds: 2, papers: 1 })
    await cn.settled()
    expect(git('log', '--format=%s', '-1')).toContain('从旧版迁过来')

    const r = await cn.undoMigration()
    expect(r).toEqual({ notes: 1, kept: 0 })
    expect(existsSync(join(vault, NOTE))).toBe(false)
    expect(getAnnotation(db, 'r1')).toMatchObject({ kind: null, color: 'red', hl: null })
    expect(cn.linkOf('own')).toBeNull()
    expect(existsSync(join(data, 'papers', 'own.pdf'))).toBe(true)
    // 撤回过就不再自己迁
    expect(cn.migrate()).toMatchObject({ undone: true })
    expect(getAnnotation(db, 'r1')!.kind).toBeNull()
  })

  it('撤回时笔记之后又改过：不动它，数出来', async () => {
    const hash = (await import('node:crypto')).createHash('sha256').update(readFileSync(join(vault, PDF))).digest('hex')
    addPaper('own', hash, null)
    saveAnnotation(db, ann('r1', { paperId: 'own', kind: null }))
    cn.migrate()
    writeFileSync(join(vault, NOTE), note() + '\n我自己加的一句。\n')
    expect(await cn.undoMigration()).toEqual({ notes: 0, kept: 1 })
    expect(note()).toContain('我自己加的一句。')
  })
})

describe('框一块问的截图写进库（task-up6cz：0.2.7 笔记里有图的链接、库里没有图）', () => {
  // 两张不一样的小图（内容只用来比字节）
  const SRC = 'data:image/png;base64,' + Buffer.from('png-src-crop').toString('base64')
  const TR = 'data:image/png;base64,' + Buffer.from('png-tr-crop').toString('base64')
  const bytes = (d: string) => Buffer.from(d.replace(/^data:image\/\w+;base64,/, ''), 'base64')

  /** 在对照里框一块问一句、AI 答了 */
  function ask(paperId: string, id: string, box: ChatBox, at = 2000): void {
    addChat(db, { id, paperId, role: 'user', content: '你给我讲一下这个表', quote: null, image: box.src ?? box.tr, box, createdAt: at })
    addChat(db, { id: `${id}a`, paperId, role: 'assistant', content: 'Table 3 列出了每个模态的特征。后面是细节。', quote: null, image: null, createdAt: at + 1 })
  }
  const both = (page = 5): ChatBox => ({ page, rect: [0.1, 0.2, 0.5, 0.3], side: 'both', src: SRC, tr: TR })

  /** 笔记里的图：说明、按笔记的位置解出来的库里路径 */
  const imgsOf = (md: string, note: string) => [...md.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)].map((m) => ({ cap: m[1]!, path: linkTo(note, m[2]!) }))

  /** 放一篇 PDF 进库、指过去 */
  function linked(id: string, pdf: string): string {
    mkdirSync(join(vault, pdf, '..'), { recursive: true })
    writeFileSync(join(vault, pdf), `%PDF-1.4 ${id}`)
    addPaper(id, `HASH-${id}`, { root: vault, path: pdf })
    return notePathFor(pdf)
  }

  for (const pdf of ['Root Paper.pdf', '课程/ecp/Paper Two.pdf', '项目/study project 2/论文/情绪识别 Emo/Emo-14 (2018) ASCERTAIN v2.pdf']) {
    it(`笔记里每张「我框的」图在库里都有，链接按笔记的位置解出来就是那个文件：${pdf.split('/').length - 1} 层深`, async () => {
      const n = linked('px', pdf)
      ask('px', 'msg-EFaJIWRxyz', both())
      cn.writeChats('px')
      const md = readFileSync(join(vault, n), 'utf8')
      const imgs = imgsOf(md, n)
      expect(imgs.map((i) => i.cap)).toEqual(['我框的', '我框的 · 译文'])
      for (const [i, data] of [[imgs[0]!, SRC], [imgs[1]!, TR]] as const) {
        expect(i.path.startsWith('附件/')).toBe(true)
        expect(existsSync(join(vault, i.path)), i.path).toBe(true)
        expect(readFileSync(join(vault, i.path)).equals(bytes(data))).toBe(true)
      }
      // 画布笔记读这一段：图、框、页码都在
      const s = parseReadingNote(md, n).find((x) => x.qas?.length)!
      expect(s).toMatchObject({ page: 5, rect: [0.1, 0.2, 0.5, 0.3], crop: imgs[0]!.path, cropTr: imgs[1]!.path })
      // 图和笔记一起提交进库的 Git
      await cn.settled()
      const tracked = git('ls-files').split('\n')
      for (const i of imgs) expect(tracked).toContain(i.path)
    })
  }

  it('写图失败：不留坏链接（框、页码照写，画布笔记能照框补图），报错；再写一次图和链接都补上', () => {
    const n = linked('pf', '项目/study project 2/论文/Fail Paper.pdf')
    ask('pf', 'msg-failone', both(2))
    // 「附件」是个文件，建不了文件夹
    writeFileSync(join(vault, '附件'), 'not a folder')
    expect(cn.writeChats('pf').error?.message).toMatch(/截图未能保存到画布笔记库/)
    const md = readFileSync(join(vault, n), 'utf8')
    expect(imgsOf(md, n)).toEqual([])
    const s = parseReadingNote(md, n).find((x) => x.qas?.length)!
    expect(s).toMatchObject({ page: 2, rect: [0.1, 0.2, 0.5, 0.3] })
    expect(s.qas![0]!.a).toContain('Table 3')
    renameSync(join(vault, '附件'), join(dir, 'blocker'))
    expect(cn.writeChats('pf').error).toBeNull()
    const imgs = imgsOf(readFileSync(join(vault, n), 'utf8'), n)
    expect(imgs).toHaveLength(2)
    for (const i of imgs) expect(existsSync(join(vault, i.path))).toBe(true)
  })

  it('答完一问写笔记失败：界面收到出错（带论文），能点重试', async () => {
    vi.useFakeTimers()
    try {
      Object.assign(settings, { chatToNote: true })
      linked('pq', 'Quick Paper.pdf')
      ask('pq', 'msg-quick', both(1))
      writeFileSync(join(vault, '附件'), 'not a folder')
      cn.chatChanged('pq')
      vi.advanceTimersByTime(1100)
      const calls = (cn as unknown as { c: Ctx }).c.broadcast as unknown as { mock: { calls: unknown[][] } }
      const hit = calls.mock.calls.find((x) => x[0] === 'cn:noteFailed')
      expect(hit?.[1]).toMatchObject({ paperId: 'pq' })
      expect(String((hit?.[1] as { message: string }).message)).toMatch(/截图/)
    } finally {
      vi.useRealTimers()
    }
  })

  it('0.2.7 写下的坏链接：再写这一篇时图照链接的位置补上，链接不变', () => {
    const pdf = '项目/study project 2/论文/情绪识别 Emo/Old Paper.pdf'
    const n = linked('po', pdf)
    ask('po', 'msg-oldbroken', both(5))
    // 旧版的样子：链接写了、图没写
    writeFileSync(join(vault, n), writeSections(null, pdf, n, chatSections(pdf, listChats(db, 'po'), () => 5, () => true)))
    const before = imgsOf(readFileSync(join(vault, n), 'utf8'), n)
    expect(before).toHaveLength(2)
    for (const i of before) expect(existsSync(join(vault, i.path))).toBe(false)
    cn.writeChats('po')
    const after = imgsOf(readFileSync(join(vault, n), 'utf8'), n)
    expect(after).toEqual(before)
    for (const i of after) expect(existsSync(join(vault, i.path))).toBe(true)
  })

  it('放进画布笔记库、开发用的 pairedNote:write：图一样写进库（同一段代码）', async () => {
    addPaper('pp', 'HASH-PP', null, { title: 'Placed', fileName: 'Placed (v2).pdf' })
    writeFileSync(join(data, 'papers', 'pp.pdf'), '%PDF-1.4 placed')
    ask('pp', 'msg-placed', { page: 3, rect: [0.1, 0.1, 0.2, 0.2], side: 'src', src: SRC, tr: null })
    mkdirSync(join(vault, '项目/a/b'), { recursive: true })
    await cn.place('pp', vault, '项目/a/b')
    const n = '项目/a/b/Placed (v2) 笔记.md'
    const imgs = imgsOf(readFileSync(join(vault, n), 'utf8'), n)
    expect(imgs.map((i) => i.cap)).toEqual(['我框的'])
    expect(existsSync(join(vault, imgs[0]!.path))).toBe(true)
    await cn.settled()
    expect(git('ls-files').split('\n')).toContain(imgs[0]!.path)

    // 另一个库、开发用的写笔记接口
    const other = join(dir, 'other')
    mkdirSync(join(other, '论文/深/一层'), { recursive: true })
    const w = writePairedNote((cn as unknown as { c: Ctx }).c, 'pp', other, '论文/深/一层/Placed (v2).pdf')
    const imgs2 = imgsOf(readFileSync(join(other, w.note), 'utf8'), w.note)
    expect(imgs2).toHaveLength(1)
    expect(existsSync(join(other, imgs2[0]!.path))).toBe(true)
  })
})

// 划线笔记搬进库（2026-12-14 用户定方案 B，task-8nwdq）：打开一篇时搬一次、单独一个提交、能撤回、数据库只读不删、库里已有的不覆盖、以库为准
describe('划线笔记搬进配对笔记', () => {
  beforeEach(() => addPaper('p1', 'H1', { root: vault, path: PDF }))
  const OLD = '<answer>在这段里，**AffectiveROAD** 是作者用的数据集。\n\n- 13 次驾驶</answer>'

  /** 旧版存下的：划线写进了笔记（有 hl），笔记只在数据库里 */
  async function oldVersion(): Promise<Annotation> {
    const a = save(ann('a1'))
    saveAnnotation(db, { ...a, note: OLD })
    await cn.settled()
    return getAnnotation(db, 'a1')!
  }

  it('打开时搬一次：多一段「划线笔记」、去掉开头的 <answer>、单独一个提交；revert 以后回到原样，数据库原样留着', async () => {
    const a = await oldVersion()
    const before = note()
    const head = git('rev-parse', 'HEAD').trim()
    expect(cn.moveNotes('p1')).toBe(1)
    await cn.settled()
    expect(note()).toContain(`## 第 2 页 · 划线笔记\n- ==we selected the AffectiveROAD dataset== <!-- cn:hl-note=${a.hl} -->\n  在这段里，**AffectiveROAD** 是作者用的数据集。\n\n  - 13 次驾驶\n`)
    expect(highlightsOf(note(), NOTE)[0]!.note).toBe('在这段里，**AffectiveROAD** 是作者用的数据集。\n\n- 13 次驾驶')
    expect(git('rev-list', '--count', `${head}..HEAD`).trim()).toBe('1')
    expect(git('log', '--format=%s', '-1')).toContain('ParaRead：把划线笔记搬进配对笔记 · Paper One（1 条）')
    expect(git('show', '--stat', '--format=', 'HEAD').trim()).toMatch(/Paper One 笔记\.md \| \d+ \+{3,}/)
    expect(getAnnotation(db, 'a1')!.note).toBe(OLD)
    // 搬完照常读一遍库（打开时 syncFromNote 跟着跑）：库里的就是搬过去的样子，数据库不跟着改
    cn.syncFromNote('p1', false)
    expect(getAnnotation(db, 'a1')!.note).toBe(OLD)
    // 搬过不再搬
    expect(cn.moveNotes('p1')).toBe(0)
    git('revert', '--no-edit', 'HEAD')
    expect(note()).toBe(before)
    cn.syncFromNote('p1', false)
    expect(getAnnotation(db, 'a1')!.note).toBe(OLD)
  })

  it('库里已经有这一条（画布笔记那边写过）：不覆盖，按条合；之后以库为准', async () => {
    const a = await oldVersion()
    const md = note().replace(/\n*$/, `\n\n## 第 2 页 · 划线笔记\n- ==we selected the AffectiveROAD dataset== <!-- cn:hl-note=${a.hl} -->\n  画布笔记里写的\n`)
    writeFileSync(join(vault, NOTE), md)
    expect(cn.moveNotes('p1')).toBe(0)
    expect(note()).toBe(md)
    cn.syncFromNote('p1', false)
    expect(getAnnotation(db, 'a1')!.note).toBe('画布笔记里写的')
  })

  it('笔记里有没解决的 Git 冲突：这次不搬，下次再试', async () => {
    await oldVersion()
    writeFileSync(join(vault, NOTE), note() + '\n<<<<<<< HEAD\n我的\n=======\n别人的\n>>>>>>> other\n')
    const md = note()
    expect(cn.moveNotes('p1')).toBe(0)
    expect(note()).toBe(md)
    writeFileSync(join(vault, NOTE), md.replace(/\n<<<<<<<[\s\S]*$/, '\n'))
    expect(cn.moveNotes('p1')).toBe(1)
  })

  it('画布笔记那边把笔记清空（留一项、下面没有字）：ParaRead 跟着清空，不回头显示数据库里的旧字；撤回搬家那个提交照旧用数据库里的', async () => {
    const a = await oldVersion()
    expect(cn.moveNotes('p1')).toBe(1)
    await cn.settled()
    const moved = note()
    // 画布笔记清空这一条（reading:hl:note 写空 = upsertHlNote 留空项）
    writeFileSync(join(vault, NOTE), upsertHlNote(moved, { id: a.hl!, text: a.text, page: a.page! }, ''))
    expect(note()).toContain(`<!-- cn:hl-note=${a.hl} -->`)
    cn.syncFromNote('p1', false)
    expect(getAnnotation(db, 'a1')!.note).toBe('')
    // 再开一次也不搬回来
    expect(cn.moveNotes('p1')).toBe(0)
    // 对照：没清空、只撤回了搬家那个提交（库里没有这一项）时用数据库里的
    writeFileSync(join(vault, NOTE), moved)
    saveAnnotation(db, { ...getAnnotation(db, 'a1')!, note: OLD })
    writeFileSync(join(vault, NOTE), removeHlNote(moved, a.hl!))
    cn.syncFromNote('p1', false)
    expect(getAnnotation(db, 'a1')!.note).toBe(OLD)
  })

  it('在 ParaRead 里清空笔记：库里那一条留空项（画布笔记也认成清空），新划的线不留空项', async () => {
    const a = save(ann('a1'))
    expect(note()).not.toContain('cn:hl-note=')
    save({ ...a, note: '第一版' })
    save({ ...getAnnotation(db, 'a1')!, note: '' })
    expect(note()).toContain(`- ==we selected the AffectiveROAD dataset== <!-- cn:hl-note=${a.hl} -->\n`)
    expect(highlightsOf(note(), NOTE)[0]!.note).toBe('')
  })

  it('在 ParaRead 里改笔记写进同一条；两边同时改：写之前重读文件，只换这一条，后写的赢、别的条不动', async () => {
    const a = save(ann('a1'))
    save({ ...a, note: '第一版' })
    expect(highlightsOf(note(), NOTE)[0]!.note).toBe('第一版')
    const b = save(ann('b1', { text: 'which has 13 drives' }))
    save({ ...b, note: '另一条' })
    // 画布笔记那边改了 a1 那一条
    writeFileSync(join(vault, NOTE), note().replace('  第一版', '  画布笔记改的'))
    cn.syncFromNote('p1', false)
    expect(getAnnotation(db, 'a1')!.note).toBe('画布笔记改的')
    // ParaRead 接着改 b1：a1 那一条照画布笔记改的留着
    save({ ...getAnnotation(db, 'b1')!, note: '另一条改过' })
    const hs = highlightsOf(note(), NOTE)
    expect(hs.find((h) => h.text === 'we selected the AffectiveROAD dataset')!.note).toBe('画布笔记改的')
    expect(hs.find((h) => h.text === 'which has 13 drives')!.note).toBe('另一条改过')
    // ParaRead 后改 a1：后写的赢
    save({ ...getAnnotation(db, 'a1')!, note: 'ParaRead 后改的' })
    expect(highlightsOf(note(), NOTE).find((h) => h.text === 'we selected the AffectiveROAD dataset')!.note).toBe('ParaRead 后改的')
  })
})
