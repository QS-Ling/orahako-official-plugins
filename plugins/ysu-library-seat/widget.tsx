import { useEffect } from "react"
import type { DerivedComponentProps, ObservableSource, SlotComponent } from "@orahako/sdk"
import { Badge, Card, CardContent } from "@orahako/ui-primitives"
import type { LibrarySeatDictionary } from "./i18n"
import {
  classifyReservationPhase,
  formatShortTimeRange,
  normalizeSeatDateTime,
  type LibraryOverviewSnapshot,
  type ReservationPhase,
} from "./types"

export const LIBRARY_SEAT_WIDGET_ID = "library-seat-summary"

export interface LibrarySeatWidgetInject {
  readonly hooks: {
    readonly overview: ObservableSource<LibraryOverviewSnapshot>
  }
  readonly refresh: (force?: boolean) => Promise<void>
  readonly openMine: () => void
  readonly openSeats: () => void
}

export type LibrarySeatWidgetProps = DerivedComponentProps<
  Record<string, never>,
  LibrarySeatDictionary,
  undefined,
  undefined,
  LibrarySeatWidgetInject
>

function parseDateTimeMs(value: unknown): number | null {
  const str = normalizeSeatDateTime(value)
  if (!str) return null
  const ms = Date.parse(str.replace(" ", "T"))
  return Number.isNaN(ms) ? null : ms
}

function formatDurationCompact(totalMinutes: number): string {
  const mins = Math.max(1, Math.ceil(totalMinutes))
  const hours = Math.floor(mins / 60)
  const rem = mins % 60
  if (hours >= 24) {
    const days = Math.floor(hours / 24)
    return `${days} 天`
  }
  if (hours > 0) {
    return rem > 0 ? `${hours} 小时 ${rem} 分` : `${hours} 小时`
  }
  return `${rem} 分钟`
}

function phaseDotClass(phase: ReservationPhase): string {
  switch (phase) {
    case "checkedIn":
      return "bg-emerald-500"
    case "started":
    case "tempLeave":
      return "bg-amber-400"
    case "notStarted":
    case "pendingReview":
    case "pendingAgree":
      return "bg-primary"
    case "violation":
    case "rejected":
      return "bg-destructive"
    default:
      return "bg-muted-foreground/50"
  }
}

function computeTiming(
  begin: string,
  end: string
): { percent: number; remainingText: string | null; startsInText: string | null } {
  const startMs = parseDateTimeMs(begin)
  const endMs = parseDateTimeMs(end)
  if (startMs === null || endMs === null || endMs <= startMs) {
    return { percent: 0, remainingText: null, startsInText: null }
  }
  const now = Date.now()
  if (now < startMs) {
    return {
      percent: 0,
      remainingText: null,
      startsInText: formatDurationCompact((startMs - now) / 60_000),
    }
  }
  if (now >= endMs) {
    return { percent: 100, remainingText: null, startsInText: null }
  }
  const percent = Math.max(2, Math.min(100, ((now - startMs) / (endMs - startMs)) * 100))
  return {
    percent,
    remainingText: formatDurationCompact((endMs - now) / 60_000),
    startsInText: null,
  }
}

export const LibrarySeatOverviewWidget: SlotComponent<LibrarySeatWidgetProps> = (props) => {
  const { t, refresh, openMine, useOverview } = props
  const state = useOverview()

  useEffect(() => {
    if (state.status === "idle") {
      void refresh(false)
    }
  }, [refresh, state.status])

  if (state.status === "unauthenticated") {
    return null
  }

  // Only render when there is an active reservation (cached or live); never flash a skeleton
  const primaryResv = state.activeReservations[0]
  if (!primaryResv) {
    return null
  }

  const phase = classifyReservationPhase(primaryResv.resvStatus)
  const dev = primaryResv.resvDevInfoList[0]
  const seatName = dev?.devName ?? `#${primaryResv.resvId}`
  const locationText = [dev?.labName, dev?.roomName].filter(Boolean).join(" · ")
  const { percent, remainingText, startsInText } = computeTiming(
    primaryResv.resvBeginTime,
    primaryResv.resvEndTime
  )

  let rightPill: string | null = null
  let pillUrgent = false
  if (phase === "tempLeave") {
    const time =
      /\d{2}:\d{2}/.exec(primaryResv.tempLeaveEndTime ?? "")?.[0] ?? primaryResv.tempLeaveEndTime
    rightPill = time ? t("overview.tempLeaveUntil", { time }) : t("status.tempLeave")
    pillUrgent = true
  } else if (phase === "started" && primaryResv.latestCheckInTime) {
    const time =
      /\d{2}:\d{2}/.exec(primaryResv.latestCheckInTime)?.[0] ?? primaryResv.latestCheckInTime
    rightPill = t("overview.checkInBefore", { time })
    pillUrgent = true
  } else if (remainingText) {
    rightPill = t("overview.remaining", { time: remainingText })
    pillUrgent = true
  } else if (phase === "notStarted" && startsInText) {
    rightPill = t("overview.startsIn", { time: startsInText })
  }

  const isLive = phase === "checkedIn" || phase === "started" || phase === "tempLeave"
  const isWarning = phase === "tempLeave" || phase === "started"

  return (
    <Card
      role="button"
      tabIndex={0}
      onClick={openMine}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault()
          openMine()
        }
      }}
      className="cursor-pointer py-3.5 transition-colors hover:bg-accent/35 active:scale-[0.99]"
    >
      <CardContent className="flex flex-col gap-2 px-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-medium tracking-wide text-muted-foreground">
            <span className={`size-2 rounded-full ${phaseDotClass(phase)}`} />
            <span>{t(`status.${phase}`)}</span>
          </div>
          {rightPill && (
            <Badge
              variant={pillUrgent ? "default" : "secondary"}
              className="rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums"
            >
              {rightPill}
            </Badge>
          )}
        </div>

        <div className="flex items-baseline justify-between gap-3">
          <p className="min-w-0 truncate text-base leading-snug font-semibold tracking-tight text-foreground">
            {seatName}
          </p>
          <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
            {formatShortTimeRange(primaryResv.resvBeginTime, primaryResv.resvEndTime)}
          </span>
        </div>

        {locationText && (
          <p className="-mt-1 truncate text-xs text-muted-foreground">{locationText}</p>
        )}

        {isLive && (
          <div className="mt-0.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className={`h-full rounded-full transition-all ${
                isWarning ? "bg-amber-400" : "bg-foreground"
              }`}
              style={{ width: `${percent}%` }}
            />
          </div>
        )}
      </CardContent>
    </Card>
  )
}
