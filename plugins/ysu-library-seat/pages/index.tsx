import {
  Armchair,
  CalendarClock,
  ChevronDown,
  LayoutGrid,
  Map as MapIcon,
  PlugZap,
  Search,
  SlidersHorizontal,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import { toast } from "sonner"
import type { DerivedComponentProps, SlotComponent } from "@orahako/sdk"
import {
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
  Input,
  Skeleton,
  Spinner,
  Switch,
  useIsMobile,
} from "@orahako/ui-primitives"
import { SeatMapCanvas } from "../components/seat-map"
import type { LibrarySeatController } from "../controller"
import type { LibrarySeatDictionary } from "../i18n"
import type { LibrarySeatPreferencesStoreInstance } from "../store"
import {
  addMinutesToHHmm,
  evaluateSeatState,
  formatCompactYmd,
  formatYmd,
  parseCoordinate,
  roundUpToInterval,
  seatHasPowerOutlet,
  shortSeatLabel,
  type SeatDevice,
  type SeatMenuFloor,
} from "../types"

export interface LibrarySeatsPageInject {
  readonly controller: LibrarySeatController
  readonly registerRefresh: (handler: () => Promise<void>) => () => void
}

export type LibrarySeatsPageProps = DerivedComponentProps<
  Record<string, never>,
  LibrarySeatDictionary,
  undefined,
  LibrarySeatPreferencesStoreInstance,
  LibrarySeatsPageInject
>

function generateTimeOptions(startHHmm = "08:00", endHHmm = "22:30", step = 10): string[] {
  const [sh, sm] = startHHmm.split(":").map(Number)
  const [eh, em] = endHHmm.split(":").map(Number)
  const start = (sh ?? 8) * 60 + (sm ?? 0)
  const end = (eh ?? 22) * 60 + (em ?? 30)
  const options: string[] = []
  for (let m = start; m <= end; m += step) {
    const h = String(Math.floor(m / 60)).padStart(2, "0")
    const min = String(m % 60).padStart(2, "0")
    options.push(`${h}:${min}`)
  }
  return options
}

function dateWithOffset(days: number): Date {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return d
}

export const LibrarySeatsPage: SlotComponent<LibrarySeatsPageProps> = (props) => {
  const { t, controller, registerRefresh, useStore, actions } = props
  const isMobile = useIsMobile()

  const preferredFloorId = useStore((s) => s.preferredFloorId)
  const preferredRoomId = useStore((s) => s.preferredRoomId)
  const seatViewMode = useStore((s) => s.seatViewMode)
  const onlyFree = useStore((s) => s.onlyFree)
  const onlyPower = useStore((s) => s.onlyPower)

  const [publicConfig, setPublicConfig] = useState<Record<string, string>>({})
  const [authError, setAuthError] = useState<string | null>(null)
  const [initializing, setInitializing] = useState(true)

  const [floors, setFloors] = useState<SeatMenuFloor[]>([])
  const [selectedFloorId, setSelectedFloorId] = useState<number | null>(preferredFloorId)
  const [selectedRoomId, setSelectedRoomId] = useState<number | null>(preferredRoomId)
  const [dayOffset, setDayOffset] = useState<0 | 1>(0)
  const [startTime, setStartTime] = useState<string>(() => {
    const now = roundUpToInterval(new Date(), 10)
    return now < "08:00" ? "08:00" : now > "21:30" ? "21:30" : now
  })
  const [endTime, setEndTime] = useState<string>(() => addMinutesToHHmm(startTime, 120, "22:30"))
  const [areaDrawerOpen, setAreaDrawerOpen] = useState(false)
  const [expandedTimeField, setExpandedTimeField] = useState<"start" | "end" | null>(null)
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false)
  const [seatQuery, setSeatQuery] = useState("")
  const [seats, setSeats] = useState<SeatDevice[]>([])
  const [roomMapUrl, setRoomMapUrl] = useState<string | null>(null)
  const [loadingSeats, setLoadingSeats] = useState(false)
  const [bookingSeat, setBookingSeat] = useState<SeatDevice | null>(null)
  const [bookingMemo, setBookingMemo] = useState("")
  const [submitting, setSubmitting] = useState(false)

  const timeOptions = useMemo(() => generateTimeOptions("08:00", "22:30", 10), [])
  const seatDate = useMemo(() => dateWithOffset(dayOffset), [dayOffset])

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
      const [menu, cfg] = await Promise.all([
        controller.client.getSeatMenu(),
        controller.client.getPublicConfig().catch(() => ({}) as Record<string, string>),
      ])
      setFloors(menu)
      setPublicConfig(cfg)

      const matchedFloor =
        menu.find((f) => f.id === (selectedFloorId ?? preferredFloorId)) ?? menu[0] ?? null
      const matchedRoom =
        matchedFloor?.children.find((r) => r.id === (selectedRoomId ?? preferredRoomId)) ??
        matchedFloor?.children[0] ??
        null
      if (matchedFloor) setSelectedFloorId(matchedFloor.id)
      if (matchedRoom) setSelectedRoomId(matchedRoom.id)
      void controller.refreshOverview(false)
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : String(e))
    } finally {
      setInitializing(false)
    }
  }, [controller, preferredFloorId, preferredRoomId, selectedFloorId, selectedRoomId, t])

  useEffect(() => {
    void bootstrap()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const loadSeatsForRoom = useCallback(
    async (roomId: number, date: Date) => {
      setLoadingSeats(true)
      try {
        const [list, mapDataUrl] = await Promise.all([
          controller.client.getSeats(roomId, formatCompactYmd(date)),
          controller.client.getRoomMapDataUrl(roomId),
        ])
        setSeats(list)
        setRoomMapUrl(mapDataUrl)
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e))
      } finally {
        setLoadingSeats(false)
      }
    },
    [controller]
  )

  useEffect(() => {
    if (selectedRoomId !== null && !initializing && !authError) {
      void loadSeatsForRoom(selectedRoomId, seatDate)
    }
  }, [authError, initializing, loadSeatsForRoom, seatDate, selectedRoomId])

  useEffect(() => {
    return registerRefresh(async () => {
      if (authError) {
        await bootstrap()
        return
      }
      const tasks: Promise<unknown>[] = [controller.refreshOverview(true)]
      if (selectedRoomId !== null) {
        tasks.push(loadSeatsForRoom(selectedRoomId, seatDate))
      }
      await Promise.allSettled(tasks)
    })
  }, [authError, bootstrap, controller, loadSeatsForRoom, registerRefresh, seatDate, selectedRoomId])

  const activeFloor = floors.find((f) => f.id === selectedFloorId) ?? null
  const activeRoom = activeFloor?.children.find((r) => r.id === selectedRoomId) ?? null

  const startOptions = useMemo(() => timeOptions.slice(0, -6), [timeOptions])
  const endOptions = useMemo(
    () => timeOptions.filter((opt) => opt > startTime),
    [startTime, timeOptions]
  )

  const seatWithStates = useMemo(
    () =>
      seats.map((seat) => ({
        seat,
        visual: evaluateSeatState(seat, startTime, endTime),
        coord: parseCoordinate(seat.coordinate),
        hasPower: seatHasPowerOutlet(seat.devProp),
      })),
    [seats, startTime, endTime]
  )

  const filteredSeats = useMemo(() => {
    const q = seatQuery.trim().toLowerCase()
    return seatWithStates.filter((item) => {
      if (onlyFree && item.visual !== "free") return false
      if (onlyPower && !item.hasPower) return false
      if (q && !item.seat.devName.toLowerCase().includes(q)) return false
      return true
    })
  }, [onlyFree, onlyPower, seatQuery, seatWithStates])

  async function handleSubmitSeat(): Promise<void> {
    if (!bookingSeat) return
    if (publicConfig.resvCode && publicConfig.resvCode !== "0") {
      toast.error(t("seats.captchaUnsupported"))
      return
    }
    setSubmitting(true)
    try {
      const ymd = formatYmd(seatDate)
      const beginTime = `${ymd} ${startTime}:00`
      const endTimeFull = `${ymd} ${endTime}:00`
      await controller.client
        .getDeviceTips({
          devId: bookingSeat.devId,
          classKind: 8,
          resvRuleId: bookingSeat.resvRule?.ruleId,
          chooseBeginTime: beginTime,
        })
        .catch(() => null)
      await controller.client.reserveSeat({
        devId: bookingSeat.devId,
        beginTime,
        endTime: endTimeFull,
        memo: bookingMemo.trim(),
      })
      toast.success(t("seats.reserveSuccess", { seat: bookingSeat.devName }))
      setBookingSeat(null)
      setBookingMemo("")
      if (selectedRoomId !== null) {
        void loadSeatsForRoom(selectedRoomId, seatDate)
      }
      void controller.refreshOverview(true)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setSubmitting(false)
    }
  }

  if (initializing) {
    return (
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner />
          <span>{t("auth.connecting")}</span>
        </div>
        <Skeleton className="h-[68dvh] w-full rounded-2xl" />
      </div>
    )
  }

  if (authError) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Armchair />
          </EmptyMedia>
          <EmptyTitle>{t("title")}</EmptyTitle>
          <EmptyDescription>{authError}</EmptyDescription>
        </EmptyHeader>
        <Button variant="outline" onClick={() => void bootstrap()}>
          {t("auth.retry")}
        </Button>
      </Empty>
    )
  }

  const dayLabel = dayOffset === 0 ? t("seats.today") : t("seats.tomorrow")
  const timeSummary = `${dayLabel} ${startTime}–${endTime}`
  const hasActiveFilter = onlyFree || onlyPower

  // Single ultra-clean floating bar using soft frosted surface (no harsh wireframe border)
  const floatingBar = (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => setAreaDrawerOpen(true)}
        className="flex h-10 min-w-0 flex-1 items-center justify-between gap-2 rounded-full bg-secondary/80 px-4 text-left shadow-sm backdrop-blur-xl transition-opacity active:opacity-80"
      >
        <div className="flex min-w-0 items-center gap-1.5 truncate text-xs">
          <span className="truncate font-medium text-foreground">
            {activeRoom?.name ?? t("seats.selectAreaHint")}
          </span>
          <span className="shrink-0 text-muted-foreground">·</span>
          <span className="shrink-0 font-mono text-muted-foreground">{timeSummary}</span>
        </div>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </button>

      <button
        type="button"
        aria-label={t("seats.filterTitle")}
        onClick={() => setFilterDrawerOpen(true)}
        className="relative flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary/80 text-foreground shadow-sm backdrop-blur-xl transition-opacity active:opacity-80"
      >
        <SlidersHorizontal className="size-4" />
        {hasActiveFilter && (
          <span className="absolute top-2 right-2 size-2 rounded-full bg-primary" />
        )}
      </button>

      <button
        type="button"
        aria-label={seatViewMode === "map" ? t("seats.viewList") : t("seats.viewMap")}
        onClick={() => actions.setSeatViewMode(seatViewMode === "map" ? "list" : "map")}
        className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary/80 text-foreground shadow-sm backdrop-blur-xl transition-opacity active:opacity-80"
      >
        {seatViewMode === "map" ? (
          <LayoutGrid className="size-4" />
        ) : (
          <MapIcon className="size-4" />
        )}
      </button>
    </div>
  )

  // Pinned top bar shared identically across loading, map, and grid modes (0px vertical shift)
  const pinnedMobileBar =
    isMobile && typeof document !== "undefined"
      ? createPortal(
          <div className="pointer-events-none fixed inset-x-0 top-[calc(3.5rem+var(--safe-area-inset-top,env(safe-area-inset-top,0px)))] z-30 px-4">
            <div className="pointer-events-auto">{floatingBar}</div>
          </div>,
          document.body
        )
      : null

  return (
    <div className="flex flex-col gap-3">
      {pinnedMobileBar}
      {!isMobile && floatingBar}

      {seatViewMode === "map" ? (
        <SeatMapCanvas
          roomName={activeRoom?.name ?? ""}
          timeSummary={timeSummary}
          mapImageUrl={roomMapUrl}
          items={filteredSeats}
          loading={loadingSeats}
          gesturesDisabled={areaDrawerOpen || filterDrawerOpen || bookingSeat !== null}
          emptyMessage={t("seats.noSeats")}
          onBookSeat={(seat) => setBookingSeat(seat)}
          labels={{
            powerTag: t("seats.powerTag"),
            bookNow: t("seats.bookNow"),
          }}
        />
      ) : (
        <div className="flex flex-col gap-3 pt-13 animate-in fade-in-0 duration-150 md:pt-0">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={seatQuery}
              onChange={(e) => setSeatQuery(e.target.value)}
              placeholder={t("seats.searchPlaceholder")}
              className="h-9 rounded-xl pl-8 text-xs"
            />
          </div>

          {loadingSeats ? (
            <Skeleton className="h-64 w-full rounded-2xl" />
          ) : filteredSeats.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Armchair />
                </EmptyMedia>
                <EmptyTitle>{t("seats.noSeats")}</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
              {filteredSeats.map(({ seat, visual, hasPower }) => {
                const bookable = visual === "free"
                return (
                  <button
                    key={seat.devId}
                    type="button"
                    disabled={!bookable}
                    onClick={() => setBookingSeat(seat)}
                    className={`flex flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2.5 text-center transition-colors ${
                      bookable
                        ? "cursor-pointer border-emerald-500/25 bg-emerald-500/8 text-foreground hover:bg-emerald-500/15"
                        : "cursor-default border-border/50 bg-muted/30 text-muted-foreground opacity-60"
                    }`}
                  >
                    <span className="font-mono text-xs font-semibold">
                      {shortSeatLabel(seat.devName)}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                      <span
                        className={`size-1.5 rounded-full ${
                          visual === "free"
                            ? "bg-emerald-500"
                            : visual === "partial"
                              ? "bg-amber-400"
                              : "bg-rose-400"
                        }`}
                      />
                      {hasPower && <PlugZap className="size-2.5 text-primary" />}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Unified Area + Time Drawer (single-level, no nested drawer scaling glitches) */}
      <Drawer
        open={areaDrawerOpen}
        onOpenChange={(open) => {
          setAreaDrawerOpen(open)
          if (!open) setExpandedTimeField(null)
        }}
      >
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>{t("seats.areaAndTimeTitle")}</DrawerTitle>
          </DrawerHeader>
          <div className="flex max-h-[68dvh] flex-col gap-4 overflow-y-auto px-4 pb-2">
            {/* Floor pills */}
            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-muted-foreground">{t("seats.floorLabel")}</span>
              <div className="flex flex-wrap gap-1.5">
                {floors.map((floor) => {
                  const active = floor.id === selectedFloorId
                  return (
                    <button
                      key={floor.id}
                      type="button"
                      onClick={() => {
                        setSelectedFloorId(floor.id)
                        const nextRoom = floor.children[0]?.id ?? null
                        setSelectedRoomId(nextRoom)
                        actions.setPreferredArea(floor.id, nextRoom)
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? "bg-foreground text-background"
                          : "bg-secondary/70 text-foreground hover:bg-secondary"
                      }`}
                    >
                      <span>{floor.name}</span>
                      <span className="font-mono text-[10px] opacity-75">{floor.remainCount}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Area pills */}
            {activeFloor && (
              <div className="flex flex-col gap-1.5">
                <span className="text-xs text-muted-foreground">{t("seats.roomLabel")}</span>
                <div className="flex flex-wrap gap-1.5">
                  {activeFloor.children.map((room) => {
                    const active = room.id === selectedRoomId
                    return (
                      <button
                        key={room.id}
                        type="button"
                        onClick={() => {
                          setSelectedRoomId(room.id)
                          actions.setPreferredArea(activeFloor.id, room.id)
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs transition-colors ${
                          active
                            ? "bg-primary/15 font-medium text-primary"
                            : "bg-secondary/60 text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <span>{room.name}</span>
                        <span className="font-mono text-[10px] opacity-75">
                          {room.remainCount}/{room.totalCount}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Day + quick duration presets */}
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

            <div className="grid grid-cols-3 gap-2">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setEndTime(addMinutesToHHmm(startTime, 120, "22:30"))
                  setExpandedTimeField(null)
                }}
              >
                {t("seats.preset2h")}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setEndTime(addMinutesToHHmm(startTime, 240, "22:30"))
                  setExpandedTimeField(null)
                }}
              >
                {t("seats.preset4h")}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setEndTime("22:30")
                  setExpandedTimeField(null)
                }}
              >
                {t("seats.presetClose")}
              </Button>
            </div>

            {/* Inline expandable start/end time pickers (no nested drawer) */}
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
                            setEndTime(addMinutesToHHmm(opt, 60, "22:30"))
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
            <Button onClick={() => setAreaDrawerOpen(false)}>{t("seats.confirmTimeBtn")}</Button>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>

      {/* Filter Drawer */}
      <Drawer open={filterDrawerOpen} onOpenChange={setFilterDrawerOpen}>
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>{t("seats.filterTitle")}</DrawerTitle>
          </DrawerHeader>
          <div className="flex flex-col gap-3 px-4 pb-6">
            <div className="flex items-center justify-between rounded-xl bg-muted/40 px-4 py-3">
              <span className="text-sm text-foreground">{t("seats.onlyFree")}</span>
              <Switch checked={onlyFree} onCheckedChange={(v) => actions.setOnlyFree(v)} />
            </div>
            <div className="flex items-center justify-between rounded-xl bg-muted/40 px-4 py-3">
              <span className="inline-flex items-center gap-1.5 text-sm text-foreground">
                <PlugZap className="size-4 text-primary" />
                {t("seats.onlyPower")}
              </span>
              <Switch checked={onlyPower} onCheckedChange={(v) => actions.setOnlyPower(v)} />
            </div>
          </div>
        </DrawerContent>
      </Drawer>

      {/* Seat booking confirmation Drawer */}
      <Drawer
        open={bookingSeat !== null}
        onOpenChange={(open) => {
          if (!open) setBookingSeat(null)
        }}
      >
        {bookingSeat && (
          <DrawerContent>
            <DrawerHeader>
              <DrawerTitle>{t("seats.confirmTitle")}</DrawerTitle>
              <DrawerDescription>
                {t("seats.confirmDesc", {
                  room: bookingSeat.roomName,
                  seat: bookingSeat.devName,
                })}
              </DrawerDescription>
            </DrawerHeader>
            <div className="flex flex-col gap-3 px-4 pb-2 text-sm">
              <div className="flex items-center justify-between rounded-xl bg-muted/50 px-3 py-2.5">
                <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <CalendarClock className="size-3.5" />
                  {t("seats.confirmTime")}
                </span>
                <span className="font-mono text-xs font-medium text-foreground">
                  {formatYmd(seatDate)} {startTime}–{endTime}
                </span>
              </div>
              {bookingSeat.resvRule && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t("seats.confirmRule", {
                    cancel: bookingSeat.resvRule.cancelTime,
                    early: bookingSeat.resvRule.earlyInTime,
                  })}
                </p>
              )}
              <div className="flex flex-col gap-1.5">
                <label className="text-xs text-muted-foreground">{t("seats.confirmNote")}</label>
                <Input
                  value={bookingMemo}
                  onChange={(e) => setBookingMemo(e.target.value)}
                  placeholder={t("seats.confirmNotePlaceholder")}
                />
              </div>
            </div>
            <DrawerFooter>
              <Button disabled={submitting} onClick={() => void handleSubmitSeat()}>
                {submitting && <Spinner data-icon="inline-start" />}
                {submitting ? t("seats.submitting") : t("seats.submit")}
              </Button>
              <Button variant="outline" onClick={() => setBookingSeat(null)}>
                {t("seats.cancel")}
              </Button>
            </DrawerFooter>
          </DrawerContent>
        )}
      </Drawer>
    </div>
  )
}
