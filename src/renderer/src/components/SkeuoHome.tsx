import { ChevronRight, ListMusic, Play, Plus, RefreshCw, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { playSongs, startRadio } from '../player'
import { playPlaylistById } from '../actions'
import Cover from './Cover'
import { CreatePlaylistDialog } from './Dialogs'
import { useAppStore } from '../store'
import type { HomeData, Song } from '../types'
import { artistsText, cn, formatCount } from '../utils'

const CHART_TINTS = [
  'linear-gradient(158deg, #f4574f 0%, #c01f2a 100%)',
  'linear-gradient(158deg, #ff6a3d 0%, #d61f43 100%)',
  'linear-gradient(158deg, #4d8bff 0%, #1638c8 100%)',
  'linear-gradient(158deg, #5568f5 0%, #6a2bd8 100%)',
  'linear-gradient(158deg, #ff5387 0%, #b8145a 100%)',
  'linear-gradient(158deg, #ff9a3d 0%, #d4402a 100%)'
]

interface FeatureCard {
  tag: string
  title: string
  sub: string
  description: string
  cover?: string
  seed: string
  onOpen: () => void
  onPlay: () => void
}

function Feature({ item }: { item: FeatureCard }) {
  return (
    <div className="sk-feature">
      <div className="sk-feature-meta">
        <span className="sk-feature-tag">{item.tag}</span>
        <strong>{item.title}</strong>
        <span className="sk-feature-sub">{item.sub}</span>
      </div>
      <div className="sk-feature-card" role="button" tabIndex={0} onClick={item.onOpen}>
        <Cover src={item.cover} alt={item.title} seed={item.seed} className="sk-feature-img" iconSize={44} />
        <span className="sk-feature-shade" />
        <span className="sk-feature-desc">{item.description}</span>
        <button
          className="sk-feature-play"
          aria-label={`播放 ${item.title}`}
          onClick={(event) => {
            event.stopPropagation()
            item.onPlay()
          }}
        >
          <Play size={17} fill="currentColor" />
        </button>
      </div>
    </div>
  )
}

function AlbumTile({
  cover,
  title,
  sub,
  seed,
  onOpen,
  onPlay
}: {
  cover?: string
  title: string
  sub: string
  seed: string
  onOpen: () => void
  onPlay?: () => void
}) {
  return (
    <div className="sk-album" role="button" tabIndex={0} onClick={onOpen}>
      <div className="sk-album-cover">
        <Cover src={cover} alt={title} seed={seed} className="sk-album-img" iconSize={30} />
        {onPlay && (
          <button
            className="sk-album-play"
            aria-label={`播放 ${title}`}
            onClick={(event) => {
              event.stopPropagation()
              onPlay()
            }}
          >
            <Play size={15} fill="currentColor" />
          </button>
        )}
      </div>
      <div className="sk-album-title">{title}</div>
      <div className="sk-album-sub">{sub}</div>
    </div>
  )
}

function SectionTitle({ title, onMore }: { title: string; onMore?: () => void }) {
  return (
    <button className="sk-section-title" onClick={onMore} disabled={!onMore}>
      <span>{title}</span>
      <ChevronRight size={17} />
    </button>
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
  const [creating, setCreating] = useState(false)

  if (!data) {
    return (
      <div className="sk-page">
        <header className="sk-head">
          <h1>新发现</h1>
        </header>
        {loading ? (
          <>
            <div className="sk-feature-row">
              {[0, 1, 2].map((index) => (
                <div className="sk-feature" key={index}>
                  <div className="sk-feature-meta">
                    <span className="skeleton sk-line sk-line-sm" />
                    <span className="skeleton sk-line" />
                  </div>
                  <div className="skeleton sk-feature-skeleton" />
                </div>
              ))}
            </div>
            <section className="sk-section">
              <div className="skeleton sk-line sk-section-skeleton" />
              <div className="sk-wall">
                {[0, 1, 2, 3, 4, 5].map((index) => (
                  <div className="skeleton sk-album-skeleton" key={index} />
                ))}
              </div>
            </section>
          </>
        ) : (
          <div className="sk-empty">
            <p>{error || '内容没有加载出来，检查一下网络再试试。'}</p>
            <button className="ghost-btn" onClick={onReload}>
              重新加载
            </button>
          </div>
        )}
      </div>
    )
  }

  const daily = data.daily || []
  const hero = data?.hero
  const firstDaily = daily[0]
  const secondDaily = daily[1]

  const features: FeatureCard[] = [
    {
      tag: '每日更新',
      title: '今日推荐 30 首',
      sub: `${data?.dailyDate || '今天'} · 按你的口味生成`,
      description: firstDaily
        ? `${firstDaily.name} · ${artistsText(firstDaily)} 等 ${daily.length} 首`
        : '把你的听歌口味交给算法，每天都有新声音。',
      cover: firstDaily?.picUrl,
      seed: `daily-${data?.dailyDate || ''}`,
      onOpen: () => navigate({ page: 'daily' }),
      onPlay: () => void playPlaylistById('daily', daily)
    },
    {
      tag: '推荐歌单',
      title: hero?.name || '为你挑选的歌单',
      sub: hero ? `${hero.trackCount || 0} 首 · ${formatCount(hero.playCount)} 次播放` : '第三方接口精选',
      description: (hero?.description || '编辑整理的歌单，适合此刻循环。').replace(/\s+/g, ' ').slice(0, 58),
      cover: hero?.cover,
      seed: hero?.id || 'hero',
      onOpen: () => (hero ? navigate({ page: 'playlist', id: hero.id, title: hero.name }) : navigate({ page: 'search' })),
      onPlay: () => (hero ? void playPlaylistById(hero.id, hero.id === 'daily' ? daily : undefined) : void playPlaylistById('daily', daily))
    },
    {
      tag: '广播',
      title: '私人电台',
      sub: '不设终点，一直听下去',
      description: '根据你的听歌口味实时生成，永不重复。',
      cover: secondDaily?.picUrl || firstDaily?.picUrl,
      seed: 'radio',
      onOpen: () => navigate({ page: 'radio' }),
      onPlay: () => {
        navigate({ page: 'radio' })
        startRadio()
      }
    }
  ]

  return (
    <div className="sk-page">
      <header className="sk-head">
        <h1>新发现</h1>
        <button className="sk-refresh" onClick={onReload} disabled={loading}>
          <RefreshCw size={14} className={loading ? 'spin' : ''} />
          换一批
        </button>
      </header>

      <div className="sk-feature-row">
        {features.map((item) => (
          <Feature key={item.title} item={item} />
        ))}
      </div>

      {Boolean(data?.playlists.length) && (
        <section className="sk-section">
          <SectionTitle title="为你精选" onMore={() => navigate({ page: 'search' })} />
          <div className="sk-wall">
            {data?.playlists.slice(0, 12).map((item) => (
              <AlbumTile
                key={item.id}
                cover={item.cover}
                title={item.name}
                sub={item.creator || (item.tags || []).slice(0, 2).join(' · ') || '精选歌单'}
                seed={item.id}
                onOpen={() => navigate({ page: 'playlist', id: item.id, title: item.name })}
                onPlay={() => void playPlaylistById(item.id)}
              />
            ))}
          </div>
        </section>
      )}

      {Boolean(data?.newSongs.length) && (
        <section className="sk-section">
          <SectionTitle title="新歌速递" onMore={() => navigate({ page: 'search', keyword: '新歌' })} />
          <div className="sk-wall">
            {data?.newSongs.slice(0, 12).map((song: Song) => {
              const all = data?.newSongs || []
              const index = Math.max(0, all.findIndex((item) => item.id === song.id))
              const start = (): void => playSongs(all, index)
              return (
                <AlbumTile
                  key={song.id}
                  cover={song.picUrl || song.album?.picUrl}
                  title={song.name}
                  sub={artistsText(song)}
                  seed={song.id}
                  onOpen={start}
                  onPlay={start}
                />
              )
            })}
          </div>
        </section>
      )}

      {Boolean(data?.charts.length) && (
        <section className="sk-section">
          <SectionTitle title="热门榜单" onMore={() => navigate({ page: 'search' })} />
          <div className="sk-wall">
            {data?.charts.slice(0, 6).map((item, index) => (
              <div
                key={item.id}
                className="sk-chart"
                style={{ backgroundImage: CHART_TINTS[index % CHART_TINTS.length] }}
                role="button"
                tabIndex={0}
                onClick={() => navigate({ page: 'playlist', id: item.id, title: item.name })}
              >
                <div className="sk-chart-top">
                  <span className="sk-chart-label">Top 100</span>
                  <span className="sk-chart-mark">#music</span>
                </div>
                <div className="sk-chart-bottom">
                  <strong>{item.name}</strong>
                  {item.updateFrequency && <span>{item.updateFrequency}</span>}
                </div>
                <button
                  className="sk-chart-play"
                  aria-label={`播放 ${item.name}`}
                  onClick={(event) => {
                    event.stopPropagation()
                    void playPlaylistById(item.id)
                  }}
                >
                  <Play size={15} fill="currentColor" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="sk-section">
        <SectionTitle title="我的歌单" onMore={() => setCreating(true)} />
        <div className="sk-wall">
          <button className="sk-album sk-album-new" onClick={() => setCreating(true)}>
            <span className="sk-album-add">
              <Plus size={22} />
            </span>
            <span className="sk-album-title">新建歌单</span>
            <span className="sk-album-sub">把喜欢的歌收进来</span>
          </button>
          {playlists.map((item) => (
            <AlbumTile
              key={item.id}
              cover={item.songs[0]?.picUrl || item.songs[0]?.album?.picUrl}
              title={item.name}
              sub={`${item.songs.length} 首`}
              seed={item.id}
              onOpen={() => navigate({ page: 'playlist', id: item.id, title: item.name })}
            />
          ))}
          {!playlists.length && (
            <div className={cn('sk-album', 'sk-album-empty')}>
              <span className="sk-album-empty-icon">
                <ListMusic size={22} />
              </span>
              <span className="sk-album-title">还没有歌单</span>
              <span className="sk-album-sub">点左侧「新建歌单」开始整理</span>
            </div>
          )}
        </div>
      </section>

      <footer className="sk-foot">
        <Sparkles size={14} />
        内容来自公开第三方音乐接口 · 多源音源自动切换
      </footer>

      {creating && <CreatePlaylistDialog onClose={() => setCreating(false)} />}
    </div>
  )
}
