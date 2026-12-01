import { useState } from "react"
import { ThumbsUp } from "lucide-react"
import type { Translator } from "@orahako/sdk"
import { Badge, cn } from "@orahako/ui-primitives"
import { skbirdImageUrl } from "../client"
import type { SkbirdDictionary } from "../i18n"
import type { SkbirdComment } from "../types"
import { SkbirdImage, type SkbirdMediaAccess } from "./skbird-image"

export function SkbirdCommentItem({
  media,
  t,
  comment,
  threadId,
  likeComment,
  depth = 0,
  showDivider = false,
}: {
  media: SkbirdMediaAccess
  t: Translator<SkbirdDictionary>
  comment: SkbirdComment
  threadId: string
  likeComment: (threadId: string, commentId: string, action: 0 | 1) => Promise<void>
  depth?: number
  showDivider?: boolean
}) {
  const [likeHas, setLikeHas] = useState(comment.likeHas)
  const [likeCount, setLikeCount] = useState(comment.likeCount)
  const [pending, setPending] = useState(false)

  async function handleLike() {
    if (pending) return
    setPending(true)
    const next = !likeHas
    try {
      await likeComment(threadId, comment.commentId, next ? 1 : 0)
      setLikeHas(next)
      setLikeCount((c) => c + (next ? 1 : -1))
    } catch {
      // 失败静默：状态不翻转
    } finally {
      setPending(false)
    }
  }

  const likeButton = (
    <button
      type="button"
      onClick={handleLike}
      disabled={pending}
      className={cn(
        "ml-auto inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] tabular-nums transition-colors",
        likeHas
          ? "font-medium text-primary"
          : "text-muted-foreground/70 hover:text-foreground"
      )}
    >
      <ThumbsUp className="size-3.5" />
      {likeCount > 0 ? likeCount : null}
    </button>
  )

  if (depth > 0) {
    return (
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2 text-xs">
          {comment.avatarUrl ? (
            <SkbirdImage
              media={media}
              t={t}
              url={skbirdImageUrl(comment.avatarUrl, { w: 48, h: 48 })}
              alt={comment.nickname}
              className="size-5 shrink-0 rounded-full object-cover ring-1 ring-border/40"
            />
          ) : null}
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-medium text-foreground/85">{comment.nickname}</span>
            {comment.isAuthor ? (
              <Badge variant="secondary" className="h-4 px-1.5 text-[9px]">
                {t("skbird.authorBadge")}
              </Badge>
            ) : null}
          </div>
          {likeButton}
        </div>
        <p className="text-[13.5px] leading-relaxed whitespace-pre-wrap text-foreground/95">
          {comment.content}
        </p>
        <div className="flex items-center gap-2 text-[11px] text-muted-foreground/60 tabular-nums">
          <span>{comment.postTimeText}</span>
          {comment.authorLiked ? (
            <Badge variant="outline" className="h-4 px-1.5 text-[9px]">
              {t("skbird.authorLiked")}
            </Badge>
          ) : null}
        </div>
        {comment.replies.length > 0 ? (
          <div className="mt-2 flex flex-col gap-2.5 pl-2.5">
            {comment.replies.map((r) => (
              <SkbirdCommentItem
                media={media}
                t={t}
                key={r.commentId}
                comment={r}
                threadId={threadId}
                likeComment={likeComment}
                depth={depth + 1}
              />
            ))}
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div>
      {showDivider ? (
        <div className="ml-14 mr-4 h-px bg-border/50" aria-hidden="true" />
      ) : null}
      <div className="px-4 py-3.5">
        <div className="flex gap-2.5">
          {comment.avatarUrl ? (
            <SkbirdImage
              media={media}
              t={t}
              url={skbirdImageUrl(comment.avatarUrl, { w: 64, h: 64 })}
              alt={comment.nickname}
              className="mt-0.5 size-8 shrink-0 rounded-full object-cover ring-1 ring-border/40"
            />
          ) : null}
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex items-center gap-1.5 text-xs">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="truncate font-medium text-foreground/85">{comment.nickname}</span>
                {comment.isAuthor ? (
                  <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">
                    {t("skbird.authorBadge")}
                  </Badge>
                ) : null}
                {comment.userLevelTitle ? (
                  <>
                    <span aria-hidden="true" className="shrink-0 text-muted-foreground/45">
                      ·
                    </span>
                    <span className="shrink-0 text-[11px] text-muted-foreground/65">
                      {comment.userLevelTitle}
                    </span>
                  </>
                ) : null}
              </div>
              {likeButton}
            </div>
            <p className="text-sm leading-relaxed whitespace-pre-wrap text-foreground">
              {comment.content}
            </p>
            <div className="flex items-center gap-2 pt-0.5 text-[11px] text-muted-foreground/60 tabular-nums">
              <span>{comment.postTimeText}</span>
              {comment.authorLiked ? (
                <Badge variant="outline" className="h-4.5 px-1.5 text-[10px]">
                  {t("skbird.authorLiked")}
                </Badge>
              ) : null}
            </div>
          </div>
        </div>
        {comment.replies.length > 0 ? (
          <div className="mt-2.5 ml-10 flex flex-col gap-3 rounded-xl bg-muted/40 px-3 py-2.5">
            {comment.replies.map((r) => (
              <SkbirdCommentItem
                media={media}
                t={t}
                key={r.commentId}
                comment={r}
                threadId={threadId}
                likeComment={likeComment}
                depth={depth + 1}
              />
            ))}
          </div>
        ) : null}
      </div>
    </div>
  )
}
