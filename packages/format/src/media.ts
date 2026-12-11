/**
 * 文档、白板里能画出来的本地媒体：图和视频（task-va5o6）。写法不新加，只认后缀：
 * `![说明](附件/x.mp4)`、`![[x.mp4]]`、`![[x.mp4|300]]` 和图一样写，后缀是视频的画成播放器。
 * Mac（Chromium）和 iPad（AVFoundation）都能放的四种：mp4、mov、m4v、webm（iPad 放不了 webm 的写清，见 apps/apple）。
 */
export const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'heic', 'bmp'] as const
export const VIDEO_EXTS = ['mp4', 'mov', 'm4v', 'webm'] as const

const VIDEO = new RegExp(`\\.(${VIDEO_EXTS.join('|')})$`, 'i')

/** 路径（可以带 ?、# 后面那截）的后缀是视频 */
export const isVideoPath = (p: string) => VIDEO.test(p.replace(/[?#].*$/, ''))

/**
 * 播放规则（Mac、iPad 一样）：没有音轨、不超过 LOOP_MAX_SECONDS 的当动图（自动播放、静音、循环，平时不露控制条）；
 * 别的当视频（不自动播放，露控制条，点了才播）。GIF 转出来的 MP4 就是没有音轨的短片，看着和原来的 GIF 一样。
 */
export const LOOP_MAX_SECONDS = 60
export const playsAsLoop = (o: { hasAudio: boolean; seconds: number }) => !o.hasAudio && o.seconds <= LOOP_MAX_SECONDS
