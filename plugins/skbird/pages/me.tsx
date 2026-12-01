import { useCallback, useEffect, useState } from "react"
import { Settings } from "lucide-react"
import type {
  DerivedComponentProps,
  ObservableSource,
  SlotComponent,
} from "@orahako/sdk"
import {
  Badge,
  Button,
  Card,
  CardContent,
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyTitle,
  SettingsSection,
  Skeleton,
} from "@orahako/ui-primitives"
import {
  SkbirdError,
  SKBIRD_ERRNO_TOKEN_INVALID,
  skbirdImageUrl,
  type SkbirdClient,
} from "../client"
import type { SkbirdDictionary } from "../i18n"
import type { SkbirdConfigStoreInstance } from "../store"
import type { SkbirdLikeStat, SkbirdUser, SkbirdUserStats } from "../types"
import { SkbirdImage, type SkbirdMediaAccess } from "../components/skbird-image"

export interface SkbirdMeInject {
  readonly hooks: {
    readonly hydrated: ObservableSource<boolean>
  }
  readonly getClient: () => SkbirdClient | null
  readonly media: SkbirdMediaAccess
  readonly openSettings: () => void
  readonly registerRefresh: (handler: () => Promise<void>) => () => void
}

export type SkbirdMePageProps = DerivedComponentProps<
  Record<string, never>,
  SkbirdDictionary,
  undefined,
  SkbirdConfigStoreInstance,
  SkbirdMeInject
>

export const SkbirdMePage: SlotComponent<SkbirdMePageProps> = (props) => {
  const { t, useStore, useHydrated, getClient, media, openSettings, registerRefresh } = props
  const token = useStore((state) => state.token)
  const hasHydrated = useHydrated()

  const [user, setUser] = useState<SkbirdUser | null>(null)
  const [stats, setStats] = useState<SkbirdUserStats | null>(null)
  const [likeStat, setLikeStat] = useState<SkbirdLikeStat | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadMe = useCallback(async () => {
    const client = getClient()
    if (!hasHydrated || !client) return
    setError(null)
    await Promise.all([
      client
        .userInfo()
        .then((d) => setUser(d))
        .catch((e) => {
          setError(
            e instanceof SkbirdError && e.errno === SKBIRD_ERRNO_TOKEN_INVALID
              ? t("skbird.tokenExpired")
              : t("skbird.loadFailed", {
                  message: e instanceof Error ? e.message : String(e),
                })
          )
        }),
      client
        .userStats()
        .then((d) => setStats(d))
        .catch(() => {}),
      client
        .likeStat()
        .then((d) => setLikeStat(d))
        .catch(() => {}),
    ])
  }, [hasHydrated, t, getClient])

  useEffect(() => {
    if (!hasHydrated || !token) return
    void loadMe()
  }, [hasHydrated, token, loadMe])

  useEffect(() => registerRefresh(loadMe), [registerRefresh, loadMe])

  if (hasHydrated && !token) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{t("skbird.noToken")}</EmptyTitle>
        </EmptyHeader>
        <EmptyContent className="flex-row justify-center">
          <Button onClick={() => openSettings()}>{t("skbird.goSettings")}</Button>
        </EmptyContent>
      </Empty>
    )
  }

  if (error) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{error}</EmptyTitle>
        </EmptyHeader>
        <EmptyContent className="flex-row justify-center">
          <Button variant="outline" onClick={() => openSettings()}>
            {t("skbird.goSettings")}
          </Button>
        </EmptyContent>
      </Empty>
    )
  }

  const expPct =
    user && user.nextLevelExp > 0
      ? Math.min(100, Math.max(0, Math.round((user.exp / user.nextLevelExp) * 100)))
      : null

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <CardContent className="flex flex-col gap-3.5 p-4">
          <div className="flex items-center gap-3">
            {user === null ? (
              <>
                <Skeleton className="size-14 shrink-0 rounded-full" />
                <div className="flex flex-1 flex-col gap-2">
                  <Skeleton className="h-5 w-32" />
                  <Skeleton className="h-4 w-44" />
                </div>
              </>
            ) : (
              <>
                {user.avatarUrl ? (
                  <SkbirdImage
                    media={media}
                    t={t}
                    url={skbirdImageUrl(user.avatarUrl, { w: 100, h: 100 })}
                    alt={user.nickname}
                    className="size-14 shrink-0 rounded-full object-cover ring-1 ring-border/50"
                  />
                ) : null}
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-lg font-semibold text-foreground">
                      {user.nickname}
                    </span>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t("skbird.settingsTitle")}
                      onClick={() => openSettings()}
                    >
                      <Settings className="size-4" />
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {user.levelTitle ? (
                      <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                        Lv.{user.level} {user.levelTitle}
                      </Badge>
                    ) : null}
                    <Badge
                      variant={user.certStatus === "no" ? "secondary" : "default"}
                      className="h-5 px-1.5 text-[10px]"
                    >
                      {user.certStatus === "no" ? t("skbird.uncertified") : t("skbird.certified")}
                    </Badge>
                  </div>
                </div>
              </>
            )}
          </div>

          {user ? (
            <div className="flex flex-col gap-1.5 border-t border-border/60 pt-3">
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                <span>
                  {t("skbird.expLabel")} {user.exp}
                  {user.nextLevelExp > 0
                    ? ` / ${user.nextLevelExp}${user.nextLevelTitle ? ` (${user.nextLevelTitle})` : ""}`
                    : ""}
                </span>
                {user.regDays > 0 ? (
                  <span>
                    {t("skbird.regDaysLabel")} {user.regDays} {t("skbird.daysUnit")}
                  </span>
                ) : null}
              </div>
              {expPct !== null ? (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted/70">
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-300"
                    style={{ width: `${expPct}%` }}
                  />
                </div>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {stats || likeStat ? (
        <SettingsSection title={t("skbird.statsSection")}>
          <Card>
            <CardContent className="grid grid-cols-3 divide-x divide-border/60 py-4 text-center">
              <div className="flex flex-col gap-0.5 px-2">
                <span className="text-xl leading-tight font-semibold text-foreground tabular-nums">
                  {stats?.threadCount ?? "-"}
                </span>
                <span className="text-xs text-muted-foreground">{t("skbird.statThreads")}</span>
              </div>
              <div className="flex flex-col gap-0.5 px-2">
                <span className="text-xl leading-tight font-semibold text-foreground tabular-nums">
                  {stats?.userCoin ?? "-"}
                </span>
                <span className="text-xs text-muted-foreground">{t("skbird.statCoin")}</span>
              </div>
              <div className="flex flex-col items-center gap-0.5 px-2">
                <div className="flex items-center gap-1">
                  <span className="text-xl leading-tight font-semibold text-foreground tabular-nums">
                    {likeStat?.likeNum ?? "-"}
                  </span>
                  {likeStat && likeStat.newLikeNum > 0 ? (
                    <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">
                      +{likeStat.newLikeNum}
                    </Badge>
                  ) : null}
                </div>
                <span className="text-xs text-muted-foreground">{t("skbird.likeStatTitle")}</span>
              </div>
            </CardContent>
          </Card>
        </SettingsSection>
      ) : null}
    </div>
  )
}
