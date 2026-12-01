import { ChevronDown, DoorOpen, Plus, Search, X } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import type { DerivedComponentProps, SlotComponent } from "@orahako/sdk"
import {
  Badge,
  Button,
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  GroupedList,
  Input,
  Skeleton,
  Spinner,
} from "@orahako/ui-primitives"
import type { LibrarySeatController } from "../controller"
import type { LibrarySeatDictionary } from "../i18n"
import {
  addMinutesToHHmm,
  computeStudyRoomFreeSlots,
  evaluateStudyRoomSlot,
  formatCompactYmd,
  formatYmd,
  getStudyRoomOccupiedSegments,
  minutesToHHmm,
  roundUpToInterval,
  type SeatMemberOption,
  type StudyRoomAvailability,
  type StudyRoomDevice,
  type StudyRoomKind,
  type StudyRoomLab,
} from "../types"

export interface LibraryRoomsPageInject {
  readonly controller: LibrarySeatController
  readonly registerRefresh: (handler: () => Promise<void>) => () => void
}

export type LibraryRoomsPageProps = DerivedComponentProps<
  Record<string, never>,
  LibrarySeatDictionary,
  undefined,
  undefined,
  LibraryRoomsPageInject
>

const TIMELINE_START_MIN = 8 * 60
const TIMELINE_END_MIN = 22 * 60
const TIMELINE_SPAN_MIN = TIMELINE_END_MIN - TIMELINE_START_MIN
const TIMELINE_TICK_MINS = [8 * 60, 11 * 60 + 30, 15 * 60, 18 * 60 + 30, 22 * 60] as const

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

function toTimelinePct(minutes: number): number {
  return Math.max(0, Math.min(100, ((minutes - TIMELINE_START_MIN) / TIMELINE_SPAN_MIN) * 100))
}

function generateTimeOptions(startHHmm = "08:00", endHHmm = "22:00", step = 10): string[] {
  const start = toMinutes(startHHmm)
  const end = toMinutes(endHHmm)
  const options: string[] = []
  for (let m = start; m <= end; m += step) {
    options.push(minutesToHHmm(m))
  }
  return options
}

function dateWithOffset(days: number): Date {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return d
}

export const LibraryRoomsPage: SlotComponent<LibraryRoomsPageProps> = (props) => {
  const { t, controller, registerRefresh } = props

  const [authError, setAuthError] = useState<string | null>(null)
  const [initializing, setInitializing] = useState(true)
  const [publicConfig, setPublicConfig] = useState<Record<string, string>>({})
  const [roomKinds, setRoomKinds] = useState<StudyRoomKind[]>([])
  const [selectedKindId, setSelectedKindId] = useState<number | null>(null)
  const [roomLabs, setRoomLabs] = useState<StudyRoomLab[]>([])
  const [selectedLabId, setSelectedLabId] = useState<string>("all")
  const [dayOffset, setDayOffset] = useState<0 | 1>(0)
  const [startTime, setStartTime] = useState(() => {
    const now = roundUpToInterval(new Date(), 10)
    return now < "08:00" ? "08:00" : now > "20:00" ? "20:00" : now
  })
  const [endTime, setEndTime] = useState(() => addMinutesToHHmm(startTime, 120, "22:00"))
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false)
  const [expandedTimeField, setExpandedTimeField] = useState<"start" | "end" | null>(null)
  const [rooms, setRooms] = useState<StudyRoomDevice[]>([])
  const [loading, setLoading] = useState(false)
  const [bookingTarget, setBookingTarget] = useState<{
    room: StudyRoomDevice
    begin: string
    end: string
  } | null>(null)
  const [topic, setTopic] = useState("")
  const [extraMembers, setExtraMembers] = useState<SeatMemberOption[]>([])
  const [memberQuery, setMemberQuery] = useState("")
  const [memberResults, setMemberResults] = useState<SeatMemberOption[]>([])
  const [searchingMembers, setSearchingMembers] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const bookingBodyRef = useRef<HTMLDivElement | null>(null)

  const scrollBookingToBottom = useCallback(() => {
    requestAnimationFrame(() => {
      const el = bookingBodyRef.current
      if (el) {
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" })
      }
    })
  }, [])

  const timeOptions = useMemo(() => generateTimeOptions("08:00", "22:00", 10), [])
  const roomDate = useMemo(() => dateWithOffset(dayOffset), [dayOffset])
  const roomDateYmd = useMemo(() => formatYmd(roomDate), [roomDate])

  const bootstrap = useCallback(async () => {
    if (!controller.isAuthenticated()) {
      setAuthError(t("auth.loginRequired"))
      setInitializing(false)
      return
    }
    if (!controller.hasCasSlice()) {
      setAuthError(t("auth.casUnavailable"))
      setInitializing(false)
      return
    }
    setInitializing(true)
    setAuthError(null)
    try {
      const [kinds, cfg] = await Promise.all([
        controller.client.getRoomMenu(),
        controller.client.getPublicConfig().catch(() => ({}) as Record<string, string>),
      ])
      setRoomKinds(kinds)
      setPublicConfig(cfg)
      if (kinds[0] && selectedKindId === null) {
        setSelectedKindId(kinds[0].kindId)
      }
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : String(e))
    } finally {
      setInitializing(false)
    }
  }, [controller, selectedKindId, t])

  useEffect(() => {
    void bootstrap()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const loadRooms = useCallback(
    async (kindId: number, date: Date, labVal: string) => {
      setLoading(true)
      try {
        const labId = labVal !== "all" ? Number(labVal) : undefined
        const [labs, list] = await Promise.all([
          controller.client.getRoomLabs(kindId).catch(() => [] as StudyRoomLab[]),
          controller.client.getStudyRooms({
            kindId,
            compactYmd: formatCompactYmd(date),
            labId,
          }),
        ])
        setRoomLabs(labs)
        setRooms(list)
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e))
      } finally {
        setLoading(false)
      }
    },
    [controller]
  )

  useEffect(() => {
    if (selectedKindId !== null && !initializing && !authError) {
      void loadRooms(selectedKindId, roomDate, selectedLabId)
    }
  }, [authError, initializing, loadRooms, roomDate, selectedKindId, selectedLabId])

  useEffect(() => {
    return registerRefresh(async () => {
      if (authError) {
        await bootstrap()
        return
      }
      if (selectedKindId !== null) {
        await loadRooms(selectedKindId, roomDate, selectedLabId)
      }
    })
  }, [authError, bootstrap, loadRooms, registerRefresh, roomDate, selectedKindId, selectedLabId])

  const activeKind = roomKinds.find((k) => k.kindId === selectedKindId) ?? null
  const startOptions = useMemo(() => timeOptions.slice(0, -6), [timeOptions])
  const endOptions = useMemo(
    () => timeOptions.filter((opt) => opt > startTime),
    [startTime, timeOptions]
  )

  function reasonLabel(avail: StudyRoomAvailability): string {
    switch (avail.reason) {
      case "ok":
        return t("rooms.bookRoom")
      case "conflict":
        return t("rooms.unavailableConflict")
      case "past":
        return t("rooms.unavailablePast")
      case "outsideOpen":
        return t("rooms.unavailableClosed")
      case "tooShort":
        return t("rooms.unavailableTooShort", { min: avail.minMinutes })
      case "tooLong":
        return t("rooms.unavailableTooLong", { max: avail.maxMinutes })
      default:
        return t("rooms.unavailableConflict")
    }
  }

  const currentUser = controller.client.getCachedUser()

  // Debounced member search when typing teammate student ID or name
  useEffect(() => {
    if (!bookingTarget) return
    const q = memberQuery.trim()
    if (q.length < 2) {
      setMemberResults([])
      setSearchingMembers(false)
      return
    }
    let cancelled = false
    setSearchingMembers(true)
    const timer = setTimeout(() => {
      void controller.client
        .searchMembers(q)
        .then((list) => {
          if (!cancelled) setMemberResults(list)
        })
        .catch(() => {
          if (!cancelled) setMemberResults([])
        })
        .finally(() => {
          if (!cancelled) setSearchingMembers(false)
        })
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [bookingTarget, controller, memberQuery])

  // Keep search results / empty state visible above the footer when typing inside the Drawer
  useEffect(() => {
    if (!bookingTarget) return
    if (searchingMembers || memberResults.length > 0 || memberQuery.trim().length >= 2) {
      scrollBookingToBottom()
    }
  }, [bookingTarget, memberQuery, memberResults, scrollBookingToBottom, searchingMembers])

  async function handleSubmit(): Promise<void> {
    if (!bookingTarget) return
    if (publicConfig.resvCode && publicConfig.resvCode !== "0") {
      toast.error(t("seats.captchaUnsupported"))
      return
    }
    const selfAccNo = currentUser?.accNo ?? (await controller.client.ensureSession()).accNo
    const memberAccNos = [
      selfAccNo,
      ...extraMembers.map((m) => m.accNo).filter((id) => id !== selfAccNo),
    ]
    if (
      memberAccNos.length < bookingTarget.room.minUser ||
      memberAccNos.length > bookingTarget.room.maxUser
    ) {
      return
    }
    setSubmitting(true)
    try {
      await controller.client.reserveStudyRoom({
        devId: bookingTarget.room.devId,
        beginTime: `${roomDateYmd} ${bookingTarget.begin}:00`,
        endTime: `${roomDateYmd} ${bookingTarget.end}:00`,
        topic: topic.trim() || "学术研讨",
        members: memberAccNos,
      })
      toast.success(t("rooms.reserveSuccess", { room: bookingTarget.room.devName }))
      setBookingTarget(null)
      setTopic("")
      setExtraMembers([])
      setMemberQuery("")
      setMemberResults([])
      if (selectedKindId !== null) {
        void loadRooms(selectedKindId, roomDate, selectedLabId)
      }
      void controller.refreshOverview(true)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setSubmitting(false)
    }
  }

  const now = new Date()
  const isToday = dayOffset === 0
  const nowMinutes = now.getHours() * 60 + now.getMinutes()
  const selStartPct = toTimelinePct(toMinutes(startTime))
  const selEndPct = toTimelinePct(toMinutes(endTime))
  const pastPct = isToday ? toTimelinePct(nowMinutes) : 0
  const dayLabel = isToday ? t("seats.today") : t("seats.tomorrow")
  const timeSummary = `${dayLabel} ${startTime}–${endTime}`

  // Sort: currently bookable rooms first, then natural room-name order within each group
  const sortedRoomEntries = useMemo(() => {
    const refNow = new Date()
    const entries = rooms.map((room) => ({
      room,
      avail: evaluateStudyRoomSlot(room, roomDateYmd, startTime, endTime, refNow),
      occupied: getStudyRoomOccupiedSegments(room),
      freeSlots: computeStudyRoomFreeSlots(room, roomDateYmd, refNow),
    }))
    entries.sort((a, b) => {
      if (a.avail.available !== b.avail.available) {
        return a.avail.available ? -1 : 1
      }
      return a.room.devName.localeCompare(b.room.devName, "zh-CN", { numeric: true })
    })
    return entries
  }, [endTime, roomDateYmd, rooms, startTime])

  if (initializing) {
    return <Skeleton className="h-56 w-full rounded-2xl" />
  }

  if (authError) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <DoorOpen />
          </EmptyMedia>
          <EmptyTitle>{t("tabs.rooms")}</EmptyTitle>
          <EmptyDescription>{authError}</EmptyDescription>
        </EmptyHeader>
        <Button variant="outline" onClick={() => void bootstrap()}>
          {t("auth.retry")}
        </Button>
      </Empty>
    )
  }

  return (
    <div className="flex flex-col gap-3.5">
      {/* Single clean selector pill matching Orahako's soft surface language */}
      <button
        type="button"
        onClick={() => setFilterDrawerOpen(true)}
        className="flex h-10 w-full items-center justify-between gap-2 rounded-full bg-secondary/80 px-4 text-left shadow-xs backdrop-blur-xl transition-opacity active:opacity-80"
      >
        <div className="flex min-w-0 items-center gap-1.5 truncate text-xs">
          <span className="truncate font-medium text-foreground">
            {activeKind?.kindName ?? t("tabs.rooms")}
          </span>
          <span className="shrink-0 text-muted-foreground">·</span>
          <span className="shrink-0 font-mono text-muted-foreground">{timeSummary}</span>
        </div>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </button>

      {loading ? (
        <Skeleton className="h-48 w-full rounded-2xl" />
      ) : sortedRoomEntries.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <DoorOpen />
            </EmptyMedia>
            <EmptyTitle>{t("rooms.noRooms")}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <GroupedList inset="edge">
          {sortedRoomEntries.map(({ room, avail, occupied, freeSlots }) => {
            const maxMins = room.resvRule?.maxResvTime ?? 240

            return (
              <div key={room.devId} className="flex flex-col gap-3 px-4 py-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold text-foreground">{room.devName}</span>
                      <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">
                        {t("rooms.capacity", { min: room.minUser, max: room.maxUser })}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {room.labName} ·{" "}
                      {t("rooms.openHours", { start: room.openStart, end: room.openEnd })}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant={avail.available ? "default" : "outline"}
                    disabled={!avail.available}
                    onClick={() =>
                      setBookingTarget({ room, begin: startTime, end: endTime })
                    }
                  >
                    {reasonLabel(avail)}
                  </Button>
                </div>

                {/* Decoupled 08:00-22:00 timeline: flat room-state track + hollow selection caliper */}
                <div className="flex flex-col gap-1.5">
                  <div className="relative flex h-4 items-center">
                    <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-muted">
                      {/* Past time (single flat muted layer) */}
                      {pastPct > 0 && (
                        <div
                          className="absolute inset-y-0 left-0 bg-foreground/15 dark:bg-foreground/12"
                          style={{ width: `${pastPct}%` }}
                        />
                      )}
                      {/* Occupied slots (single flat coral tone, no translucent stacking) */}
                      {occupied.map((seg) => {
                        const left = toTimelinePct(seg.startMin)
                        const right = toTimelinePct(seg.endMin)
                        return (
                          <div
                            key={`${seg.startMin}-${seg.endMin}`}
                            title={`${seg.startLabel}–${seg.endLabel}`}
                            className="absolute inset-y-0 bg-rose-500/70 dark:bg-rose-500/60"
                            style={{ left: `${left}%`, width: `${Math.max(1, right - left)}%` }}
                          />
                        )
                      })}
                    </div>
                    {/* Hollow caliper frame wrapping the track to mark selected query window */}
                    {selEndPct > selStartPct && (
                      <div
                        className={`pointer-events-none absolute inset-y-0 rounded-[5px] border-2 bg-transparent ${
                          avail.available
                            ? "border-foreground"
                            : "border-rose-600 dark:border-rose-400"
                        }`}
                        style={{
                          left: `${selStartPct}%`,
                          width: `${Math.max(2, selEndPct - selStartPct)}%`,
                        }}
                      />
                    )}
                  </div>
                  {/* Evenly spaced proportional ticks (08:00, 11:30, 15:00, 18:30, 22:00) */}
                  <div className="relative h-3.5 font-mono text-[10px] text-muted-foreground">
                    {TIMELINE_TICK_MINS.map((tickMin) => {
                      const pct = toTimelinePct(tickMin)
                      const align =
                        tickMin === TIMELINE_START_MIN
                          ? "left-0"
                          : tickMin === TIMELINE_END_MIN
                            ? "right-0"
                            : "-translate-x-1/2"
                      return (
                        <span
                          key={tickMin}
                          className={`absolute top-0 ${align}`}
                          style={
                            tickMin === TIMELINE_START_MIN || tickMin === TIMELINE_END_MIN
                              ? undefined
                              : { left: `${pct}%` }
                          }
                        >
                          {minutesToHHmm(tickMin)}
                        </span>
                      )
                    })}
                  </div>
                </div>

                {/* Direct-pick free slot pills */}
                {freeSlots.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-muted-foreground">
                      {t("rooms.freeSlotsLabel")}:
                    </span>
                    {freeSlots.map((slot) => {
                      const slotDur = Math.min(slot.endMin - slot.startMin, Math.min(120, maxMins))
                      const quickEnd = minutesToHHmm(slot.startMin + slotDur)
                      return (
                        <button
                          key={`${slot.startMin}-${slot.endMin}`}
                          type="button"
                          onClick={() => {
                            setStartTime(slot.startLabel)
                            setEndTime(quickEnd)
                            setBookingTarget({ room, begin: slot.startLabel, end: quickEnd })
                          }}
                          className="rounded-lg bg-emerald-500/12 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-700 transition-colors hover:bg-emerald-500/20 dark:text-emerald-300"
                        >
                          {slot.startLabel}–{slot.endLabel}
                        </button>
                      )
                    })}
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground">{t("rooms.noFreeSlots")}</p>
                )}
              </div>
            )
          })}
        </GroupedList>
      )}

      {/* Unified Study Room Filter + Time Drawer (single-level, no nested drawer) */}
      <Drawer
        open={filterDrawerOpen}
        onOpenChange={(open) => {
          setFilterDrawerOpen(open)
          if (!open) setExpandedTimeField(null)
        }}
      >
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>{t("rooms.filterTitle")}</DrawerTitle>
          </DrawerHeader>
          <div className="flex max-h-[68dvh] flex-col gap-4 overflow-y-auto px-4 pb-2">
            {/* Kind pills */}
            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-muted-foreground">{t("rooms.kindLabel")}</span>
              <div className="flex flex-wrap gap-1.5">
                {roomKinds.map((kind) => {
                  const active = kind.kindId === selectedKindId
                  return (
                    <button
                      key={kind.kindId}
                      type="button"
                      onClick={() => {
                        setSelectedKindId(kind.kindId)
                        setSelectedLabId("all")
                      }}
                      className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? "bg-foreground text-background"
                          : "bg-secondary/70 text-foreground hover:bg-secondary"
                      }`}
                    >
                      {kind.kindName}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Floor pills */}
            {roomLabs.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <span className="text-xs text-muted-foreground">{t("rooms.labLabel")}</span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelectedLabId("all")}
                    className={`rounded-xl px-2.5 py-1.5 text-xs transition-colors ${
                      selectedLabId === "all"
                        ? "bg-primary/15 font-medium text-primary"
                        : "bg-secondary/60 text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {t("rooms.allLabs")}
                  </button>
                  {roomLabs.map((lab) => {
                    const active = selectedLabId === String(lab.labId)
                    return (
                      <button
                        key={lab.labId}
                        type="button"
                        onClick={() => setSelectedLabId(String(lab.labId))}
                        className={`rounded-xl px-2.5 py-1.5 text-xs transition-colors ${
                          active
                            ? "bg-primary/15 font-medium text-primary"
                            : "bg-secondary/60 text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {lab.labName}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Day toggle */}
            <div className="grid grid-cols-2 gap-2">
              <Button
                size="sm"
                variant={dayOffset === 0 ? "default" : "secondary"}
                onClick={() => setDayOffset(0)}
              >
                {t("seats.today")}
              </Button>
              <Button
                size="sm"
                variant={dayOffset === 1 ? "default" : "secondary"}
                onClick={() => setDayOffset(1)}
              >
                {t("seats.tomorrow")}
              </Button>
            </div>

            {/* Inline expandable start/end time pickers */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() =>
                  setExpandedTimeField((prev) => (prev === "start" ? null : "start"))
                }
                className={`flex items-center justify-between rounded-xl px-3 py-2.5 text-xs transition-colors ${
                  expandedTimeField === "start"
                    ? "bg-primary/15 text-primary"
                    : "bg-secondary/70 text-foreground"
                }`}
              >
                <span className="text-muted-foreground">{t("seats.startTime")}</span>
                <span className="font-mono font-medium">{startTime}</span>
              </button>
              <button
                type="button"
                onClick={() => setExpandedTimeField((prev) => (prev === "end" ? null : "end"))}
                className={`flex items-center justify-between rounded-xl px-3 py-2.5 text-xs transition-colors ${
                  expandedTimeField === "end"
                    ? "bg-primary/15 text-primary"
                    : "bg-secondary/70 text-foreground"
                }`}
              >
                <span className="text-muted-foreground">{t("seats.endTime")}</span>
                <span className="font-mono font-medium">{endTime}</span>
              </button>
            </div>

            {expandedTimeField !== null && (
              <div className="grid max-h-40 grid-cols-4 gap-1.5 overflow-y-auto rounded-xl bg-muted/40 p-2">
                {(expandedTimeField === "start" ? startOptions : endOptions).map((opt) => {
                  const selected =
                    expandedTimeField === "start" ? opt === startTime : opt === endTime
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => {
                        if (expandedTimeField === "start") {
                          setStartTime(opt)
                          if (opt >= endTime) {
                            setEndTime(addMinutesToHHmm(opt, 120, "22:00"))
                          }
                        } else {
                          setEndTime(opt)
                        }
                        setExpandedTimeField(null)
                      }}
                      className={`rounded-lg py-1.5 font-mono text-xs transition-colors ${
                        selected
                          ? "bg-foreground font-medium text-background"
                          : "bg-background/70 text-foreground hover:bg-background"
                      }`}
                    >
                      {opt}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
          <DrawerFooter>
            <Button onClick={() => setFilterDrawerOpen(false)}>{t("seats.confirmTimeBtn")}</Button>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>

      {/* Study room booking Drawer */}
      <Drawer
        open={bookingTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setBookingTarget(null)
            setMemberQuery("")
            setMemberResults([])
          }
        }}
      >
        {bookingTarget && (() => {
          const selfAccNo = currentUser?.accNo ?? 0
          const totalCount = 1 + extraMembers.length
          const minUser = Math.max(1, bookingTarget.room.minUser || 1)
          const maxUser = Math.max(minUser, bookingTarget.room.maxUser || minUser)
          const missingCount = Math.max(0, minUser - totalCount)
          const atMax = totalCount >= maxUser
          const canSubmit = !submitting && totalCount >= minUser && totalCount <= maxUser

          return (
            <DrawerContent>
              <DrawerHeader>
                <DrawerTitle>{t("rooms.confirmTitle")}</DrawerTitle>
                <DrawerDescription>
                  {bookingTarget.room.labName} · {bookingTarget.room.devName}
                </DrawerDescription>
              </DrawerHeader>
              <div
                ref={bookingBodyRef}
                className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-4 pb-2 text-sm"
              >
                <div className="flex items-center justify-between rounded-xl bg-muted/50 px-3 py-2.5">
                  <span className="text-xs text-muted-foreground">{t("seats.confirmTime")}</span>
                  <span className="font-mono text-xs font-medium text-foreground">
                    {roomDateYmd} {bookingTarget.begin}–{bookingTarget.end}
                  </span>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-xs text-muted-foreground">{t("rooms.topicLabel")}</label>
                  <Input
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    placeholder={t("rooms.topicPlaceholder")}
                  />
                </div>

                {/* Members section with live min/max count validation */}
                {maxUser > 1 && (
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-muted-foreground">
                        {t("rooms.membersLabel", {
                          count: totalCount,
                          min: minUser,
                          max: maxUser,
                        })}
                      </span>
                      {missingCount > 0 && (
                        <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                          {t("rooms.needMoreMembers", { count: missingCount })}
                        </span>
                      )}
                    </div>

                    {/* Selected member chips */}
                    <div className="flex flex-wrap gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2.5 py-1 text-xs font-medium text-foreground">
                        <span>{currentUser?.trueName || currentUser?.logonName || t("rooms.memberSelfTag")}</span>
                        <span className="text-[10px] text-muted-foreground">
                          ({t("rooms.memberSelfTag")})
                        </span>
                      </span>
                      {extraMembers.map((member) => (
                        <span
                          key={member.accNo}
                          className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2.5 py-1 text-xs font-medium text-primary"
                        >
                          <span>{member.trueName || member.logonName}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setExtraMembers((prev) =>
                                prev.filter((item) => item.accNo !== member.accNo)
                              )
                            }
                            className="rounded-full p-0.5 hover:bg-primary/20"
                          >
                            <X className="size-3" />
                          </button>
                        </span>
                      ))}
                    </div>

                    {/* Teammate search input */}
                    {!atMax && (
                      <div className="flex flex-col gap-1.5">
                        <div className="relative">
                          <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
                          <Input
                            value={memberQuery}
                            onChange={(e) => setMemberQuery(e.target.value)}
                            onFocus={() => {
                              setTimeout(scrollBookingToBottom, 180)
                            }}
                            placeholder={t("rooms.memberSearchPlaceholder")}
                            className="h-9 rounded-xl pl-8 text-xs"
                          />
                        </div>

                        {searchingMembers && (
                          <p className="px-1 text-xs text-muted-foreground">
                            {t("rooms.memberSearching")}
                          </p>
                        )}

                        {!searchingMembers && memberQuery.trim().length >= 2 && memberResults.length === 0 && (
                          <p className="px-1 text-xs text-muted-foreground">
                            {t("rooms.memberNoResult")}
                          </p>
                        )}

                        {memberResults.length > 0 && (
                          <div className="flex max-h-36 flex-col gap-1 overflow-y-auto rounded-xl bg-muted/40 p-1.5">
                            {memberResults.map((candidate) => {
                              const alreadySelected =
                                candidate.accNo === selfAccNo ||
                                extraMembers.some((m) => m.accNo === candidate.accNo)
                              const disabled = candidate.disabled || alreadySelected || atMax
                              return (
                                <button
                                  key={candidate.accNo}
                                  type="button"
                                  disabled={disabled}
                                  onClick={() => {
                                    if (disabled) return
                                    setExtraMembers((prev) => [...prev, candidate])
                                    setMemberQuery("")
                                    setMemberResults([])
                                  }}
                                  className="flex items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-background/80 disabled:opacity-45"
                                >
                                  <div className="min-w-0">
                                    <span className="font-mono font-medium text-foreground">
                                      {candidate.logonName}
                                    </span>
                                    {candidate.trueName && (
                                      <span className="ml-2 text-muted-foreground">
                                        {candidate.trueName}
                                      </span>
                                    )}
                                  </div>
                                  {candidate.disabled ? (
                                    <span className="text-[10px] text-destructive">
                                      {t("rooms.memberDisabledTag")}
                                    </span>
                                  ) : (
                                    !alreadySelected && <Plus className="size-3.5 text-primary" />
                                  )}
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
              <DrawerFooter className="flex-row gap-2">
                <Button
                  variant="outline"
                  className="shrink-0"
                  onClick={() => {
                    setBookingTarget(null)
                    setMemberQuery("")
                    setMemberResults([])
                  }}
                >
                  {t("seats.cancel")}
                </Button>
                <Button className="flex-1" disabled={!canSubmit} onClick={() => void handleSubmit()}>
                  {submitting && <Spinner data-icon="inline-start" />}
                  {submitting
                    ? t("seats.submitting")
                    : missingCount > 0
                      ? t("rooms.needMoreMembers", { count: missingCount })
                      : t("seats.submit")}
                </Button>
              </DrawerFooter>
            </DrawerContent>
          )
        })()}
      </Drawer>
    </div>
  )
}
