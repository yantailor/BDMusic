/**
 * 彩蛋里的拟音：全部用 Web Audio 现场合成，不带任何音频文件。
 * 做法参照 MochiTree 的 SoundEngine（振荡器 + 程序噪声），
 * 但默认关闭 —— 用户可能正在听歌，彩蛋音效不能和音乐抢声音。
 */
const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21]

export class XmasSfx {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private enabled = false
  private noise: AudioBuffer | null = null

  setEnabled(value: boolean): void {
    this.enabled = value
    if (!value) {
      if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend().catch(() => undefined)
      return
    }
    const ctx = this.ensure()
    if (ctx && ctx.state === 'suspended') void ctx.resume()
  }

  isEnabled(): boolean {
    return this.enabled
  }

  private ensure(): AudioContext | null {
    if (!this.enabled) return null
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return null
      this.ctx = new Ctor()
      this.master = this.ctx.createGain()
      this.master.gain.value = 0.5
      this.master.connect(this.ctx.destination)
      const length = Math.floor(this.ctx.sampleRate * 1.4)
      const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate)
      const data = buffer.getChannelData(0)
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1
      this.noise = buffer
    }
    return this.ctx
  }

  /** 戳麻薯：短促的钢片琴音，音高随麻薯序号变化 */
  poke(index: number): void {
    const ctx = this.ensure()
    const master = this.master
    if (!ctx || !master) return
    const semitone = SCALE[index % SCALE.length] + (index % 7 === 0 ? 12 : 0)
    const freq = 523.25 * Math.pow(2, semitone / 12)
    const t0 = ctx.currentTime
    for (const [type, gainValue, detune] of [
      ['triangle', 0.16, 0],
      ['sine', 0.1, 1200]
    ] as const) {
      const osc = ctx.createOscillator()
      osc.type = type
      osc.frequency.value = freq
      osc.detune.value = detune
      const gain = ctx.createGain()
      gain.gain.setValueAtTime(0.0001, t0)
      gain.gain.exponentialRampToValueAtTime(gainValue, t0 + 0.012)
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.5)
      osc.connect(gain)
      gain.connect(master)
      osc.start(t0)
      osc.stop(t0 + 0.55)
    }
    this.snowCrunch()
  }

  /** 八音盒铃音：合唱波/烟花时的一串上行音符 */
  chime(): void {
    const ctx = this.ensure()
    const master = this.master
    if (!ctx || !master) return
    const t0 = ctx.currentTime
    ;[0, 4, 7, 12].forEach((semitone, i) => {
      const osc = ctx.createOscillator()
      osc.type = 'sine'
      osc.frequency.value = 784 * Math.pow(2, semitone / 12)
      const gain = ctx.createGain()
      const start = t0 + i * 0.09
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(0.09, start + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 1.1)
      osc.connect(gain)
      gain.connect(master)
      osc.start(start)
      osc.stop(start + 1.2)
    })
  }

  /** 踩雪的沙沙声 */
  private snowCrunch(): void {
    const ctx = this.ctx
    const master = this.master
    if (!ctx || !this.noise || !master) return
    const src = ctx.createBufferSource()
    src.buffer = this.noise
    src.playbackRate.value = 1.4 + Math.random() * 0.35
    const bandpass = ctx.createBiquadFilter()
    bandpass.type = 'bandpass'
    bandpass.frequency.value = 1250 + Math.random() * 350
    bandpass.Q.value = 1.2
    const gain = ctx.createGain()
    const t0 = ctx.currentTime
    gain.gain.setValueAtTime(0.0008, t0)
    gain.gain.exponentialRampToValueAtTime(0.05, t0 + 0.018)
    gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.12)
    src.connect(bandpass)
    bandpass.connect(gain)
    gain.connect(master)
    src.start(t0, Math.random() * 0.9, 0.14)
  }

  dispose(): void {
    this.enabled = false
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined)
      this.ctx = null
      this.master = null
    }
  }
}

