import { useId, type ReactElement } from 'react'
import type { BackgroundId } from './store'
import photoWall from './assets/backgrounds/naiwa-wall.png'
import photoHeadphones from './assets/backgrounds/naiwa-headphones.png'
import photoStripes from './assets/backgrounds/naiwa-stripes.png'
import photoDesk from './assets/backgrounds/naiwa-desk.png'

/**
 * 以应用图标与参考图里的奶娃为原型的背景插画：
 * 黄色水滴/梨形身体、没有脖子、大黑眼珠带高光、小嘴、短手短脚、头戴耳机。
 * 全部为手写 SVG，按 1600 × 1000 的画布绘制，随窗口等比缩放不失真。
 * 另外把 4 张原图作为内置预设，与 SVG 场景并存。
 */

export interface BackgroundDef {
  id: BackgroundId
  name: string
  hint: string
  kind: 'none' | 'svg' | 'photo'
}

export const BACKGROUNDS: BackgroundDef[] = [
  { id: 'none', name: '无背景', hint: '只保留主题渐变色', kind: 'none' },
  { id: 'dj', name: '奶娃打碟', hint: '深夜电台，音浪拉满', kind: 'svg' },
  { id: 'sleep', name: '奶娃睡着', hint: '毯子盖好，循环播放', kind: 'svg' },
  { id: 'sign', name: '奶娃举牌', hint: '别催了，在听了', kind: 'svg' },
  { id: 'cry', name: '奶娃听哭', hint: '这歌太扎心了', kind: 'svg' },
  { id: 'photo1', name: '原图·靠墙', hint: '靠着墙放空一下', kind: 'photo' },
  { id: 'photo2', name: '原图·耳机', hint: '真正的音乐', kind: 'photo' },
  { id: 'photo3', name: '原图·条纹', hint: '手臂上有小条纹', kind: 'photo' },
  { id: 'photo4', name: '原图·开会', hint: '双手合十，认真听歌', kind: 'photo' }
]

/** 原图预设：打包进应用资源，底层做大模糊环境色，上层清晰主体 */
export interface PhotoBackgroundDef {
  src: string
  width: number
  height: number
  /** 边缘采样色，用于向主题渐变过渡 */
  edge: string
}

export const PHOTO_BACKGROUNDS: Partial<Record<BackgroundId, PhotoBackgroundDef>> = {
  photo1: { src: photoWall, width: 134, height: 131, edge: '#484421' },
  photo2: { src: photoHeadphones, width: 130, height: 130, edge: '#96896e' },
  photo3: { src: photoStripes, width: 116, height: 131, edge: '#272217' },
  photo4: { src: photoDesk, width: 134, height: 136, edge: '#837354' }
}

export const PHOTO_POSITIONS = [
  { id: 'center' as const, name: '底部居中' },
  { id: 'right' as const, name: '右下角' },
  { id: 'left' as const, name: '偏左中' }
]

const P = {
  skin: '#f3ce47',
  skinLight: '#ffe89b',
  skinDeep: '#dfb32f',
  belly: '#f9e7ad',
  ink: '#4d3c1c',
  eye: '#171a15',
  eyeRim: '#5d6947',
  glove: '#545943',
  gloveLight: '#79805f',
  gear: '#2e3037',
  gearLight: '#565b68',
  tear: '#e8f4ff'
}

const FONT =
  '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Segoe UI", system-ui, sans-serif'

/** 梨形 / 水滴形身体：头顶圆润，往下渐宽，没有脖子 */
const BODY_PATH =
  'M0-270C128-270 214-186 214-92C214-40 226-4 250 34C296 104 306 208 284 276C258 352 148 384 0 384C-148 384-258 352-284 276C-306 208-296 104-250 34C-226-4-214-40-214-92C-214-186-128-270 0-270Z'

function Body({ belly = true }: { belly?: boolean }) {
  return (
    <g>
      <ellipse cx={-92} cy={382} rx={50} ry={24} fill={P.skinDeep} />
      <ellipse cx={92} cy={382} rx={50} ry={24} fill={P.skinDeep} />
      <path d={BODY_PATH} fill={P.skin} />
      {belly && <ellipse cx={0} cy={200} rx={146} ry={116} fill={P.belly} opacity={0.9} />}
      <ellipse cx={-96} cy={-190} rx={54} ry={44} fill={P.skinLight} opacity={0.5} transform="rotate(-18 -96 -190)" />
    </g>
  )
}

function Headphones() {
  return (
    <g>
      <path d="M-226-124C-226-352 226-352 226-124" stroke={P.gear} strokeWidth={30} fill="none" strokeLinecap="round" />
      <path d="M-226-124C-226-352 226-352 226-124" stroke={P.gearLight} strokeWidth={8} fill="none" strokeLinecap="round" opacity={0.55} />
      <rect x={182} y={-166} width={94} height={140} rx={46} fill={P.gear} />
      <rect x={-276} y={-166} width={94} height={140} rx={46} fill={P.gear} />
      <rect x={198} y={-150} width={62} height={108} rx={31} fill={P.gearLight} opacity={0.75} />
      <rect x={-260} y={-150} width={62} height={108} rx={31} fill={P.gearLight} opacity={0.75} />
    </g>
  )
}

type Mood = 'calm' | 'sleep' | 'annoyed' | 'sad'

function Face({ mood = 'calm' }: { mood?: Mood }) {
  if (mood === 'sleep') {
    return (
      <g>
        <path
          d="M-112-102Q-74-76-36-102M36-102Q74-76 112-102"
          stroke={P.ink}
          strokeWidth={9}
          strokeLinecap="round"
          fill="none"
        />
        <path d="M-12 14Q0 22 12 14" stroke={P.ink} strokeWidth={6} strokeLinecap="round" fill="none" />
      </g>
    )
  }

  if (mood === 'annoyed') {
    return (
      <g>
        <path d="M-112-96A38 30 0 0 0-36-96Z" fill={P.eye} />
        <path d="M36-96A38 30 0 0 0 112-96Z" fill={P.eye} />
        <circle cx={-96} cy={-108} r={7} fill="#fff" opacity={0.85} />
        <circle cx={52} cy={-108} r={7} fill="#fff" opacity={0.85} />
        <path d="M-20 16L20 12" stroke={P.ink} strokeWidth={6} strokeLinecap="round" />
      </g>
    )
  }

  const sad = mood === 'sad'
  return (
    <g>
      <circle cx={-74} cy={-104} r={41} fill={P.eyeRim} />
      <circle cx={74} cy={-104} r={41} fill={P.eyeRim} />
      <circle cx={-74} cy={-104} r={33} fill={P.eye} />
      <circle cx={74} cy={-104} r={33} fill={P.eye} />
      <circle cx={-87} cy={-117} r={11} fill="#fff" />
      <circle cx={61} cy={-117} r={11} fill="#fff" />
      <circle cx={-62} cy={-92} r={5} fill="#fff" opacity={0.7} />
      <circle cx={86} cy={-92} r={5} fill="#fff" opacity={0.7} />
      {sad ? (
        <path d="M-18 16Q0 2 18 16" stroke={P.ink} strokeWidth={7} strokeLinecap="round" fill="none" />
      ) : (
        <path d="M-16 8Q0 18 16 8" stroke={P.ink} strokeWidth={7} strokeLinecap="round" fill="none" />
      )}
    </g>
  )
}

/** 短小的深色手套，原点在掌心 */
function Glove({ x, y, r = 0, flip = false }: { x: number; y: number; r?: number; flip?: boolean }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${r}) scale(${flip ? -1 : 1} 1)`}>
      <rect x={-44} y={-48} width={88} height={82} rx={38} fill={P.glove} />
      <rect x={-42} y={22} width={23} height={56} rx={11} fill={P.glove} />
      <rect x={-14} y={28} width={23} height={66} rx={11} fill={P.glove} />
      <rect x={14} y={26} width={23} height={62} rx={11} fill={P.glove} />
      <rect x={40} y={16} width={21} height={48} rx={10} fill={P.glove} />
      <rect x={-28} y={-38} width={48} height={18} rx={9} fill={P.gloveLight} opacity={0.4} />
    </g>
  )
}

function Note({
  x,
  y,
  s = 1,
  r = 0,
  color = 'rgba(255,255,255,0.55)'
}: {
  x: number
  y: number
  s?: number
  r?: number
  color?: string
}) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${r}) scale(${s})`} fill={color}>
      <ellipse cx={0} cy={0} rx={21} ry={15} transform="rotate(-20)" />
      <rect x={17} y={-96} width={9} height={96} rx={4} />
      <path d="M26-96C52-88 62-68 56-46C48-62 38-72 26-76Z" />
    </g>
  )
}

function useGradientId(prefix: string): string {
  return `${prefix}-${useId().replace(/:/g, '')}`
}

/* ------------------------------ 打碟 ------------------------------ */

function DjScene() {
  const glow = useGradientId('bg-dj')
  return (
    <svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={glow} cx="50%" cy="40%" r="60%">
          <stop offset="0%" stopColor="#ffd977" stopOpacity="0.32" />
          <stop offset="55%" stopColor="#ffae63" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#ffae63" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="1110" cy="420" r="520" fill={`url(#${glow})`} />
      <g stroke="rgba(255,255,255,0.1)" fill="none">
        <circle cx="1110" cy="420" r="330" strokeDasharray="4 14" />
        <circle cx="1110" cy="420" r="470" strokeDasharray="2 22" />
      </g>
      <ellipse cx="1110" cy="928" rx="560" ry="54" fill="#000" opacity="0.26" />

      <g transform="translate(1110 420)">
        <path
          d="M-222 130C-268 180-286 224-282 258M222 130C268 180 286 224 282 258"
          stroke={P.skin}
          strokeWidth={46}
          strokeLinecap="round"
          fill="none"
        />
        <Body />
        <Headphones />
        <Face mood="calm" />
      </g>

      <g>
        <circle className="bg-disc" cx={830} cy={700} r={100} fill="#141824" />
        <circle className="bg-disc-ring" cx={830} cy={700} r={76} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth={2} />
        <circle className="bg-disc-ring" cx={830} cy={700} r={52} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth={2} />
        <circle cx={830} cy={700} r={30} fill="#4b8dff" />
        <circle cx={830} cy={700} r={6} fill="#0d1018" />
        <circle className="bg-disc" cx={1390} cy={700} r={100} fill="#141824" />
        <circle className="bg-disc-ring" cx={1390} cy={700} r={76} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth={2} />
        <circle className="bg-disc-ring" cx={1390} cy={700} r={52} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth={2} />
        <circle cx={1390} cy={700} r={30} fill="#ff8a5b" />
        <circle cx={1390} cy={700} r={6} fill="#0d1018" />
      </g>

      <g>
        <rect className="bg-prop" x={720} y={766} width={780} height={140} rx={24} fill="#1e2334" />
        <rect className="bg-prop-2" x={742} y={782} width={736} height={104} rx={16} fill="#2a3046" />
        <rect className="bg-prop-3" x={1020} y={792} width={180} height={84} rx={10} fill="#151a28" />
        {[1046, 1086, 1126, 1166].map((cx) => (
          <g key={cx}>
            <circle className="bg-knob" cx={cx} cy={812} r={10} fill="#3d465f" />
            <circle cx={cx} cy={812} r={4} fill="#7f8dad" />
          </g>
        ))}
        <rect className="bg-knob" x={1040} y={838} width={140} height={7} rx={4} fill="#3d465f" />
        <rect className="bg-knob" x={1040} y={856} width={140} height={7} rx={4} fill="#3d465f" />
        <circle cx={1076} cy={841} r={9} fill="#4b8dff" />
        <circle cx={1148} cy={859} r={9} fill="#ff8a5b" />
      </g>

      <Glove x={830} y={674} r={-6} />
      <Glove x={1390} y={674} r={6} flip />

      <g transform="translate(1400 300)">
        <g className="bg-float">
          <Note x={0} y={0} s={1} r={12} />
        </g>
      </g>
      <g transform="translate(1500 190)">
        <g className="bg-float-slow">
          <Note x={0} y={0} s={0.7} r={-10} color="rgba(255,200,130,0.45)" />
        </g>
      </g>
      <g transform="translate(1300 190)">
        <g className="bg-float-slow">
          <Note x={0} y={0} s={0.55} r={18} color="rgba(255,255,255,0.3)" />
        </g>
      </g>
    </svg>
  )
}

/* ------------------------------ 睡着 ------------------------------ */

function SleepScene() {
  const glow = useGradientId('bg-sleep')
  return (
    <svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={glow} cx="50%" cy="42%" r="62%">
          <stop offset="0%" stopColor="#9fb8ff" stopOpacity="0.24" />
          <stop offset="60%" stopColor="#6c7dff" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#6c7dff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="1140" cy="470" r="540" fill={`url(#${glow})`} />

      <path d="M1436 150a76 76 0 1 0 0 152a58 58 0 1 1 0-152Z" fill="rgba(255,240,205,0.28)" />
      {[
        [1290, 176, 5],
        [1540, 330, 4],
        [1190, 300, 3],
        [1330, 420, 4],
        [900, 240, 4]
      ].map(([cx, cy, r], i) => (
        <circle key={i} cx={cx} cy={cy} r={r} fill="rgba(255,255,255,0.34)" />
      ))}

      <ellipse cx="1120" cy="814" rx="600" ry="50" fill="#000" opacity="0.28" />
      <rect className="bg-bed" x={560} y={668} width={1000} height={146} rx={70} fill="#2b3150" />
      <rect x={580} y={682} width={960} height={58} rx={29} fill="#39415f" opacity="0.7" />
      <rect className="bg-prop-2" x={600} y={580} width={360} height={156} rx={74} fill="#3b4468" />
      <rect className="bg-prop-3" x={626} y={602} width={308} height={112} rx={54} fill="#4a5478" opacity="0.65" />

      <g transform="translate(960 676) rotate(-80) scale(0.92)">
        <Body />
        <Headphones />
        <Face mood="sleep" />
        <g>
          <rect className="bg-blanket" x={-150} y={128} width={470} height={268} rx={58} fill="#3f4a72" />
          <path
            className="bg-stitch"
            d="M-118 200C-60 168 40 160 104 178M-126 258C-56 224 52 216 118 236M-118 316C-48 284 58 276 120 296"
            stroke="rgba(255,255,255,0.09)"
            strokeWidth={8}
            strokeLinecap="round"
            fill="none"
          />
        </g>
      </g>

      <g fill="rgba(255,255,255,0.42)">
        <g transform="translate(1250 350)">
          <g className="bg-zzz">
            <text x={0} y={0} fontSize={92} fontWeight={700} fontFamily={FONT} transform="rotate(-10)">
              Z
            </text>
          </g>
        </g>
        <g transform="translate(1340 276)">
          <g className="bg-zzz-late">
            <text x={0} y={0} fontSize={64} fontWeight={700} fontFamily={FONT} transform="rotate(-10)">
              Z
            </text>
          </g>
        </g>
        <g transform="translate(1406 224)">
          <g className="bg-zzz-slow">
            <text x={0} y={0} fontSize={42} fontWeight={700} fontFamily={FONT} transform="rotate(-10)">
              Z
            </text>
          </g>
        </g>
      </g>
    </svg>
  )
}

/* ------------------------------ 举牌 ------------------------------ */

function SignScene() {
  const glow = useGradientId('bg-sign')
  return (
    <svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={glow} cx="50%" cy="38%" r="60%">
          <stop offset="0%" stopColor="#ffcf7a" stopOpacity="0.26" />
          <stop offset="60%" stopColor="#ff9f6b" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#ff9f6b" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="1120" cy="480" r="520" fill={`url(#${glow})`} />
      <ellipse cx="1120" cy="944" rx="470" ry="48" fill="#000" opacity="0.24" />

      <g transform="translate(1120 560)">
        <path
          d="M-204 54C-238 62-252 68-258 78M204 54C238 62 252 68 258 78"
          stroke={P.skin}
          strokeWidth={44}
          strokeLinecap="round"
          fill="none"
        />
        <Body />
        <Headphones />
        <Face mood="annoyed" />
      </g>

      <g transform="rotate(-3 1120 700)">
        <rect x={800} y={590} width={640} height={240} rx={26} fill="#f4e4c1" stroke="#cbae7d" strokeWidth={6} />
        <rect x={818} y={608} width={604} height={204} rx={18} fill="none" stroke="rgba(122,98,54,0.22)" strokeWidth={3} />
        <text
          x={1120}
          y={698}
          textAnchor="middle"
          fontFamily={FONT}
          fontSize={88}
          fontWeight={800}
          fill="#4a3a20"
          letterSpacing={8}
        >
          别催了
        </text>
        <text
          x={1120}
          y={786}
          textAnchor="middle"
          fontFamily={FONT}
          fontSize={58}
          fontWeight={700}
          fill="#7a6236"
          letterSpacing={14}
        >
          在听了
        </text>
        <g fill="rgba(199,154,76,0.5)">
          <rect x={806} y={598} width={64} height={26} rx={4} transform="rotate(-18 838 611)" />
          <rect x={1370} y={796} width={64} height={26} rx={4} transform="rotate(-18 1402 809)" />
        </g>
      </g>

      <Glove x={862} y={630} r={14} />
      <Glove x={1378} y={630} r={-14} flip />

      <g transform="translate(1490 430)">
        <g className="bg-float">
          <Note x={0} y={0} s={0.8} r={14} color="rgba(255,210,150,0.45)" />
        </g>
      </g>
      <g transform="translate(760 430)">
        <g className="bg-float-slow">
          <circle cx={0} cy={0} r={7} fill="rgba(255,255,255,0.3)" />
          <circle cx={-34} cy={44} r={4} fill="rgba(255,255,255,0.22)" />
          <circle cx={30} cy={-40} r={5} fill="rgba(255,255,255,0.22)" />
        </g>
      </g>
    </svg>
  )
}

/* ------------------------------ 听哭 ------------------------------ */

function CryScene() {
  const glow = useGradientId('bg-cry')
  return (
    <svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={glow} cx="50%" cy="40%" r="60%">
          <stop offset="0%" stopColor="#8fa8ff" stopOpacity="0.26" />
          <stop offset="58%" stopColor="#9a7bff" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#9a7bff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="1120" cy="440" r="520" fill={`url(#${glow})`} />
      <g stroke="rgba(255,255,255,0.09)" fill="none">
        <circle cx="1120" cy="470" r="300" strokeDasharray="3 16" />
        <circle cx="1120" cy="470" r="430" strokeDasharray="2 24" />
      </g>
      <ellipse cx="1120" cy="940" rx="480" ry="48" fill="#000" opacity="0.24" />

      <g transform="translate(1120 540)">
        <path
          d="M-210 40C-246 0-238-76-208-128M210 40C246 0 238-76 208-128"
          stroke={P.skin}
          strokeWidth={46}
          strokeLinecap="round"
          fill="none"
        />
        <Body />
        <Headphones />
        <Face mood="sad" />
        <g className="bg-tear">
          <path
            d="M-74-64C-92-4-88 62-70 122"
            stroke={P.tear}
            strokeWidth={20}
            strokeLinecap="round"
            fill="none"
            opacity={0.78}
          />
          <path
            d="M74-64C92-4 88 62 70 122"
            stroke={P.tear}
            strokeWidth={20}
            strokeLinecap="round"
            fill="none"
            opacity={0.78}
          />
          <ellipse cx={-68} cy={136} rx={11} ry={15} fill={P.tear} opacity={0.8} />
          <ellipse cx={68} cy={148} rx={9} ry={13} fill={P.tear} opacity={0.7} />
        </g>
        <Glove x={-196} y={-150} r={26} flip />
        <Glove x={196} y={-150} r={-26} />
      </g>

      <g transform="translate(1430 300)">
        <g className="bg-float-slow">
          <path
            d="M0-34C-28-64-70-52-70-18C-70 12-32 34 0 58C32 34 70 12 70-18C70-52 28-64 0-34Z"
            fill="rgba(255,120,150,0.22)"
          />
          <path d="M6-30L-6 2L10 6L-2 40" stroke="rgba(255,160,180,0.5)" strokeWidth={5} fill="none" strokeLinecap="round" />
        </g>
      </g>
      <g transform="translate(820 360)">
        <g className="bg-float">
          <Note x={0} y={0} s={0.62} r={-14} color="rgba(190,210,255,0.32)" />
        </g>
      </g>
    </svg>
  )
}

const SCENES: Partial<Record<BackgroundId, () => ReactElement>> = {
  dj: DjScene,
  sleep: SleepScene,
  sign: SignScene,
  cry: CryScene
}

export function BackgroundArt({ id }: { id: BackgroundId }) {
  const Scene = SCENES[id]
  return Scene ? <Scene /> : null
}

/**
 * 设置页缩略图：只画静态的角色剪影与一圈光晕。
 * 完整场景（道具、音符、动画）只在真正用作背景时渲染，避免打开设置页时同时挂载 4 套场景。
 */
const THUMB_TINTS: Partial<Record<BackgroundId, { base: string; glow: string; mood: Mood }>> = {
  dj: { base: '#3a2c14', glow: '#ffae63', mood: 'calm' },
  sleep: { base: '#1d2340', glow: '#6c7dff', mood: 'sleep' },
  sign: { base: '#352711', glow: '#ff9f6b', mood: 'annoyed' },
  cry: { base: '#1e2345', glow: '#9a7bff', mood: 'sad' }
}

export function BackgroundThumb({ id }: { id: BackgroundId }) {
  const tint = THUMB_TINTS[id]
  if (!tint) return null
  return (
    <svg viewBox="0 0 160 100" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <rect width="160" height="100" fill={tint.base} />
      <circle cx="104" cy="46" r="52" fill={tint.glow} opacity="0.22" />
      <g transform="translate(104 48) scale(0.12)">
        <Body />
        <Headphones />
        <Face mood={tint.mood} />
      </g>
    </svg>
  )
}
