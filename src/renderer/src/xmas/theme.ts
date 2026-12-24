/**
 * 圣诞树彩蛋的三套主题配色。
 *
 * 深色 / 浅色（晨雾蓝）/ 拟物（BD Music 浅色）各自一套，配色沿用主界面的
 * 品牌色与材质感：深色是深蓝夜空 + 松绿 + 香槟金，浅色偏雾蓝冷光，
 * 拟物更接近 Apple 的暖白与低饱和绿。
 */
export type XmasThemeName = 'dark' | 'light' | 'skeuo'

export interface XmasPalette {
  /** 夜空三段渐变 */
  sky: [string, string, string]
  /** 极光三条色带 */
  aurora: [string, string, string]
  auroraAlpha: number
  /** 星星 */
  star: string
  starAlpha: number
  /** 树冠三层色 */
  foliageDeep: string
  foliageMid: string
  foliageLight: string
  foliageTip: string
  /** 雪与积雪高光 */
  snow: string
  snowShade: string
  /** 树干 */
  trunk: string
  /** 香槟金（挂绳、铃铛、星星） */
  gold: string
  goldDeep: string
  /** 冬青果 */
  berry: string
  /** 玻璃吊坠 / 冰凌 */
  glass: string
  /** 月亮 */
  moon: string
  /** 地面雪台 */
  ground: string
  groundShade: string
  /** 界面用的强调色（提示、徽标） */
  accent: string
  /** 灯串四色，按主题给不同饱和度 */
  lights: [string, string, string, string]
  /** 是否浅色底（决定阴影/发光的手感） */
  light: boolean
}

const DARK: XmasPalette = {
  sky: ['#04070f', '#081428', '#0b1c33'],
  aurora: ['#3fd6a4', '#5b8cff', '#b085ff'],
  auroraAlpha: 0.3,
  star: '#cfe0ff',
  starAlpha: 0.9,
  foliageDeep: '#08251e',
  foliageMid: '#134234',
  foliageLight: '#2b7057',
  foliageTip: '#5aa585',
  snow: '#e8f3ff',
  snowShade: '#9fc0e8',
  trunk: '#39281c',
  gold: '#f2d19a',
  goldDeep: '#b98d4a',
  berry: '#e04a5f',
  glass: '#bfe4ff',
  moon: '#f8f4e7',
  ground: '#cfe1f6',
  groundShade: '#7f9ec4',
  accent: '#8fb6ff',
  lights: ['#ffd9a0', '#ff9f6b', '#8fd0ff', '#ff7f9c'],
  light: false
}

const LIGHT: XmasPalette = {
  sky: ['#f8fbff', '#eaf1fc', '#dde7f8'],
  aurora: ['#7fc8ff', '#a99cff', '#8fe0c8'],
  auroraAlpha: 0.16,
  star: '#8fa8d6',
  starAlpha: 0.5,
  foliageDeep: '#1d5542',
  foliageMid: '#2f7457',
  foliageLight: '#579c78',
  foliageTip: '#a7d5bd',
  snow: '#ffffff',
  snowShade: '#c8d9ee',
  trunk: '#6b5240',
  gold: '#c99b4f',
  goldDeep: '#8f6a2c',
  berry: '#cf3f52',
  glass: '#e4f2ff',
  moon: '#fff8e8',
  ground: '#f2f7ff',
  groundShade: '#a8bcd8',
  accent: '#2563d9',
  lights: ['#f0a63c', '#e8654a', '#3f8fe0', '#d94f6a'],
  light: true
}

const SKEUO: XmasPalette = {
  sky: ['#fbfbfd', '#f1f3f7', '#e7eaf0'],
  aurora: ['#bcd7ff', '#d9c7ff', '#bfe8d6'],
  auroraAlpha: 0.2,
  star: '#9aa4b8',
  starAlpha: 0.42,
  foliageDeep: '#17503c',
  foliageMid: '#286a4f',
  foliageLight: '#4b9070',
  foliageTip: '#9fcdb2',
  snow: '#ffffff',
  snowShade: '#d7dbe3',
  trunk: '#5b4533',
  gold: '#c9a05e',
  goldDeep: '#8d6a33',
  berry: '#c93546',
  glass: '#eef6ff',
  moon: '#fffdf5',
  ground: '#f7f8fb',
  groundShade: '#b9c0cc',
  accent: '#1d1d1f',
  lights: ['#e8a944', '#dd6746', '#4a90d9', '#cf4a61'],
  light: true
}

const PALETTES: Record<XmasThemeName, XmasPalette> = {
  dark: DARK,
  light: LIGHT,
  skeuo: SKEUO
}

export function xmasPalette(theme: string): XmasPalette {
  return isXmasTheme(theme) ? PALETTES[theme] : PALETTES.dark
}

function isXmasTheme(theme: string): theme is XmasThemeName {
  return theme === 'dark' || theme === 'light' || theme === 'skeuo'
}

/** 把 #rrggbb 转成带透明度的 rgba()，画布渐变里大量用到 */
export function withAlpha(hex: string, alpha: number): string {
  const value = hex.replace('#', '')
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value
  const num = Number.parseInt(full.slice(0, 6), 16)
  const r = (num >> 16) & 255
  const g = (num >> 8) & 255
  const b = num & 255
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}
