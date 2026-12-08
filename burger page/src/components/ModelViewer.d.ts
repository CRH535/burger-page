import type { CSSProperties, Ref } from 'react'

export default function ModelViewer(props: {
  url: string
  width?: number | string
  height?: number | string
  autoRotate?: boolean
  autoRotateSpeed?: number
  fit?: number
  tilt?: number
  startAngle?: number
  float?: number
  hoverTilt?: number
  shadowOpacity?: number
  onModelLoaded?: () => void
  prepareScene?: (scene: unknown) => unknown
  updateScene?: (scene: unknown, state: unknown, delta: number, reducedMotion: boolean) => boolean
  sceneState?: unknown
  style?: CSSProperties
  ref?: Ref<{ capture: (type?: string) => string | null }>
}): React.ReactNode
