import type { MouseEvent } from "react"
import { BadgeCheck, Eye, MessageSquare, ThumbsUp } from "lucide-react"
import type { Translator } from "@orahako/sdk"
import { Badge } from "@orahako/ui-primitives"
import { skbirdImageUrl } from "../client"
import type { SkbirdDictionary } from "../i18n"
import { isCertThread, type SkbirdThread } from "../types"
import { SkbirdImage, type SkbirdMediaAccess } from "./skbird-image"

export function SkbirdThreadCard({
  media,
  t,
  thread,
  href,
  onOpen,
}: {
  media: SkbirdMediaAccess
  t: Translator<SkbirdDictionary>
  thread: SkbirdThread
  href: string
  onOpen?: () => void
}) {
  const cert = isCertThread(thread)
  const hidden = cert && !thread.title && !thread.content

  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    if (
      !onOpen ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return
    }
    event.preventDefault()
    onOpen()
  }

  return (
    <a href={href} className="block" onClick={handleClick}>
      <div className="flex flex-col gap-2.5 px-4 py-3.5 transition-colors active:bg-muted/40 sm:rounded-2xl sm:bg-card sm:p-4 sm:text-sm sm:text-card-foreground sm:ring-1 sm:ring-border/60 sm:hover:bg-muted/40">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {thread.avatarUrl ? (
            <SkbirdImage
              media={media}
              t={t}
              url={skbirdImageUrl(thread.avatarUrl, { w: 64, h: 64 })}
              alt={thread.nickname}
              className="size-5 shrink-0 rounded-full object-cover ring-1 ring-border/40"
            />
          ) : null}
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-medium text-foreground/80">{thread.nickname}</span>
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
          <div className="flex items-center gap-2 rounded-xl bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            <BadgeCheck className="size-4 shrink-0 text-primary/80" />
            <span>{t("skbird.certHidden")}</span>
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[15px] leading-snug font-semibold text-foreground">
                {thread.title}
              </span>
              {cert ? (
                <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">
                  {t("skbird.certBadge")}
                </Badge>
              ) : null}
            </div>
            {thread.content ? (
              <p className="line-clamp-2 text-sm leading-relaxed text-muted-foreground">
                {thread.content}
              </p>
            ) : null}
          </div>
        )}

        {thread.imgPaths.length > 0 ? (
          <div className="flex gap-2">
            {thread.imgPaths.slice(0, 3).map((p) => (
              <SkbirdImage
                media={media}
                t={t}
                key={p}
                url={skbirdImageUrl(p, { w: 200, h: 200 })}
                alt=""
                className="size-20 rounded-xl object-cover ring-1 ring-border/40"
              />
            ))}
            {thread.imgPaths.length > 3 ? (
              <div className="flex size-20 items-center justify-center rounded-xl bg-muted/70 text-xs font-medium text-muted-foreground tabular-nums ring-1 ring-border/40">
                +{thread.imgPaths.length - 3}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="flex items-center gap-3.5 text-xs text-muted-foreground tabular-nums">
          <span className="inline-flex items-center gap-1">
            <ThumbsUp className="size-3" />
            {thread.likeCount}
          </span>
          <span className="inline-flex items-center gap-1">
            <MessageSquare className="size-3" />
            {thread.commentCount}
          </span>
          <span className="inline-flex items-center gap-1">
            <Eye className="size-3" />
            {thread.viewCount}
          </span>
          {thread.cateName ? (
            <span className="ml-auto text-[11px] text-muted-foreground/75">#{thread.cateName}</span>
          ) : null}
        </div>
      </div>
    </a>
  )
}
