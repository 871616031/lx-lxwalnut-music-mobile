import { Dimensions, StatusBar } from 'react-native'
import { getWindowSize as getWindowSizeRaw } from './nativeModules/utils'

import commonAction from '@/store/common/action'
import commonState from '@/store/common/state'
import { log } from './log'

export const HORIZONTAL_RATIO = 1.2

const SIZE_TOLERANCE = 8

export type SizeHandler = (size: { width: number; height: number }) => void
export const getWindowSize = async () => {
  return getWindowSizeRaw().then((size) => {
    const scale = Dimensions.get('window').scale
    size.width = size.width / scale
    size.height = size.height / scale
    return size
  })
}

const normalizeSize = (
  screen: { width: number; height: number },
  size: { width: number; height: number }
) => {
  // 投屏基准选择：
  // 正常手机/平板 screen 与原生窗口尺寸接近，沿用 screen 保持既有布局基准；
  // CarLife+ 等投屏会改变 density，导致 RN 的 screen 被缩放（实测 screen
  // 427x256 而原生窗口 714x428），此时以原生窗口尺寸为准，否则 UI 会按
  // 缩水后的尺寸渲染，出现卡片数/侧栏错乱的“不适配”问题。
  // 阈值 25%：正常场景 screen 与原生窗口差 <20%，投屏缩放场景约 40%。
  const nativeMismatch =
    size.width > 0 &&
    size.height > 0 &&
    (Math.abs(screen.width - size.width) > size.width * 0.25 ||
      Math.abs(screen.height - size.height) > size.height * 0.25)
  if (nativeMismatch) {
    // 保持原生窗口的横竖方向与宽高比，但把最短边归一到手机基准，
    // 否则原生投屏窗口的最短边（如 428）比手机基准（如 360）大，
    // 字体/图标会按 (428/393)^0.45 被放大约 20%。
    // screen 已被 density 缩水（如 256）时不可信，回退到 360。
    const screenShort = Math.min(screen.width, screen.height)
    const baseShort = screenShort >= 300 ? screenShort : 360
    const nativeShort = Math.min(size.width, size.height)
    const k = nativeShort > 0 ? baseShort / nativeShort : 1
    return {
      size: {
        width: Math.round(size.width * k),
        height: Math.round(size.height * k),
      },
      nativeMismatch: true,
      baseShort,
      native: size,
    }
  }
  if (screen.width && screen.height) {
    return {
      size: {
        width: Math.round(screen.width),
        height: Math.round(screen.height),
      },
      nativeMismatch: false,
      baseShort: 0,
      native: size,
    }
  }
  if (size.width) return { size, nativeMismatch: false, baseShort: 0, native: size }
  const win = Dimensions.get('window')
  return {
    size: {
      width: Math.round(win.width),
      height: Math.round(win.height) + (StatusBar.currentHeight ?? 0),
    },
    nativeMismatch: false,
    baseShort: 0,
    native: size,
  }
}

export const windowSizeTools = {
  size: {
    width: 0,
    height: 0,
  },
  nativeMismatch: false,
  listeners: [] as SizeHandler[],
  getSize() {
    return this.size
  },
  isNativeMismatch() {
    return this.nativeMismatch
  },
  onSizeChanged(handler: SizeHandler) {
    this.listeners.push(handler)

    return () => {
      this.listeners.splice(this.listeners.indexOf(handler), 1)
    }
  },
  // 车机端直接启动时原生窗口尺寸/Density 可能尚未就绪，需要在窗口变化及启动后
  // 重新按同一原生归一化基准同步，避免同方向尺寸变化被忽略导致侧栏图标数与间距不一致。
  async syncNativeSize() {
    try {
      const size = await getWindowSize()
      const screen = Dimensions.get('screen')
      const result = normalizeSize(screen, size)
      this.nativeMismatch = result.nativeMismatch
      // 投屏下 RN screen 被 density 缩水，StatusBar.currentHeight 仍可能是手机状态栏高度
      // （实测车机直开 36.24、手机点开 0.56），而投屏窗口不含手机状态栏。
      // 多出的 36dp 顶部留白会让侧栏最上一个图标偏下并少显示一个图标，
      // 因此投屏时统一归零，使两种启动方式的状态栏避让保持一致。
      const statusBarHeight = result.nativeMismatch ? 0 : Math.round(StatusBar.currentHeight ?? 0)
      if (commonState.statusbarHeight != statusBarHeight) {
        commonAction.setStatusbarHeight(statusBarHeight)
      }
      if (!this.size.width || !this.size.height) {
        this.size = result.size
      } else {
        this.setWindowSize(result.size.width, result.size.height)
      }
      return size
    } catch (err) {
      log.warn('sync native window size failed', err)
      return null
    }
  },
  async init() {
    Dimensions.addEventListener('change', () => {
      void this.syncNativeSize()
    })
    const size = await this.syncNativeSize()
    // 车机/投屏横屏启动时原生窗口尺寸与 density 可能晚于 JS 启动才稳定，
    // 等一小段时间再校验，确保首页与侧栏样式按最终尺寸计算。
    if (size && size.width > size.height) {
      await new Promise<void>((resolve) => setTimeout(resolve, 300))
      await this.syncNativeSize()
    }
    return size
  },
  setWindowSize(width: number, height: number) {
    const next = {
      width: Math.round(width),
      height: Math.round(height),
    }
    const prevHorizontal = this.size.width / this.size.height > HORIZONTAL_RATIO
    const nextHorizontal = next.width / next.height > HORIZONTAL_RATIO
    /*
      Absorb sub-pixel layout churn: a caller that measures a container derived from
      this size reports it back a few pixels off, and re-publishing that difference
      re-lays-out every consumer, which measures again. Orientation changes still pass.
    */
    if (
      this.size.width > 0 &&
      this.size.height > 0 &&
      prevHorizontal === nextHorizontal &&
      Math.abs(next.width - this.size.width) < SIZE_TOLERANCE &&
      Math.abs(next.height - this.size.height) < SIZE_TOLERANCE
    ) {
      return
    }
    this.size = next
    if (prevHorizontal !== nextHorizontal) commonAction.resetFullscreenDetail()
    for (const handler of this.listeners) handler(this.size)
  },
}
