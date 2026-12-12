import { useEffect, useState } from "react";
import { AppState } from "react-native";

import { api } from "@/api";
import type { LinkLine, LinksOut } from "@/types";

const WAIT = 5000;
const PHONE = "This phone can't reach Quantivo. Prices on screen may be old.";

export type LiveLinks = {
  shown: boolean;
  light: "green" | "amber" | "red";
  word: string;
  detail: string;
  banners: string[];
  links: LinkLine[];
  /** True when this phone could not reach the Quantivo API. */
  phoneUnreachable: boolean;
  open: boolean;
  toggle: () => void;
  close: () => void;
};

const idle: LiveLinks = {
  shown: false,
  light: "green",
  word: "Live",
  detail: "Checking the price connection.",
  banners: [],
  links: [],
  phoneUnreachable: false,
  open: false,
  toggle: () => undefined,
  close: () => undefined,
};

export function useLinks(enabled: boolean): LiveLinks {
  const [body, setBody] = useState<LinksOut | null>(null);
  const [phone, setPhone] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setBody(null);
      setPhone(false);
      setOpen(false);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const schedule = () => {
      timer = setTimeout(run, WAIT);
    };
    const run = () => {
      if (timer) {
        clearTimeout(timer);
      }
      if (cancelled || AppState.currentState !== "active") {
        return;
      }
      api<LinksOut>("/api/v1/links")
        .then((next) => {
          if (cancelled) {
            return;
          }
          setBody(next);
          setPhone(false);
        })
        .catch(() => {
          if (!cancelled) {
            setPhone(true);
          }
        })
        .finally(() => {
          if (!cancelled) {
            schedule();
          }
        });
    };
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        run();
      }
    });
    run();
    return () => {
      cancelled = true;
      if (timer) {
        clearTimeout(timer);
      }
      sub.remove();
    };
  }, [enabled]);

  if (!enabled || (body == null && !phone)) {
    return { ...idle, toggle: () => setOpen((current) => !current), close: () => setOpen(false) };
  }
  const banners = phone ? [PHONE] : (body?.links ?? []).map((line) => line.banner).filter((line): line is string => !!line);
  const price = body?.links.find((line) => line.code === "fyers");
  return {
    shown: true,
    light: phone ? "red" : (body?.light ?? "red"),
    word: phone ? "Off" : (body?.word ?? "Off"),
    detail: phone ? PHONE : (price?.detail ?? "Checking the price connection."),
    banners,
    links: body?.links ?? [],
    phoneUnreachable: phone,
    open,
    toggle: () => setOpen((current) => !current),
    close: () => setOpen(false),
  };
}
