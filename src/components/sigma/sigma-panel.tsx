"use client";

import { Component, useEffect, useRef, type ReactNode } from "react";
import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";
import { useUIMessages } from "@convex-dev/agent/react";
import { useMutation } from "convex/react";
import {
  ArrowUp,
  ChevronDown,
  Eye,
  Loader2,
  PanelRightClose,
  Paperclip, // file-chat
  Square,
  SquarePen,
  X,
} from "lucide-react";

import { api } from "../../../convex/_generated/api";
import { UploadButton } from "@/components/files/upload-button"; // file-chat
import { UploadList } from "@/components/files/upload-list"; // file-chat
import { ApprovalCard } from "@/components/shared/approval-card";
import { SigmaChatMessage } from "@/components/sigma/chat-message";
import { SigmaIntro } from "@/components/sigma/sigma-intro";
import { SigmaMark } from "@/components/sigma/sigma-mark";
import { useSigma } from "@/components/sigma/sigma-provider";
import { useChats } from "@/components/sigma/use-chats";
import { useViewing } from "@/components/sigma/use-viewing";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useFileUpload } from "@/hooks/use-file-upload"; // file-chat
import { env } from "@/lib/env";
import { timeAgo } from "@/lib/utils";

const MESSAGES_PAGE_SIZE = 100;
const MAX_MESSAGE = 4000;

export function SigmaPanel() {
  const { isWide, threadId, selectThread, close, leaveFor } = useSigma();
  const chats = useChats() ?? [];
  const current = chats.find(({ _id }) => _id === threadId);

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      onClick={(event) => {
        const link = (event.target as Element).closest("a");
        if (!isWide && link?.origin === window.location.origin) {
          leaveFor(link.pathname);
        }
      }}
    >
      <header className="flex h-14 shrink-0 items-center gap-1 pr-2 pl-4">
        <DropdownMenu>
          <DropdownMenuTrigger className="-ml-2 flex h-10 min-w-0 items-center gap-2 rounded-lg px-2 text-left hover:bg-accent">
            <SigmaMark />
            <span className="truncate font-heading text-[17px] font-semibold">
              {current?.title ?? "Sigma"}
            </span>
            <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
            <span className="sr-only">Your chats</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-96 w-80">
            <DropdownMenuItem onSelect={() => selectThread(null)}>
              <SquarePen />
              New chat
            </DropdownMenuItem>
            {chats.length > 0 ? <DropdownMenuSeparator /> : null}
            {chats.map(({ _id, _creationTime, title }) => (
              <DropdownMenuItem key={_id} onSelect={() => selectThread(_id)}>
                <span className="min-w-0 flex-1 truncate">
                  {title || "New chat"}
                </span>
                <span className="text-xs text-muted-foreground">
                  {timeAgo(_creationTime)}
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <ModelBadge />
        <span className="ml-auto" />
        {threadId ? (
          <Button
            variant="ghost"
            size="icon-lg"
            aria-label="New chat"
            onClick={() => selectThread(null)}
          >
            <SquarePen />
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="icon-lg"
          aria-label="Close Sigma"
          onClick={close}
        >
          {isWide === false ? <X /> : <PanelRightClose />}
        </Button>
      </header>
      <ChatBoundary key={threadId} onReset={() => selectThread(null)}>
        <Chat />
      </ChatBoundary>
    </div>
  );
}

/** For whoever is setting the app up, not for its users. */
function ModelBadge() {
  const { data: status } = useQuery(convexQuery(api.sigma.getChatStatus, {}));
  if (env.NODE_ENV !== "development" || !status) return null;
  return (
    <span
      title={
        status.mock
          ? "Shown in development only. Without an AI key, Sigma gives fixed answers."
          : "Shown in development only."
      }
      className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground"
    >
      {status.mock ? "no AI key" : status.model}
    </span>
  );
}

/** A chat that is gone, or someone else's, makes the message query throw. */
class ChatBoundary extends Component<
  { children: ReactNode; onReset: () => void },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="space-y-4 p-4">
        <p>This chat could not be opened. It may be gone, or not yours.</p>
        <Button onClick={this.props.onReset}>Start a new chat</Button>
      </div>
    );
  }
}

function Chat() {
  const { threadId, sending, error } = useSigma();
  const { canUpload, uploads, upload, dismiss } = useFileUpload(); // file-chat
  const { data: approvals } = useQuery(
    convexQuery(api.sigma.listPendingApprovals, threadId ? { threadId } : "skip"),
  );
  const { results: messages, status } = useUIMessages(
    api.sigma.listThreadMessages,
    threadId ? { threadId } : "skip",
    { initialNumItems: MESSAGES_PAGE_SIZE, stream: true },
  );
  const stopStream = useMutation(api.sigma.stopStream);

  const streaming = messages.findLast(
    (message) => message.role === "assistant" && message.status === "streaming",
  );
  const lastQuestion = messages.findLast(({ role }) => role === "user");
  const isUnseen = sending !== null && lastQuestion?.text !== sending;
  const isAnswering = sending !== null || streaming !== undefined;
  const lastMessage = messages.at(-1);

  const box = useStickToEnd(
    `${messages.length}:${isUnseen}:${approvals?.length ?? 0}`,
  );

  const stop = async () => {
    if (!threadId || !streaming) return;
    // It may have finished between showing the button and pressing it.
    await stopStream({ threadId, order: streaming.order }).catch(() => {});
  };

  return (
    <>
      <div
        ref={box}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 [scrollbar-width:thin]"
      >
        {!threadId && !sending ? (
          <SigmaIntro />
        ) : (
          <div className="space-y-5 py-3 text-base lg:text-[15px]">
            {threadId && status === "LoadingFirstPage" && !sending ? (
              <p role="status" className="text-muted-foreground">
                Opening the chat
              </p>
            ) : null}
            {messages.map((message) => (
              <SigmaChatMessage
                key={message.key}
                role={message.role}
                parts={message.parts}
                streaming={message.status === "streaming"}
              />
            ))}
            {isUnseen ? (
              <SigmaChatMessage
                role="user"
                parts={[{ type: "text", text: sending }]}
              />
            ) : null}
            {sending !== null && (isUnseen || lastMessage?.role === "user") ? (
              <p
                role="status"
                className="flex items-center gap-2 text-muted-foreground"
              >
                <Loader2 className="size-4 animate-spin" />
                Working on it
              </p>
            ) : null}
            {approvals?.map((approval) => (
              <ApprovalCard key={approval._id} approval={approval} compact />
            ))}
          </div>
        )}
      </div>
      <div className="shrink-0 space-y-2 p-3 pt-2 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        {error ? (
          <p role="alert" className="px-1 text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <UploadList uploads={uploads} onDismiss={dismiss} /> {/* file-chat */}
        <Composer
          isAnswering={isAnswering}
          onStop={streaming ? stop : undefined}
          // file-chat: start
          attach={
            <UploadButton
              variant="ghost"
              size="icon"
              className="text-muted-foreground"
              aria-label="Upload a file to ask about"
              onFiles={upload}
              disabled={!canUpload}
            >
              <Paperclip />
            </UploadButton>
          }
          // file-chat: end
        />
      </div>
    </>
  );
}

function Composer({
  isAnswering,
  onStop,
  attach,
}: {
  isAnswering: boolean;
  onStop?: () => void;
  /** A button before the message field's Send button. */
  attach?: ReactNode;
}) {
  const { draft, setDraft, ask, focusRequest, sending } = useSigma();
  const { label } = useViewing();
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (focusRequest > 0) field.current?.focus();
  }, [focusRequest]);

  const send = () => {
    if (draft.trim() && !sending) void ask(draft);
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      {label ? (
        <p className="mb-1.5 flex items-center gap-1.5 px-1 text-[13px] text-muted-foreground">
          <Eye className="size-3.5 shrink-0" />
          <span className="truncate">Sigma sees {label}</span>
        </p>
      ) : null}
      <div className="rounded-xl border border-input bg-card p-2 focus-within:border-brand-text focus-within:ring-3 focus-within:ring-primary/25">
        <textarea
          ref={field}
          rows={1}
          value={draft}
          maxLength={MAX_MESSAGE}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              send();
            }
          }}
          aria-label="Message to Sigma"
          placeholder="Ask Sigma"
          className="field-sizing-content block max-h-48 w-full resize-none bg-transparent px-2 py-1.5 text-base outline-none placeholder:text-muted-foreground"
        />
        <div className="flex items-center gap-1.5">
          {attach}
          <span className="ml-auto" />
          {isAnswering && onStop ? (
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Stop the answer"
              onClick={onStop}
            >
              <Square />
            </Button>
          ) : (
            <Button
              type="submit"
              size="icon"
              aria-label="Send"
              disabled={!draft.trim() || sending !== null}
            >
              <ArrowUp />
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}

/**
 * Keeps the newest message, and a request with its buttons, in view. Reading
 * further up is left alone until something new arrives.
 */
function useStickToEnd(newest: string) {
  const box = useRef<HTMLDivElement>(null);
  const follows = useRef(true);

  useEffect(() => {
    follows.current = true;
    const element = box.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [newest]);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const onScroll = () => {
      follows.current =
        element.scrollHeight - element.scrollTop - element.clientHeight < 40;
    };
    const watcher = new ResizeObserver(() => {
      if (follows.current) element.scrollTop = element.scrollHeight;
    });
    element.addEventListener("scroll", onScroll, { passive: true });
    watcher.observe(element);
    // Text that streams in makes the content taller, not the box.
    const content = new MutationObserver(() => {
      if (follows.current) element.scrollTop = element.scrollHeight;
    });
    content.observe(element, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => {
      element.removeEventListener("scroll", onScroll);
      watcher.disconnect();
      content.disconnect();
    };
  }, []);

  return box;
}
