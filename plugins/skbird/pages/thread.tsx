import { useCallback, useEffect, useState } from "react"
import { BadgeCheck, Bookmark, MessageSquare, ThumbsUp } from "lucide-react"
import type {
  DerivedComponentProps,
  ObservableSource,
  RouteLocation,
  SlotComponent,
} from "@orahako/sdk"
import {
  Badge,
  Button,
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyTitle,
  LoadingCards,
  SettingsSection,
  cn,
} from "@orahako/ui-primitives"
import {
  SKBIRD_ERRNO_TOKEN_INVALID,
  SkbirdError,
  skbirdImageUrl,
  type SkbirdClient,
} from "../client"
import type { SkbirdDictionary } from "../i18n"
import type { SkbirdConfigStoreInstance } from "../store"
import { isCertThread, mergeSkbirdThread, type SkbirdComment, type SkbirdThread } from "../types"
import { SkbirdImage, type SkbirdMediaAccess } from "../components/skbird-image"
import { SkbirdCommentItem } from "../components/comment-item"

export interface SkbirdThreadInject {
  readonly hooks: {
    readonly hydrated: ObservableSource<boolean>
    readonly location: ObservableSource<RouteLocation>
  }
  readonly getClient: () => SkbirdClient | null
  readonly media: SkbirdMediaAccess
  readonly openSettings: () => void
  readonly readThreadSnapshot: (id: string) => SkbirdThread | undefined
  readonly registerRefresh: (handler: () => Promise<void>) => () => void
}

export type SkbirdThreadPageProps = DerivedComponentProps<
  Record<string, never>,
  SkbirdDictionary,
  undefined,
  SkbirdConfigStoreInstance,
  SkbirdThreadInject
>

export const SkbirdThreadPage: SlotComponent<SkbirdThreadPageProps> = (props) => {
  const {
    t,
    useStore,
    useHydrated,
    useLocation,
    getClient,
    media,
    openSettings,
    readThreadSnapshot,
    registerRefresh,
  } = props
  const token = useStore((state) => state.token)
  const hasHydrated = useHydrated()
  const id = useLocation().params.id

  const [thread, setThread] = useState<SkbirdThread | null>(null)
  /** 解锁后从马住列表读出的全文（仅认证帖） */
  const [unlocked, setUnlocked] = useState<SkbirdThread | null>(null)
  const [comments, setComments] = useState<SkbirdComment[] | null>(null)
  const [unlocking, setUnlocking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [likePending, setLikePending] = useState(false)
  const [markPending, setMarkPending] = useState(false)

  const loadThread = useCallback(async () => {
    const client = getClient()
    if (!id || !hasHydrated) return
    if (!client) {
      setError(t("skbird.noToken"))
      return
    }
    const cachedThread = readThreadSnapshot(id)
    setError(null)
    try {
      const d = await client.thread(id)
      const detailThread = cachedThread ? mergeSkbirdThread(d.thread, cachedThread) : d.thread
      setThread(detailThread)
      try {
        const list = await client.comments(id, d.commentSign)
        setComments(list)
      } catch {
        setComments([])
      }
    } catch (e) {
      setError(
        e instanceof SkbirdError && e.errno === SKBIRD_ERRNO_TOKEN_INVALID
          ? t("skbird.tokenExpired")
          : t("skbird.loadFailed", {
              message: e instanceof Error ? e.message : String(e),
            })
      )
    }
  }, [id, t, hasHydrated, getClient, readThreadSnapshot])

  useEffect(() => {
    void loadThread()
  }, [loadThread])

  useEffect(() => registerRefresh(loadThread), [registerRefresh, loadThread])

  const handleUnlock = useCallback(async () => {
    const client = getClient()
    if (!client || !id || !thread) return
    setUnlocking(true)
    try {
      const full = await client.unlockThread(id)
      if (full && (full.title || full.content)) {
        setUnlocked(mergeSkbirdThread(thread, full))
      } else {
        setError(t("skbird.unlockFailed"))
      }
    } catch {
      setError(t("skbird.unlockFailed"))
    } finally {
      setUnlocking(false)
    }
  }, [id, t, thread, getClient])

  const handleLike = useCallback(async () => {
    const client = getClient()
    if (!client || !thread || likePending) return
    setLikePending(true)
    const next = !thread.likeHas
    try {
      await client.like(thread.threadId, next ? 1 : 0)
      setThread({
        ...thread,
        likeHas: next,
        likeCount: thread.likeCount + (next ? 1 : -1),
      })
    } catch {
      // 点赞失败静默：状态不翻转
    } finally {
      setLikePending(false)
    }
  }, [thread, likePending, getClient])

  const handleMark = useCallback(async () => {
    const client = getClient()
    if (!client || !thread || markPending) return
    setMarkPending(true)
    const next = !thread.markHas
    try {
      await client.mark(thread.threadId, next ? 1 : 2)
      setThread({
        ...thread,
        markHas: next,
        markCount: thread.markCount + (next ? 1 : -1),
      })
    } catch {
      // 马住失败静默：状态不翻转
    } finally {
      setMarkPending(false)
    }
  }, [thread, markPending, getClient])

  const likeComment = useCallback(
    async (threadId: string, commentId: string, action: 0 | 1) => {
      const client = getClient()
      if (!client) throw new Error("Skbird client is unavailable")
      await client.like(threadId, action, commentId)
    },
    [getClient]
  )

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

  if (!thread) {
    return (
      <div className="flex flex-col gap-4">
        <LoadingCards count={1} className="h-44" />
        <LoadingCards count={2} className="h-20" />
      </div>
    )
  }

  const cert = isCertThread(thread)
  const display = unlocked ? mergeSkbirdThread(thread, unlocked) : thread
  const hidden = cert && !display.title && !display.content

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3.5 rounded-2xl bg-card p-4 text-card-foreground ring-1 ring-border/60">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {thread.avatarUrl ? (
            <SkbirdImage
              media={media}
              t={t}
              url={skbirdImageUrl(thread.avatarUrl, { w: 64, h: 64 })}
              alt={thread.nickname}
              className="size-7 shrink-0 rounded-full object-cover ring-1 ring-border/40"
            />
          ) : null}
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm font-medium text-foreground">{thread.nickname}</span>
            {thread.userLevelTitle ? (
              <>
                <span aria-hidden="true" className="shrink-0 text-muted-foreground/45">
                  ·
                </span>
                <span className="shrink-0 text-[11px] text-muted-foreground/65">
                  {thread.userLevelTitle}
                </span>
              </>
            ) : null}
          </div>
          <span className="ml-auto shrink-0 tabular-nums">{thread.postTimeText}</span>
        </div>

        {hidden ? (
          <div className="flex flex-col items-start gap-3 rounded-xl bg-muted/50 p-3.5">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <BadgeCheck className="size-4 shrink-0 text-primary/80" />
              <span>{t("skbird.certHidden")}</span>
            </div>
            <Button size="sm" onClick={handleUnlock} disabled={unlocking}>
              {unlocking ? t("skbird.unlocking") : t("skbird.unlock")}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg leading-snug font-semibold text-foreground">
                {display.title}
              </h1>
              {cert ? (
                <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                  {t("skbird.certBadge")}
                </Badge>
              ) : null}
            </div>
            {unlocked ? (
              <p className="text-xs text-muted-foreground">{t("skbird.unlockedFromMark")}</p>
            ) : null}
            <p className="text-sm leading-relaxed whitespace-pre-wrap text-foreground/90">
              {display.content}
            </p>
          </div>
        )}

        {display.imgPaths.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {display.imgPaths.map((p) => (
              <SkbirdImage
                media={media}
                t={t}
                key={p}
                url={skbirdImageUrl(p, { w: 200, h: 200 })}
                zoomUrl={skbirdImageUrl(p, "original")}
                alt=""
                className="size-24 rounded-xl object-cover ring-1 ring-border/40"
                zoomable
              />
            ))}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3 text-xs text-muted-foreground tabular-nums">
          <button
            type="button"
            onClick={handleLike}
            disabled={likePending}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 transition-colors",
              thread.likeHas
                ? "bg-primary/10 font-medium text-primary"
                : "bg-muted/60 text-muted-foreground hover:bg-muted"
            )}
          >
            <ThumbsUp className="size-3.5" />
            {thread.likeCount}
          </button>
          <button
            type="button"
            onClick={handleMark}
            disabled={markPending}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 transition-colors",
              thread.markHas
                ? "bg-primary/10 font-medium text-primary"
                : "bg-muted/60 text-muted-foreground hover:bg-muted"
            )}
          >
            <Bookmark className="size-3.5" />
            {thread.markHas ? t("skbird.marked") : t("skbird.mark")}
          </button>
          <div className="ml-auto flex items-center gap-3 text-xs text-muted-foreground">
            {thread.cateName ? (
              <span className="text-muted-foreground/75">#{thread.cateName}</span>
            ) : null}
            <span className="inline-flex items-center gap-1">
              <MessageSquare className="size-3.5" />
              {thread.commentCount}
            </span>
          </div>
        </div>
      </div>

      <SettingsSection
        title={
          thread.commentCount > 0
            ? `${t("skbird.commentsTitle")} (${thread.commentCount})`
            : t("skbird.commentsTitle")
        }
      >
        {comments === null ? (
          <LoadingCards count={2} className="h-20" />
        ) : comments.length === 0 ? (
          <div className="rounded-2xl bg-card py-8 text-center text-sm text-muted-foreground ring-1 ring-border/60">
            {t("skbird.noComments")}
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl bg-card ring-1 ring-border/60">
            {comments.map((c, idx) => (
              <SkbirdCommentItem
                media={media}
                t={t}
                key={c.commentId}
                comment={c}
                threadId={thread.threadId}
                likeComment={likeComment}
                showDivider={idx > 0}
              />
            ))}
          </div>
        )}
      </SettingsSection>
    </div>
  )
}
