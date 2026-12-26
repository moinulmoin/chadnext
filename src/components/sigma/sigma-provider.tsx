"use client";

import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useAction, useMutation } from "convex/react";

import { api } from "../../../convex/_generated/api";
import { useViewing } from "@/components/sigma/use-viewing";
import { useMediaQuery } from "@/hooks/use-media-query";
import { errorMessage } from "@/lib/utils";

/**
 * Sigma stays next to every page, so its state lives above them. The open chat
 * is in the address as `?chat=<id>`: a reload keeps it, and on a phone, where
 * Sigma covers the page, the back button closes it.
 */

const CHAT = "chat";
const NEW_CHAT = "new";
const PANEL = "sigma-panel";

type SigmaState = {
  /** Null until the browser says how wide it is; CSS decides until then. */
  isWide: boolean | null;
  isOpen: boolean | null;
  threadId: string | null;
  /** A message on its way that the server does not show yet. */
  sending: string | null;
  error: string | null;
  draft: string;
  /** Goes up when the message field should take the focus. */
  focusRequest: number;
  /** On a phone: this page was opened from the chat. */
  cameFromChat: boolean;
  setDraft: (draft: string) => void;
  open: () => void;
  close: () => void;
  /** Null starts a new chat. */
  selectThread: (threadId: string | null) => void;
  /** A link in the chat was followed. */
  leaveFor: (pathname: string) => void;
  ask: (prompt: string) => Promise<void>;
};

const SigmaContext = createContext<SigmaState | null>(null);

export function useSigma(): SigmaState {
  const state = useContext(SigmaContext);
  if (!state) throw new Error("useSigma needs a SigmaProvider");
  return state;
}

function chatAddress(chat: string | null) {
  const url = new URL(window.location.href);
  url.searchParams.delete("q");
  if (chat) url.searchParams.set(CHAT, chat);
  else url.searchParams.delete(CHAT);
  return url;
}

function subscribeToStorage(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

export function SigmaProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const chat = searchParams.get(CHAT);

  const isWide = useMediaQuery("(min-width: 1024px)");
  const hasRoom = useMediaQuery("(min-width: 1200px)");
  const remembered = useSyncExternalStore(
    subscribeToStorage,
    () => localStorage.getItem(PANEL),
    () => null,
  );
  const [panel, setPanel] = useState<"open" | "closed" | null>(
    chat ? "open" : null,
  );
  const [threadId, setThreadId] = useState(chat === NEW_CHAT ? null : chat);
  const [draft, setDraft] = useState(searchParams.get("q") ?? "");
  const [sending, setSending] = useState<{
    prompt: string;
    threadId: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const [leftFor, setLeftFor] = useState<string | null>(null);
  // Whether going back closes the chat, because opening it added an entry.
  const addedEntry = useRef(false);

  const { viewing } = useViewing();
  const createThread = useMutation(api.sigma.createThread);
  const sendMessage = useAction(api.sigma.sendMessage);

  const choice = panel ?? remembered;
  const isOpen =
    isWide === null
      ? null
      : isWide
        ? choice
          ? choice === "open"
          : hasRoom === true
        : chat !== null;

  // On a wide screen the address follows the panel from page to page.
  const wanted = isWide && isOpen ? threadId : null;
  useEffect(() => {
    if (!isWide || (chat === wanted && !searchParams.has("q"))) return;
    window.history.replaceState(null, "", chatAddress(wanted));
  }, [isWide, chat, wanted, pathname, searchParams]);

  useEffect(() => {
    addedEntry.current = false;
  }, [pathname]);

  // On a phone the panel follows the address.
  const followAddress = useEffectEvent(() => {
    const shown = new URL(window.location.href).searchParams.get(CHAT);
    if (isWide === false && shown && shown !== NEW_CHAT) setThreadId(shown);
  });
  useEffect(() => {
    const onBack = () => followAddress();
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, []);

  const rememberPanel = (value: "open" | "closed") => {
    setPanel(value);
    localStorage.setItem(PANEL, value);
  };

  const open = () => {
    if (isWide) return rememberPanel("open");
    if (chat !== null) return;
    window.history.pushState(null, "", chatAddress(threadId ?? NEW_CHAT));
    addedEntry.current = true;
  };

  const close = () => {
    if (isWide) return rememberPanel("closed");
    if (addedEntry.current) {
      addedEntry.current = false;
      window.history.back();
    } else {
      window.history.replaceState(null, "", chatAddress(null));
    }
  };

  const selectThread = (id: string | null) => {
    setThreadId(id);
    setError(null);
    if (!isWide) {
      window.history.replaceState(null, "", chatAddress(id ?? NEW_CHAT));
    }
  };

  const ask = async (text: string) => {
    const prompt = text.trim();
    if (!prompt || sending) return;
    open();
    setError(null);
    if (draft.trim() === prompt) setDraft("");
    setSending({ prompt, threadId });
    try {
      let id = threadId;
      if (!id) {
        id = await createThread({ title: prompt.slice(0, 60) });
        selectThread(id);
        setSending({ prompt, threadId: id });
      }
      await sendMessage({ threadId: id, prompt, viewing });
    } catch (failure) {
      setDraft((current) => current || prompt);
      setError(errorMessage(failure, "Your message could not be sent."));
    } finally {
      setSending(null);
    }
  };

  const openWithKeyboard = useEffectEvent(() => {
    open();
    setFocusRequest((count) => count + 1);
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "k" || !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      openWithKeyboard();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <SigmaContext
      value={{
        isWide,
        isOpen,
        threadId,
        sending: sending?.threadId === threadId ? sending.prompt : null,
        error,
        draft,
        focusRequest,
        cameFromChat: leftFor === pathname,
        setDraft,
        open,
        close,
        selectThread,
        leaveFor: setLeftFor,
        ask,
      }}
    >
      {children}
    </SigmaContext>
  );
}
