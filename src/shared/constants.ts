/** 音源标识 → 用户可读的中文名，主进程状态回传与渲染层「多源资源」面板共用 */
export const SOURCE_LABELS: Record<string, string> = {
  'meting:qijieya': 'Meting 镜像 · 主源',
  'meting:injahow': 'Meting 镜像 · 备源',
  'netease:outer': '网易云官方直链',
  'netease:gdstudio': 'GD Studio 镜像',
  migu: '咪咕音乐',
  'local-cache': '本地缓存'
}

/** 反馈内容字数上限：主进程校验与设置页输入框限制必须一致 */
export const FEEDBACK_MAX_LENGTH = 2000
