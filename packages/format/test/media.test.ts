// 文档、白板播本地视频（task-va5o6）：只认后缀、播放规则、![[片段.mp4]]、GIF 转成 MP4 后链接跟着换、导出为 Markdown 也当嵌入
import { describe, expect, it } from 'vitest'
import { exportMarkdown, imageEmbed, isVideoPath, playsAsLoop, renameFileLinks } from '../src'

describe('本地视频', () => {
  it('认 mp4、mov、m4v、webm（大小写都认，带 # ? 也认），别的不认', () => {
    for (const p of ['附件/a.mp4', 'b.MOV', 'c.m4v', 'd.webm', 'e.mp4#t=3', 'f.mp4?x=1']) expect(isVideoPath(p)).toBe(true)
    for (const p of ['a.gif', 'a.mp3', 'a.mp4.md', 'mp4', 'a.mkv']) expect(isVideoPath(p)).toBe(false)
  })

  it('播放规则：没有音轨、不超过 60 秒的当动图；有声音或更长的当视频', () => {
    expect(playsAsLoop({ hasAudio: false, seconds: 4 })).toBe(true)
    expect(playsAsLoop({ hasAudio: false, seconds: 60 })).toBe(true)
    expect(playsAsLoop({ hasAudio: false, seconds: 60.5 })).toBe(false)
    expect(playsAsLoop({ hasAudio: true, seconds: 3 })).toBe(false)
  })

  it('![[片段.mp4]]、![[片段.mov|300]] 单独一行和图一样认；![[x.mkv]] 不认', () => {
    expect(imageEmbed('![[片段.mp4]]')).toEqual({ target: '片段.mp4', alt: '' })
    expect(imageEmbed('![[子/片段.MOV|300]]')).toEqual({ target: '子/片段.MOV', alt: '300' })
    expect(imageEmbed('![[x.mkv]]')).toBeNull()
  })

  it('GIF 换成同名 MP4：相对链接、只写名字的嵌入、带宽度的都换，别的图和同名不同文件夹的不动', () => {
    const files = ['附件/课/演示.gif', '附件/课/别的.png', '别处/更深/演示.gif', '课.md']
    const t = [
      '![演示|300](附件/课/演示.gif)',
      '![[演示.gif]]',
      '![[演示.gif|240]]',
      '[[附件/课/演示.gif]]',
      '![](附件/课/别的.png)',
      '![](别处/更深/演示.gif)',
      '`![[演示.gif]]` 照写',
    ].join('\n\n')
    const out = renameFileLinks(t, '课.md', '附件/课/演示.gif', '附件/课/演示.mp4', files)
    expect(out.split('\n\n')).toEqual([
      '![演示|300](附件/课/演示.mp4)',
      '![[演示.mp4]]',
      '![[演示.mp4|240]]',
      '[[附件/课/演示.mp4]]',
      '![](附件/课/别的.png)',
      '![](别处/更深/演示.gif)',
      // 行内代码里那一处：只写名字的嵌入在全库认到的是这一张，也换（和改名时双链跟着换一样，不分代码里外）
      '`![[演示.mp4]]` 照写',
    ])
    // 只写名字、照找法认到的是别处那一张时不动
    expect(renameFileLinks('![[演示.gif]]', '别处/更深/笔记.md', '附件/课/演示.gif', '附件/课/演示.mp4', files)).toBe('![[演示.gif]]')
  })

  it('导出为 Markdown：![[片段.mp4]] 写成 ![片段](附件/片段.mp4)，文件拷过去', () => {
    const r = exportMarkdown('![[片段.mp4]]\n', '课.md', ['附件/课/片段.mp4', '课.md'])
    expect(r.text).toBe('![片段](附件/片段.mp4)\n')
    expect(r.copies).toEqual([{ from: '附件/课/片段.mp4', to: '附件/片段.mp4' }])
  })
})
