import { memo, useCallback, useRef, useEffect } from 'react'
import { type LayoutChangeEvent, StyleSheet, View, StatusBar, Dimensions } from 'react-native'
import commonState from '@/store/common/state'
import { setStatusbarHeight } from '@/core/common'
import { windowSizeTools } from '@/utils/windowSizeTools'

const getStatusbarHeight = () => StatusBar.currentHeight ?? 0

export default memo(
  () => {
    const currentHeightRef = useRef(commonState.statusbarHeight)
    const dimensionsChangedRef = useRef(true)
    const layoutHeightRef = useRef(0)
    const handleLayout = useCallback(
      ({
        nativeEvent: { layout },
      }: LayoutChangeEvent | { nativeEvent: { layout: { width: number; height: number } } }) => {
        const currentSize = windowSizeTools.getSize()
        /*
          This view fills the content area, whose size is derived FROM windowSizeTools.
          Writing the measured layout back into windowSizeTools therefore closes a loop:
          the container resizes, reports itself, every consumer re-renders, the container
          resizes again by a few pixels, and the whole UI oscillates left/right
          (measured: 1124x813 <-> 1128x817, ~21 times per 5s). Only seed the size when
          windowSizeTools has none yet; afterwards it is owned by init()/Dimensions.
        */
        if (!currentSize.width || !currentSize.height) {
          windowSizeTools.setWindowSize(layout.width, layout.height)
        }

        const height = windowSizeTools.isNativeMismatch() ? 0 : getStatusbarHeight()
        const actualHeight = commonState.statusbarHeight
        currentHeightRef.current = height
        // 始终以实际 state 为准纠偏，避免其他初始化路径写回手机状态栏高度后 ref 误判为已同步
        if (actualHeight != height) {
          setStatusbarHeight(height)
        }

        const layoutChanged = Math.abs(layout.height - layoutHeightRef.current) >= 1
        if (!dimensionsChangedRef.current && !layoutChanged) return
        layoutHeightRef.current = layout.height
        dimensionsChangedRef.current = false
      },
      []
    )
    useEffect(() => {
      // 尺寸同步统一由 windowSizeTools 的原生归一化监听处理，此处仅标记状态栏待复核
      const subscription = Dimensions.addEventListener('change', () => {
        dimensionsChangedRef.current = true
      })

      return () => {
        subscription.remove()
      }
    }, [])
    return <View style={StyleSheet.absoluteFill} onLayout={handleLayout} />
  },
  () => true
)
