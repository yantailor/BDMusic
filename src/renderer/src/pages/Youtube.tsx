import { WebviewPage, YOUTUBE_CONFIG } from './Bilibili'

export default function YoutubePage({ active = true }: { active?: boolean }) {
  return <WebviewPage config={YOUTUBE_CONFIG} active={active} />
}
