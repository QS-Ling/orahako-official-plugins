import { useCallback, useEffect, useRef, useState } from "react"
import { RefreshCw } from "lucide-react"
import type {
  DerivedComponentProps,
  ObservableSource,
  SlotComponent,
} from "@orahako/sdk"
import {
  Button,
  Card,
  CardContent,
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyTitle,
  LoadingCards,
  SettingsSection,
} from "@orahako/ui-primitives"
import {
  SKBIRD_ERRNO_TOKEN_INVALID,
  SkbirdError,
  skbirdImageUrl,
  type SkbirdClient,
} from "../client"
import type { SkbirdDictionary } from "../i18n"
import type { SkbirdConfigStoreInstance } from "../store"
import type { SkbirdMessage, SkbirdUnread } from "../types"
import { SkbirdImage, type SkbirdMediaAccess } from "../components/skbird-image"
import { useLoadMoreSentinel } from "../components/use-load-more-sentinel"

export interface SkbirdMessagesInject {
  readonly hooks: {
    readonly hydrated: ObservableSource<boolean>
  }
  readonly getClient: () => SkbirdClient | null
  readonly media: SkbirdMediaAccess
  readonly setUnread: (count: number) => void
  readonly openSettings: () => void
  readonly registerRefresh: (handler: () => Promise<void>) => () => void
}

export type SkbirdMessagesPageProps = DerivedComponentProps<
  Record<string, never>,
  SkbirdDictionary,
  undefined,
  SkbirdConfigStoreInstance,
  SkbirdMessagesInject
>

export const SkbirdMessagesPage: SlotComponent<SkbirdMessagesPageProps> = (props) => {
  const { t, useStore, useHydrated, getClient, media, setUnread, openSettings, registerRefresh } =
    props
  const token = useStore((state) => state.token)
  const hasHydrated = useHydrated()

  const [messages, setMessages] = useState<SkbirdMessage[]>([])
  const [unread, setUnreadState] = useState<SkbirdUnread | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cursorRef = useRef("0")
  const busyRef = useRef(false)

  const load = useCallback(
    async (append: boolean) => {
      const client = getClient()
      if (!client || busyRef.current) return
      busyRef.current = true
      if (!append) setError(null)
      if (append) setLoadingMore(true)
      else setLoading(true)
      try {
        const fromTime = append ? cursorRef.current : "0"
        const list = await client.messages(fromTime)
        cursorRef.current = list.length > 0 ? String(list[list.length - 1]!.time) : "0"
        setHasMore(list.length > 0)
        setMessages((prev) => (append ? [...prev, ...list] : list))
      } catch (e) {
        setError(
          e instanceof SkbirdError && e.errno === SKBIRD_ERRNO_TOKEN_INVALID
            ? t("skbird.tokenExpired")
            : t("skbird.loadFailed", {
                message: e instanceof Error ? e.message : String(e),
              })
        )
      } finally {
        setLoading(false)
        setLoadingMore(false)
        busyRef.current = false
      }
    },
    [t, getClient]
  )

  const sentinelRef = useLoadMoreSentinel(() => void load(true), hasMore && !loading && !error)

  const refreshMessages = useCallback(async () => {
    const client = getClient()
    if (!client) return
    await Promise.all([
      load(false),
      client
        .unreadNum()
        .then((value) => {
          setUnreadState(value)
          setUnread(value.count + value.imCount)
        })
        .catch(() => {}),
    ])
  }, [getClient, load, setUnread])

  useEffect(() => {
    if (!hasHydrated || !token) return
    void refreshMessages()
  }, [hasHydrated, token, refreshMessages])

  useEffect(() => registerRefresh(refreshMessages), [registerRefresh, refreshMessages])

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

  return (
    <div className="flex flex-col gap-5">
      {unread ? (
        <Card>
          <CardContent className="grid grid-cols-3 divide-x divide-border/60 py-4 text-center">
            <div className="flex flex-col gap-0.5 px-2">
              <span className="text-xl leading-tight font-semibold text-foreground tabular-nums">
                {unread.count}
              </span>
              <span className="text-xs text-muted-foreground">{t("skbird.unreadSection")}</span>
            </div>
            <div className="flex flex-col gap-0.5 px-2">
              <span className="text-xl leading-tight font-semibold text-foreground tabular-nums">
                {unread.imCount}
              </span>
              <span className="text-xs text-muted-foreground">{t("skbird.imCountLabel")}</span>
            </div>
            <div className="flex flex-col gap-0.5 px-2">
              <span className="text-xl leading-tight font-semibold text-foreground tabular-nums">
                {unread.markCount}
              </span>
              <span className="text-xs text-muted-foreground">{t("skbird.markUpdatesLabel")}</span>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {error ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{error}</EmptyTitle>
          </EmptyHeader>
          <EmptyContent className="flex-row justify-center gap-2">
            <Button type="button" variant="outline" onClick={() => void load(false)}>
              <RefreshCw data-icon="inline-start" />
              {t("skbird.retry")}
            </Button>
            <Button type="button" variant="secondary" onClick={() => openSettings()}>
              {t("skbird.goSettings")}
            </Button>
          </EmptyContent>
        </Empty>
      ) : loading ? (
        <LoadingCards count={4} className="h-20" />
      ) : messages.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{t("skbird.messagesEmpty")}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <SettingsSection title={t("skbird.messagesListTitle")}>
            <div className="divide-y divide-border/60 overflow-hidden rounded-2xl bg-card ring-1 ring-border/60">
              {messages.map((m, i) => (
                <div key={m.id || i} className="flex gap-3 px-4 py-3.5">
                  {m.avatarUrl ? (
                    <SkbirdImage
                      media={media}
                      t={t}
                      url={skbirdImageUrl(m.avatarUrl, { w: 64, h: 64 })}
                      alt={m.nickname}
                      className="size-9 shrink-0 rounded-full object-cover ring-1 ring-border/40"
                    />
                  ) : null}
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      {m.nickname ? (
                        <span className="truncate font-medium text-foreground/85">{m.nickname}</span>
                      ) : null}
                      <span className="ml-auto shrink-0 tabular-nums">{m.timeText}</span>
                    </div>
                    {m.title ? (
                      <div className="text-sm font-medium text-foreground">{m.title}</div>
                    ) : null}
                    {m.content ? (
                      <p className="text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground">
                        {m.content}
                      </p>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </SettingsSection>
          <div ref={sentinelRef} className="h-1" />
          {loadingMore ? (
            <p className="py-2 text-center text-xs text-muted-foreground">
              {t("skbird.loadingMore")}
            </p>
          ) : !hasMore ? (
            <p className="py-2 text-center text-xs text-muted-foreground">{t("skbird.noMore")}</p>
          ) : null}
        </>
      )}
    </div>
  )
}
