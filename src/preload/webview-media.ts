/**
   内嵌站点（B 站 / 抖音 / YouTube）的 preload

   只做一件事：站点页面里的 video / audio 真的开始出声时，通过 sendToHost 通知
   宿主窗口，由渲染层让正在播放的音乐暂停。站点的播放逻辑、DOM、样式一概不碰，
   也不向页面主世界注入任何脚本。

   由主进程在 will-attach-webview 里强制挂载，渲染层的 <webview> 无法换成别的 preload。
   ========================================================================== */

import { ipcRenderer } from 'electron'

/** 与渲染层 WebviewPage 约定的宿主通道名 */
const CHANNEL = 'bd-embed-media-play'

/**
 * 已经报过的媒体元素。一个元素从「停」到「播」只报一次：
 * - 循环播放 / 站点反复触发 playing 不会重复上报，避免把用户刚恢复的音乐又按下去
 * - 暂停后再播（换一集、再点一次播放）会被当成新的播放会话，重新上报
 */
const reported = new WeakSet<HTMLMediaElement>()

function report(element: HTMLMediaElement): void {
  if (element.paused) return
  // 静音或零音量的自动播放（B 站悬停预览、YouTube 静音预载）没有声音可让路，不触发
  if (element.muted || element.volume === 0) return
  if (reported.has(element)) return
  reported.add(element)
  try {
    ipcRenderer.sendToHost(CHANNEL, { tag: element.tagName.toLowerCase() })
  } catch {
    /* 宿主已销毁 */
  }
}

// 用捕获阶段监听：play / playing 不冒泡，但捕获阶段依然会经过 document
const onPlayEvent = (event: Event): void => {
  const target = event.target
  if (target instanceof HTMLMediaElement) report(target)
}

const onStopEvent = (event: Event): void => {
  const target = event.target
  if (target instanceof HTMLMediaElement) reported.delete(target)
}

document.addEventListener('play', onPlayEvent, true)
document.addEventListener('playing', onPlayEvent, true)
document.addEventListener('pause', onStopEvent, true)
document.addEventListener('ended', onStopEvent, true)
