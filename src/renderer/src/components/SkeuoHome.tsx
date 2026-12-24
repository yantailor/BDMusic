import { ChevronRight, Play, Plus, RefreshCw, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { playSongs, startRadio } from '../player'
import { playPlaylistById } from '../actions'
import Cover from './Cover'
import { CreatePlaylistDialog } from './Dialogs'
import { useAppStore } from '../store'
import type { HomeData, Song } from '../types'
import { artistsText, cn, formatCount } from '../utils'

/** 彩色歌单卡片的渐变底：让「为你精选」有一组渐变色块的观感 */
const MADE_TINTS = [
  'linear-gradient(150deg, #ff9f0a 0%, #ff5e00 46%, #b33000 100%)',
  'linear-gradient(150deg, #7b5cff 0%, #4c1fd0 48%, #1f0a6b 100%)',
  'linear-gradient(150deg, #ff453a 0%, #d10f2a 52%, #7d0016 100%)',
  'linear-gradient(150deg, #32d0c8 0%, #0a7f9e 52%, #063c66 100%)',
  'linear-gradient(150deg, #ff375f 0%, #c2185b 55%, #6a0033 100%)',
  'linear-gradient(150deg, #ffd60a 0%, #f08c00 55%, #8a4b00 100%)'
]

const PICK_TINTS = [
  'linear-gradient(160deg, rgba(120, 86, 62, 0.94), rgba(64, 42, 30, 0.96))',
  'linear-gradient(160deg, rgba(66, 92, 150, 0.94), rgba(32, 46, 84, 0.96))',
  'linear-gradient(160deg, rgba(214, 46, 74, 0.94), rgba(120, 14, 34, 0.96))',
  'linear-gradient(160deg, rgba(60, 60, 66, 0.94), rgba(28, 28, 32, 0.96))'
]

/** 心情卡片的白色线稿：用几何线条呼应「按心情听点音乐」的入口 */
function MoodArt({ kind }: { kind: 'daily' | 'radio' | 'foryou' | 'new' | 'charts' }) {
  switch (kind) {
    case 'daily':
      return (
        <svg viewBox="0 0 100 100" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M50 10C62 36 74 48 90 50 74 52 62 64 50 90 38 64 26 52 10 50 26 48 38 36 50 10Z" />
        </svg>
      )
    case 'radio':
      return (
        <svg viewBox="0 0 100 100" fill="none" stroke="currentColor" strokeWidth="2">
          <ellipse cx="50" cy="50" rx="38" ry="16" />
          <ellipse cx="50" cy="50" rx="28" ry="30" transform="rotate(18 50 50)" />
          <ellipse cx="50" cy="50" rx="28" ry="30" transform="rotate(-18 50 50)" />
          <ellipse cx="50" cy="50" rx="38" ry="16" transform="rotate(50 50 50)" />
        </svg>
      )
    case 'foryou':
      return (
        <svg viewBox="0 0 100 100" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M50 82C26 64 14 52 14 38a20 20 0 0 1 36-12 20 20 0 0 1 36 12c0 14-12 26-36 44Z" />
        </svg>
      )
    case 'new':
      return (
        <svg viewBox="0 0 100 100" fill="none" stroke="currentColor" strokeWidth="2">
          <ellipse cx="50" cy="30" rx="34" ry="13" />
          <ellipse cx="50" cy="50" rx="34" ry="13" />
          <ellipse cx="50" cy="70" rx="34" ry="13" />
        </svg>
      )
    default:
      return (
        <svg viewBox="0 0 100 100" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M58 10 26 56h20l-6 34 34-48H52l6-32Z" />
        </svg>
      )
  }
}

function ShelfHead({
  title,
  sub,
  onMore
}: {
  title: string
  sub?: string
  onMore?: () => void
}) {
  return (
    <div className="am-shelf-head">
      {onMore ? (
        <button className="am-shelf-title" onClick={onMore}>
          <span>{title}</span>
          <ChevronRight size={17} />
        </button>
      ) : (
        <h2 className="am-shelf-title">{title}</h2>
      )}
      {sub && <span className="am-shelf-sub">{sub}</span>}
    </div>
  )
}

function LoadingSkeleton() {
  return (
    <div className="am-page">
      <div className="am-head">
        <div>
          <h1>主页</h1>
        </div>
      </div>
      <section className="am-shelf">
        <div className="am-picks">
          {[0, 1, 2, 3].map((index) => (
            <div className="am-skeleton" key={index} style={{ aspectRatio: '1 / 1.18' }} />
          ))}
        </div>
      </section>
      <section className="am-shelf">
        <div className="am-row">
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <div className="am-skeleton" key={index} style={{ width: 152, height: 152, flex: 'none' }} />
          ))}
        </div>
      </section>
    </div>
  )
}

export default function SkeuoHome({
  data,
  loading,
  error,
  onReload
}: {
  data: HomeData | null
  loading: boolean
  error?: string
  onReload: () => void
}) {
  const navigate = useAppStore((state) => state.navigate)
  const playlists = useAppStore((state) => state.playlists)
  const history = useAppStore((state) => state.history)
  const [creating, setCreating] = useState(false)

  if (!data) {
    if (loading) return <LoadingSkeleton />
    return (
      <div className="am-page">
        <div className="am-head">
          <h1>主页</h1>
        </div>
        <div className="am-empty">
          <p>{error || '内容没有加载出来，检查一下网络再试试。'}</p>
          <button className="am-refresh" onClick={onReload}>
            重新加载
          </button>
        </div>
      </div>
    )
  }

  const daily = data.daily || []
  const hero = data.hero
  const firstDaily = daily[0]
  const secondDaily = daily[1]
  const recommended = data.recommendedSongs || []
  const newSongs = data.newSongs || []
  const playlistsData = data.playlists || []
  const charts = data.charts || []
  const recent = history.slice(0, 12)

  const picks = [
    {
      label: '今日推荐',
      title: `每日 ${daily.length || 30} 首`,
      sub: `${data.dailyDate || '今天'} · 按你的口味生成`,
      cover: firstDaily?.picUrl,
      seed: `daily-${data.dailyDate || ''}`,
      onOpen: () => navigate({ page: 'daily' }),
      onPlay: () => void playPlaylistById('daily', daily)
    },
    {
      label: '继续收听',
      title: hero?.name || '为你挑选的歌单',
      sub: hero ? `${hero.trackCount || 0} 首 · ${formatCount(hero.playCount)} 次播放` : '第三方接口精选',
      cover: hero?.cover,
      seed: hero?.id || 'hero',
      onOpen: () =>
        hero ? navigate({ page: 'playlist', id: hero.id, title: hero.name }) : navigate({ page: 'search' }),
      onPlay: () =>
        hero ? void playPlaylistById(hero.id, hero.id === 'daily' ? daily : undefined) : void playPlaylistById('daily', daily)
    },
    {
      label: '为你生成',
      title: '猜你喜欢',
      sub: recommended.length ? `${recommended.length} 首 · 跨歌手风格推荐` : '多听几首，推荐会更懂你',
      cover: recommended[0]?.picUrl || secondDaily?.picUrl,
      seed: 'foryou',
      onOpen: () => navigate({ page: 'foryou' }),
      onPlay: () => (recommended.length ? playSongs(recommended, 0) : navigate({ page: 'foryou' }))
    },
    {
      label: '广播',
      title: '私人电台',
      sub: '不设终点，一直听下去',
      cover: secondDaily?.picUrl || firstDaily?.picUrl,
      seed: 'radio',
      onOpen: () => navigate({ page: 'radio' }),
      onPlay: () => {
        navigate({ page: 'radio' })
        startRadio()
      }
    }
  ]

  const moods: Array<{
    key: 'daily' | 'radio' | 'foryou' | 'new' | 'charts'
    title: string
    desc: string
    tint: string
    onClick: () => void
  }> = [
    {
      key: 'daily',
      title: '今日推荐',
      desc: '按你的口味每天更新，今天也听点不一样的。',
      tint: 'linear-gradient(155deg, #ff9f0a 0%, #f97316 52%, #ea580c 100%)',
      onClick: () => navigate({ page: 'daily' })
    },
    {
      key: 'radio',
      title: '私人电台',
      desc: '顺着你正在听的风格往下走，永不重复。',
      tint: 'linear-gradient(155deg, #2f4bff 0%, #1e3ae0 55%, #1629a8 100%)',
      onClick: () => navigate({ page: 'radio' })
    },
    {
      key: 'foryou',
      title: '猜你喜欢',
      desc: '把你喜欢的歌做最近邻，挑出同气质的新歌。',
      tint: 'linear-gradient(155deg, #ff5f8f 0%, #ff2d6f 52%, #d81b60 100%)',
      onClick: () => navigate({ page: 'foryou' })
    },
    {
      key: 'new',
      title: '新歌速递',
      desc: '刚刚上新的声音，先听为快，放松一下。',
      tint: 'linear-gradient(155deg, #4dc4f5 0%, #2f9ee8 52%, #0a7ec4 100%)',
      onClick: () => navigate({ page: 'search', keyword: '新歌' })
    },
    {
      key: 'charts',
      title: '热门榜单',
      desc: '大家都在循环的榜单，跟上这一波节奏。',
      tint: 'linear-gradient(155deg, #3ddc6a 0%, #22b14c 52%, #158a3a 100%)',
      onClick: () => navigate({ page: 'search' })
    }
  ]

  return (
    <div className="am-page">
      <header className="am-head">
        <div>
          <h1>主页</h1>
          <p>{data.dailyDate ? `${data.dailyDate} · 内容来自公开第三方音乐接口` : '为你整理今天的音乐'}</p>
        </div>
        <button className="am-refresh" onClick={onReload} disabled={loading}>
          <RefreshCw size={13} className={loading ? 'spin' : ''} />
          换一批
        </button>
      </header>

      <section className="am-shelf">
        <div className="am-picks">
          {picks.map((item, index) => (
            <div
              className="am-pick"
              key={item.title}
              role="button"
              tabIndex={0}
              onClick={item.onOpen}
              onKeyDown={(event) => {
                if (event.key === 'Enter') item.onOpen()
              }}
            >
              <span className="am-pick-label">{item.label}</span>
              <div className="am-pick-art">
                <Cover src={item.cover} alt={item.title} seed={item.seed} iconSize={40} />
                <span className="am-pick-shade" />
                <button
                  className="am-pick-play"
                  aria-label={`播放 ${item.title}`}
                  onClick={(event) => {
                    event.stopPropagation()
                    item.onPlay()
                  }}
                >
                  <Play size={16} fill="currentColor" />
                </button>
              </div>
              <div
                className="am-pick-meta"
                style={{ backgroundImage: PICK_TINTS[index % PICK_TINTS.length] }}
              >
                <strong>{item.title}</strong>
                <span>{item.sub}</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="am-shelf">
        <ShelfHead title="按心情来一点" sub="不同场景的入口，点开就是一组歌" />
        <div className="am-moods">
          {moods.map((mood) => (
            <button className="am-mood" key={mood.key} onClick={mood.onClick}>
              <span className="am-mood-card" style={{ backgroundImage: mood.tint }}>
                <span className="am-mood-mark">BD Music</span>
                <MoodArt kind={mood.key} />
              </span>
              <span className="am-mood-caption">
                <strong>{mood.title}</strong>
                <span>{mood.desc}</span>
              </span>
            </button>
          ))}
        </div>
      </section>

      {playlistsData.length > 0 && (
        <section className="am-shelf">
          <ShelfHead
            title="为你精选"
            sub="来自第三方接口的歌单"
            onMore={() => navigate({ page: 'search' })}
          />
          <div className="am-made-row">
            {playlistsData.slice(0, 4).map((item, index) => (
              <div
                className="am-made"
                key={item.id}
                role="button"
                tabIndex={0}
                style={{ backgroundImage: MADE_TINTS[index % MADE_TINTS.length] }}
                onClick={() => navigate({ page: 'playlist', id: item.id, title: item.name })}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') navigate({ page: 'playlist', id: item.id, title: item.name })
                }}
              >
                <span className="am-made-mark">BD Music</span>
                <span className="am-made-title">{item.name}</span>
                <span className="am-made-foot">
                  {item.creator || (item.tags || []).slice(0, 3).join(', ') || '精选歌单'}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {recent.length > 0 && (
        <section className="am-shelf">
          <ShelfHead title="最近播放" onMore={() => navigate({ page: 'recent' })} />
          <div className="am-row">
            {recent.map((song) => (
              <SongTile key={song.id} song={song} songs={recent} />
            ))}
          </div>
        </section>
      )}

      {newSongs.length > 0 && (
        <section className="am-shelf">
          <ShelfHead title="新歌速递" onMore={() => navigate({ page: 'search', keyword: '新歌' })} />
          <div className="am-row">
            {newSongs.slice(0, 12).map((song) => (
              <SongTile key={song.id} song={song} songs={newSongs} />
            ))}
          </div>
        </section>
      )}

      {charts.length > 0 && (
        <section className="am-shelf">
          <ShelfHead title="热门榜单" onMore={() => navigate({ page: 'search' })} />
          <div className="am-row">
            {charts.slice(0, 8).map((item) => (
              <div
                className="am-tile"
                key={item.id}
                role="button"
                tabIndex={0}
                onClick={() => navigate({ page: 'playlist', id: item.id, title: item.name })}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') navigate({ page: 'playlist', id: item.id, title: item.name })
                }}
              >
                <div className="am-tile-art">
                  <Cover src={item.cover} alt={item.name} seed={item.id} iconSize={30} />
                  <button
                    className="am-tile-play"
                    aria-label={`播放 ${item.name}`}
                    onClick={(event) => {
                      event.stopPropagation()
                      void playPlaylistById(item.id)
                    }}
                  >
                    <Play size={14} fill="currentColor" />
                  </button>
                </div>
                <span className="am-tile-title">{item.name}</span>
                <span className="am-tile-sub">{item.updateFrequency || `${formatCount(item.playCount)} 次播放`}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="am-shelf">
        <ShelfHead title="我的歌单" onMore={() => setCreating(true)} />
        <div className="am-row">
          <button className={cn('am-tile', 'am-tile-new')} onClick={() => setCreating(true)}>
            <span className="am-tile-add">
              <Plus size={20} />
            </span>
            <span className="am-tile-title">新建歌单</span>
            <span className="am-tile-sub">把喜欢的歌收进来</span>
          </button>
          {playlists.map((item) => (
            <div
              className="am-tile"
              key={item.id}
              role="button"
              tabIndex={0}
              onClick={() => navigate({ page: 'playlist', id: item.id, title: item.name })}
              onKeyDown={(event) => {
                if (event.key === 'Enter') navigate({ page: 'playlist', id: item.id, title: item.name })
              }}
            >
              <div className="am-tile-art">
                <Cover
                  src={item.songs[0]?.picUrl || item.songs[0]?.album?.picUrl}
                  alt={item.name}
                  seed={item.id}
                  iconSize={26}
                />
              </div>
              <span className="am-tile-title">{item.name}</span>
              <span className="am-tile-sub">{item.songs.length} 首</span>
            </div>
          ))}
        </div>
      </section>

      <footer className="am-foot">
        <Sparkles size={13} />
        内容来自公开第三方音乐接口 · 多源音源自动切换
      </footer>

      {creating && <CreatePlaylistDialog onClose={() => setCreating(false)} />}
    </div>
  )
}

function SongTile({ song, songs }: { song: Song; songs: Song[] }) {
  const index = Math.max(0, songs.findIndex((item) => item.id === song.id))
  const start = (): void => playSongs(songs, index)
  return (
    <div
      className="am-tile"
      role="button"
      tabIndex={0}
      onClick={start}
      onKeyDown={(event) => {
        if (event.key === 'Enter') start()
      }}
    >
      <div className="am-tile-art">
        <Cover src={song.picUrl || song.album?.picUrl} alt={song.name} seed={song.id} iconSize={26} />
        <button
          className="am-tile-play"
          aria-label={`播放 ${song.name}`}
          onClick={(event) => {
            event.stopPropagation()
            start()
          }}
        >
          <Play size={14} fill="currentColor" />
        </button>
      </div>
      <span className="am-tile-title">{song.name}</span>
      <span className="am-tile-sub">{artistsText(song)}</span>
    </div>
  )
}
