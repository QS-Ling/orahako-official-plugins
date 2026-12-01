import { Minus, PlugZap, Plus, RotateCcw, X } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Badge, Button, Skeleton, useIsMobile } from "@orahako/ui-primitives"
import type { SeatDevice, SeatVisualState } from "../types"

export interface SeatMapItem {
  readonly seat: SeatDevice
  readonly visual: SeatVisualState
  readonly coord: { readonly left: number; readonly top: number } | null
  readonly hasPower: boolean
}

export interface SeatMapCanvasProps {
  readonly roomName: string
  readonly timeSummary: string
  readonly mapImageUrl: string | null
  readonly items: readonly SeatMapItem[]
  readonly loading?: boolean
  readonly gesturesDisabled?: boolean
  readonly emptyMessage?: string
  readonly onBookSeat: (seat: SeatDevice) => void
  readonly labels: {
    readonly powerTag: string
    readonly bookNow: string
  }
}

interface TransformState {
  scale: number
  x: number
  y: number
}

const MIN_SCALE = 1
const MAX_SCALE = 5
const DEFAULT_TRANSFORM: TransformState = { scale: 1, x: 0, y: 0 }

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function seatColorClass(visual: SeatVisualState, selected: boolean): string {
  if (selected) {
    return "bg-primary ring-2 ring-white shadow-md z-20"
  }
  switch (visual) {
    case "free":
      return "bg-emerald-500/90 hover:bg-emerald-400"
    case "partial":
      return "bg-amber-400/90"
    case "occupied":
      return "bg-rose-500/80"
    case "viewOnly":
      return "bg-slate-400/60"
    default:
      return "bg-muted-foreground/35"
  }
}

function pointWidthPercent(seat: SeatDevice): number {
  const raw = seat.pointSize?.["1"] ?? 12
  return clamp((raw / 1082) * 100, 0.9, 2.3)
}

/**
 * Full-bleed interactive seat selection map integrated with Orahako's shell scrims:
 * - On mobile, occupies `fixed inset-0 z-10` beneath the shell's z-40 top/bottom scrims
 *   so panning/zooming naturally glides under the blurred header and bottom nav.
 * - Floating controls dock cleanly to `--safe-area-inset-top` and `--mobile-bottom-nav-height`.
 * - No text overlays on seat dots (preserves the crisp printed numbers on the official floor plan).
 */
export function SeatMapCanvas(props: SeatMapCanvasProps) {
  const {
    roomName,
    timeSummary,
    mapImageUrl,
    items,
    loading = false,
    gesturesDisabled = false,
    emptyMessage,
    onBookSeat,
    labels,
  } = props

  const isMobile = useIsMobile()
  const [selectedSeat, setSelectedSeat] = useState<SeatDevice | null>(null)
  const [transform, setTransform] = useState<TransformState>(DEFAULT_TRANSFORM)
  const [animating, setAnimating] = useState(false)

  const viewportRef = useRef<HTMLDivElement | null>(null)
  const transformRef = useRef<TransformState>(DEFAULT_TRANSFORM)
  transformRef.current = transform

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const dragStartRef = useRef<{
    x: number
    y: number
    tx: number
    ty: number
    moved: boolean
  } | null>(null)
  const pinchStartRef = useRef<{
    dist: number
    midX: number
    midY: number
    scale: number
    tx: number
    ty: number
  } | null>(null)
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null)
  const suppressClickRef = useRef(false)

  const clearPointers = useCallback(() => {
    pointersRef.current.clear()
    dragStartRef.current = null
    pinchStartRef.current = null
    suppressClickRef.current = false
  }, [])

  const resetView = useCallback((smooth = true) => {
    setAnimating(smooth)
    setTransform(DEFAULT_TRANSFORM)
  }, [])

  useEffect(() => {
    setSelectedSeat(null)
    setTransform(DEFAULT_TRANSFORM)
    clearPointers()
  }, [clearPointers, roomName])

  // Immediately clear any in-flight pointers when a Drawer opens or window loses focus
  useEffect(() => {
    if (gesturesDisabled) {
      clearPointers()
    }
  }, [clearPointers, gesturesDisabled])

  useEffect(() => {
    if (typeof window === "undefined") return
    const onBlur = () => clearPointers()
    window.addEventListener("blur", onBlur)
    return () => window.removeEventListener("blur", onBlur)
  }, [clearPointers])

  // Prevent browser/WebView native viewport pinch-zoom on the map canvas
  useEffect(() => {
    const vp = viewportRef.current
    if (!vp) return
    const preventNativeTouchZoom = (e: TouchEvent) => {
      if (!gesturesDisabled) {
        e.preventDefault()
      }
    }
    vp.addEventListener("touchmove", preventNativeTouchZoom, { passive: false })
    return () => {
      vp.removeEventListener("touchmove", preventNativeTouchZoom)
    }
  }, [gesturesDisabled])

  const clampTranslation = useCallback(
    (nextScale: number, nextX: number, nextY: number): TransformState => {
      const vp = viewportRef.current
      if (!vp || nextScale <= 1) {
        return { scale: 1, x: 0, y: 0 }
      }
      const maxX = (vp.clientWidth * (nextScale - 1)) / 2 + 120
      const maxY = (vp.clientHeight * (nextScale - 1)) / 2 + 120
      return {
        scale: nextScale,
        x: clamp(nextX, -maxX, maxX),
        y: clamp(nextY, -maxY, maxY),
      }
    },
    []
  )

  const zoomAtPoint = useCallback(
    (targetScale: number, clientX: number, clientY: number, smooth = false) => {
      const vp = viewportRef.current
      const clampedScale = clamp(targetScale, MIN_SCALE, MAX_SCALE)
      if (!vp || clampedScale <= 1) {
        setAnimating(smooth)
        setTransform(DEFAULT_TRANSFORM)
        return
      }
      const rect = vp.getBoundingClientRect()
      const cx = clientX - (rect.left + rect.width / 2)
      const cy = clientY - (rect.top + rect.height / 2)
      const cur = transformRef.current
      const ratio = clampedScale / cur.scale
      const nextX = cx - (cx - cur.x) * ratio
      const nextY = cy - (cy - cur.y) * ratio
      setAnimating(smooth)
      setTransform(clampTranslation(clampedScale, nextX, nextY))
    },
    [clampTranslation]
  )

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (gesturesDisabled) return
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Ignore capture failures on synthetic or already-released pointers.
    }
    setAnimating(false)
    if (pointersRef.current.size >= 2 && !pointersRef.current.has(e.pointerId)) {
      // Guard against stale ghost pointers blocking gesture recognition.
      pointersRef.current.clear()
    }
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts = [...pointersRef.current.values()]
    if (pts.length === 1) {
      dragStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        tx: transformRef.current.x,
        ty: transformRef.current.y,
        moved: false,
      }
      pinchStartRef.current = null
    } else if (pts.length === 2) {
      const [p1, p2] = pts as [{ x: number; y: number }, { x: number; y: number }]
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y)
      pinchStartRef.current = {
        dist: Math.max(dist, 1),
        midX: (p1.x + p2.x) / 2,
        midY: (p1.y + p2.y) / 2,
        scale: transformRef.current.scale,
        tx: transformRef.current.x,
        ty: transformRef.current.y,
      }
      dragStartRef.current = null
      suppressClickRef.current = true
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts = [...pointersRef.current.values()]

    if (pts.length === 2 && pinchStartRef.current) {
      const [p1, p2] = pts as [{ x: number; y: number }, { x: number; y: number }]
      const vp = viewportRef.current
      if (!vp) return
      const rect = vp.getBoundingClientRect()
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y)
      const midX = (p1.x + p2.x) / 2
      const midY = (p1.y + p2.y) / 2
      const start = pinchStartRef.current
      const nextScale = clamp(start.scale * (dist / start.dist), MIN_SCALE, MAX_SCALE)
      const ratio = nextScale / start.scale
      const startCx = start.midX - (rect.left + rect.width / 2)
      const startCy = start.midY - (rect.top + rect.height / 2)
      const curCx = midX - (rect.left + rect.width / 2)
      const curCy = midY - (rect.top + rect.height / 2)
      const nextX = curCx - (startCx - start.tx) * ratio
      const nextY = curCy - (startCy - start.ty) * ratio
      setTransform(clampTranslation(nextScale, nextX, nextY))
      return
    }

    if (pts.length === 1 && dragStartRef.current) {
      const dx = e.clientX - dragStartRef.current.x
      const dy = e.clientY - dragStartRef.current.y
      if (Math.hypot(dx, dy) > 6) {
        dragStartRef.current.moved = true
        suppressClickRef.current = true
      }
      if (dragStartRef.current.moved && transformRef.current.scale > 1) {
        setTransform(
          clampTranslation(
            transformRef.current.scale,
            dragStartRef.current.tx + dx,
            dragStartRef.current.ty + dy
          )
        )
      }
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId)
    if (pointersRef.current.size < 2) {
      pinchStartRef.current = null
    }
    if (pointersRef.current.size === 0) {
      const wasDrag = dragStartRef.current?.moved ?? false
      dragStartRef.current = null
      if (!wasDrag) {
        const now = Date.now()
        const prev = lastTapRef.current
        if (
          prev &&
          now - prev.time < 280 &&
          Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 28
        ) {
          lastTapRef.current = null
          if (transformRef.current.scale < 2) {
            zoomAtPoint(2.8, e.clientX, e.clientY, true)
          } else {
            resetView(true)
          }
          suppressClickRef.current = true
        } else {
          lastTapRef.current = { time: now, x: e.clientX, y: e.clientY }
        }
      }
      setTimeout(() => {
        suppressClickRef.current = false
      }, 0)
    }
  }

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault()
    const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2
    zoomAtPoint(transformRef.current.scale * factor, e.clientX, e.clientY, false)
  }

  const canvasNode = (
    <div className="fixed inset-0 z-10 flex touch-none flex-col overflow-hidden bg-background animate-in fade-in-0 duration-150 md:relative md:inset-auto md:z-auto md:h-[calc(100dvh-11rem)] md:min-h-[480px] md:rounded-2xl">
      {/* Full-bleed gesture viewport */}
      <div
        ref={viewportRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={clearPointers}
        onLostPointerCapture={clearPointers}
        onWheel={handleWheel}
        onClick={() => {
          if (!suppressClickRef.current) setSelectedSeat(null)
        }}
        style={{ touchAction: "none" }}
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden select-none"
      >
        {loading ? (
          <div className="w-full max-w-4xl px-4">
            <Skeleton className="aspect-[16/10] w-full rounded-2xl" />
          </div>
        ) : (
          <>
            {items.length === 0 && emptyMessage && (
              <div className="pointer-events-none absolute z-10 rounded-full bg-secondary/85 px-4 py-2 text-xs text-muted-foreground shadow-md backdrop-blur-xl">
                {emptyMessage}
              </div>
            )}
            <div
              style={{
                transform: `translate3d(${transform.x}px, ${transform.y}px, 0) scale(${transform.scale})`,
                transition: animating
                  ? "transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)"
                  : "none",
                transformOrigin: "center center",
              }}
              className="w-full max-w-4xl px-3 will-change-transform"
            >
              <div
                className={`relative w-full overflow-hidden rounded-xl ${mapImageUrl ? "" : "aspect-[16/10] bg-muted/25"}`}
              >
                {mapImageUrl && (
                  <img
                    src={mapImageUrl}
                    alt={roomName}
                    draggable={false}
                    className="block h-auto w-full select-none dark:brightness-90 dark:contrast-105"
                  />
                )}
                {items.map(({ seat, visual, coord, hasPower }) => {
                  if (!coord) return null
                  const bookable = visual === "free"
                  const selected = selectedSeat?.devId === seat.devId
                  const sizePct = pointWidthPercent(seat)
                  return (
                    <button
                      key={seat.devId}
                      type="button"
                      disabled={!bookable}
                      aria-label={seat.devName}
                      title={`${seat.devName}${hasPower ? ` · ${labels.powerTag}` : ""}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        if (suppressClickRef.current || !bookable) return
                        setSelectedSeat(seat)
                      }}
                      style={{
                        left: `${coord.left}%`,
                        top: `${coord.top}%`,
                        width: `${sizePct}%`,
                      }}
                      className={`absolute aspect-square rounded-[28%] transition-shadow ${seatColorClass(visual, selected)} ${bookable ? "cursor-pointer" : "pointer-events-none"}`}
                    />
                  )
                })}
              </div>
            </div>
          </>
        )}

        {/* Floating zoom pill safely docked above the mobile bottom nav */}
        <div
          className={`absolute right-4 z-10 flex flex-col items-center gap-0.5 rounded-full bg-secondary/85 p-1 shadow-lg backdrop-blur-xl transition-all ${
            selectedSeat
              ? "bottom-[calc(var(--mobile-bottom-nav-height,calc(4rem+env(safe-area-inset-bottom,0px)))+5.5rem)] md:bottom-24"
              : "bottom-[calc(var(--mobile-bottom-nav-height,calc(4rem+env(safe-area-inset-bottom,0px)))+0.75rem)] md:bottom-4"
          }`}
        >
          <Button
            size="icon-sm"
            variant="ghost"
            className="rounded-full"
            onClick={(e) => {
              e.stopPropagation()
              const vp = viewportRef.current
              if (!vp) return
              const r = vp.getBoundingClientRect()
              zoomAtPoint(
                transform.scale * 1.45,
                r.left + r.width / 2,
                r.top + r.height / 2,
                true
              )
            }}
          >
            <Plus className="size-4" />
          </Button>
          <span className="font-mono text-[10px] text-muted-foreground">
            {transform.scale.toFixed(1)}x
          </span>
          <Button
            size="icon-sm"
            variant="ghost"
            className="rounded-full"
            disabled={transform.scale <= 1.01}
            onClick={(e) => {
              e.stopPropagation()
              const vp = viewportRef.current
              if (!vp) return
              const r = vp.getBoundingClientRect()
              zoomAtPoint(
                transform.scale / 1.45,
                r.left + r.width / 2,
                r.top + r.height / 2,
                true
              )
            }}
          >
            <Minus className="size-4" />
          </Button>
          {transform.scale > 1.01 && (
            <Button
              size="icon-sm"
              variant="ghost"
              className="rounded-full"
              onClick={(e) => {
                e.stopPropagation()
                resetView(true)
              }}
            >
              <RotateCcw className="size-3.5" />
            </Button>
          )}
        </div>
      </div>

      {/* Floating confirmation card safely docked above the mobile bottom nav */}
      {selectedSeat && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[calc(var(--mobile-bottom-nav-height,calc(4rem+env(safe-area-inset-bottom,0px)))+0.75rem)] z-20 px-4 md:bottom-4">
          <div className="pointer-events-auto flex items-center justify-between gap-3 rounded-2xl bg-secondary/92 px-3.5 py-2.5 shadow-xl backdrop-blur-xl">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-semibold text-foreground">
                  {selectedSeat.devName}
                </span>
                {(selectedSeat.devProp & 64) !== 0 && (
                  <Badge variant="secondary" className="h-4.5 gap-0.5 px-1.5 text-[10px]">
                    <PlugZap className="size-2.5" />
                    {labels.powerTag}
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 font-mono text-xs text-muted-foreground">{timeSummary}</p>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                size="icon-sm"
                variant="ghost"
                className="rounded-full"
                onClick={() => setSelectedSeat(null)}
              >
                <X className="size-4" />
              </Button>
              <Button
                size="sm"
                className="rounded-xl"
                onClick={() => {
                  const seat = selectedSeat
                  setSelectedSeat(null)
                  onBookSeat(seat)
                }}
              >
                {labels.bookNow}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )

  // Portal to document.body on mobile so PageTransition's transform never
  // traps `position: fixed` and causes controls to jump after route transitions.
  if (isMobile && typeof document !== "undefined") {
    return createPortal(canvasNode, document.body)
  }
  return canvasNode
}
