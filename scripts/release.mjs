#!/usr/bin/env node
// 发一个新版本（照会议字幕的 scripts/release.mjs）。安装包放在公开的发布仓库 SchaeferAnjon/pararead，
// 装着的正式版从那里查更新（src/main/updater.ts）。Mac 包在这台电脑上打；Windows 包由公开仓库的
// GitHub Actions（.github/workflows/windows.yml）在 windows-latest 上打、真打开走一遍，这里取它的产物。
//   1. 改 package.json 的 version，提交；用 scripts/public-export.mjs 导出、换进公开仓库、提交「sync: 同步到 <私有仓库的提交号>（<版本>）」、推，
//      等公开仓库的 windows 工作流跑完（成功）。步骤见 canvas-notes 的 docs/DEVELOPMENT.md「ParaRead」一节。
//   2. node scripts/release.mjs：用钥匙串里的 Developer ID 打 dmg + zip（自动更新要求新旧版本同一张证书），
//      核对签名和更新要的文件，放在 release/<版本>/。
//   3. 发布说明写在 release/<版本>/notes.md，看过没问题：node scripts/release.mjs --publish，
//      上传第 2 步核对过的那一份，在发布仓库建 Release（不是草稿）。
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SHARED } from './public-export.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TEAM = '3H5S5NXPXS' // Developer ID Application: zonghan jia
const REPO = JSON.parse(fs.readFileSync(path.join(ROOT, 'brand.json'), 'utf8')).repo
const publish = process.argv.includes('--publish')
const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
const tag = `v${version}`
const out = path.join(ROOT, 'release', version)
const notes = path.join(out, 'notes.md')
const checked = path.join(out, 'checked.json')

const run = (cmd, argv, opts = {}) => (execFileSync(cmd, argv, { cwd: ROOT, encoding: 'utf8', ...opts }) ?? '').trim()
const fail = (msg) => {
  console.error(`没发：${msg}`)
  process.exit(1)
}

// 打的包要和提交对得上：工作区干净（整个 canvas-notes 仓库，共用包也打进包里），发布仓库里还没有这个版本
if (run('git', ['status', '--porcelain'])) fail('工作区有没提交的改动')
const head = run('git', ['rev-parse', 'HEAD'])
// 草稿不算（上一次传了一半、或要换成重新打的包：编好后照 DEVELOPMENT.md 把草稿里的文件逐个换掉再发布）
const existing = spawnSync('gh', ['release', 'view', tag, '--repo', REPO, '--json', 'isDraft', '--jq', '.isDraft'], { cwd: ROOT, encoding: 'utf8' })
if (existing.status === 0 && existing.stdout.trim() !== 'true') fail(`${REPO} 里已经有 ${tag}`)

if (publish) {
  // 只上传第 2 步核对过的那一份，不重新打包
  const prev = fs.existsSync(checked) ? JSON.parse(fs.readFileSync(checked, 'utf8')) : null
  if (prev?.head !== head) fail(`${out} 不是这个提交核对过的：先跑 node scripts/release.mjs`)
  if (!fs.existsSync(notes)) fail(`还没写发布说明：${notes}`)
  const files = prev.files.map((f) => path.join(out, f))
  for (const f of files) if (!fs.existsSync(f)) fail(`核对过的文件不见了：${f}`)
  run('gh', ['release', 'create', tag, '--repo', REPO, '--title', `ParaRead ${version}`, '--notes-file', notes, ...files], { stdio: 'inherit' })
  console.log(`已发布 ${tag}：装着旧版的会在启动 30 秒内、或者 6 小时内查到并下载`)
  process.exit(0)
}

const keptNotes = fs.existsSync(notes) ? fs.readFileSync(notes) : null
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out, { recursive: true })
if (keptNotes) fs.writeFileSync(notes, keptNotes)

// 签不上 Developer ID 时 electron-builder 默认只打一条警告、照样出包：强制签名，签不上就失败
console.log('打 Mac 包（Developer ID 签名，Apple 芯片，dmg + zip）…')
if (spawnSync('npx', ['electron-vite', 'build'], { cwd: ROOT, stdio: 'inherit' }).status !== 0) fail('界面没编过')
const mac = spawnSync('npx', ['electron-builder', '--mac', '--arm64', '--publish', 'never', '-c.forceCodeSigning=true', `-c.directories.output=${out}`], { cwd: ROOT, stdio: 'inherit' })
if (mac.status !== 0) fail('Mac 包没打成')
const appDir = path.join(out, 'mac-arm64')
const app = path.join(appDir, fs.readdirSync(appDir).find((f) => f.endsWith('.app')) ?? '')
if (spawnSync('codesign', ['--verify', '--deep', '--strict', app]).status !== 0) fail('签名校验没过')
const info = spawnSync('codesign', ['-dvv', app], { encoding: 'utf8' }).stderr
if (!/Authority=Developer ID Application:/.test(info) || !info.includes(`TeamIdentifier=${TEAM}`)) fail(`不是团队 ${TEAM} 的 Developer ID 签的`)

// 更新要的文件：latest-mac.yml 指着这一版的 zip；另放一份不带版本号的 dmg，官网链到 releases/latest/download/ParaRead-mac-arm64.dmg
const files = []
const need = (re, label) => {
  const hit = fs.readdirSync(out).filter((f) => re.test(f))
  if (!hit.length) fail(`少了${label}`)
  files.push(...hit)
  return hit
}
const [dmg] = need(new RegExp(`^ParaRead-${version}-mac-arm64\\.dmg$`), ' dmg')
need(new RegExp(`^ParaRead-${version}-mac-arm64\\.(dmg\\.blockmap|zip|zip\\.blockmap)$`), ' zip 和 blockmap')
need(/^latest-mac\.yml$/, ' latest-mac.yml')
const yml = fs.readFileSync(path.join(out, 'latest-mac.yml'), 'utf8')
if (!yml.includes(`version: ${version}`) || !yml.includes(`ParaRead-${version}-mac-arm64.zip`)) fail('latest-mac.yml 和这一版对不上')
fs.copyFileSync(path.join(out, dmg), path.join(out, 'ParaRead-mac-arm64.dmg'))
files.push('ParaRead-mac-arm64.dmg')

// Windows：公开仓库里同步到这个提交的那次 windows 工作流，要跑成功；取它打的 nsis 安装包、blockmap 和 latest.yml
console.log('取 Windows 包（公开仓库的 GitHub Actions）…')
// 只改了不公开的 docs/、design/、DESIGN.md（或者这个脚本自己、发布说明）的提交不会再同步、不会再跑一遍：认最近一次同步的那个提交，只要别的文件和现在一样。
// 导出的除了 ParaRead 还有它引的共用包（public-export.mjs 的 SHARED），也要一样；ParaRead 并进 canvas-notes 仓库以前同步的提交里没有 apps/pararead，认不上，要先同步一次
const runs = JSON.parse(run('gh', ['run', 'list', '--repo', REPO, '--workflow', 'windows.yml', '--limit', '20', '--json', 'databaseId,displayTitle,conclusion,status']))
const same = (c) => spawnSync('git', ['diff', '--quiet', c, head, '--', '.', ...SHARED.map((p) => `../../${p}`), ':!docs', ':!design', ':!DESIGN.md', ':!tests/fixtures/simpler-*.md', ':!scripts/release.mjs', ':!scripts/public-export.mjs', ':!release'] , { cwd: ROOT }).status === 0
const ci = runs.find((r) => {
  const c = /同步到 ([0-9a-f]{7,})/.exec(r.displayTitle)?.[1]
  return c && spawnSync('git', ['cat-file', '-e', c], { cwd: ROOT }).status === 0 && same(c)
})
if (!ci) fail(`公开仓库里没有和 ${head.slice(0, 7)} 内容一样的 windows 工作流：先导出、同步到公开仓库（docs/DEVELOPMENT.md「ParaRead」一节）`)
if (ci.status !== 'completed' || ci.conclusion !== 'success') fail(`windows 工作流 ${ci.databaseId} 还没成功（${ci.status} ${ci.conclusion ?? ''}）`)
const winDir = path.join(out, 'win')
run('gh', ['run', 'download', String(ci.databaseId), '--repo', REPO, '-n', 'windows-installer', '-D', winDir])
for (const f of fs.readdirSync(winDir)) fs.renameSync(path.join(winDir, f), path.join(out, f))
fs.rmSync(winDir, { recursive: true, force: true })
const [exe] = need(new RegExp(`^ParaRead-${version}-win-x64\\.exe$`), ' Windows 安装包')
need(new RegExp(`^ParaRead-${version}-win-x64\\.exe\\.blockmap$`), ' Windows 的 blockmap')
need(/^latest\.yml$/, ' latest.yml')
const wyml = fs.readFileSync(path.join(out, 'latest.yml'), 'utf8')
if (!wyml.includes(`version: ${version}`) || !wyml.includes(exe)) fail('latest.yml 和这一版对不上')
// 官网链到 releases/latest/download/ParaRead-win-x64.exe
fs.copyFileSync(path.join(out, exe), path.join(out, 'ParaRead-win-x64.exe'))
files.push('ParaRead-win-x64.exe')
fs.writeFileSync(checked, JSON.stringify({ head, files }, null, 1))
console.log(`\n${tag} 要上传的文件（${out}）：`)
for (const f of files) console.log(`  ${f}  ${(fs.statSync(path.join(out, f)).size / 1e6).toFixed(1)} MB`)
console.log(`\n核对过了，还没上传。发布说明写在 ${notes}，确认后：node scripts/release.mjs --publish`)
