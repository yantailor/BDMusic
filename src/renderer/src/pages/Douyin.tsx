import { WebviewPage, DOUYIN_CONFIG } from './Bilibili'

export default function DouyinPage({ active = true }: { active?: boolean }) {
  return <WebviewPage config={DOUYIN_CONFIG} active={active} />
}
