"use client";

import { ChevronDown, ListChecks } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import {
  dailyDigestAnchorId,
  dailyDigestToggleId,
} from "../../lib/workspace-links";
import { DigestLoading, DigestProblem } from "./daily-digest-feedback";
import styles from "./daily-digest.module.css";

type DigestContent = typeof import("./daily-digest-content").DigestContent;

function toggleDigest(open: boolean) {
  const url = new URL(window.location.href);
  if (open) {
    url.searchParams.set("digest", "open");
  } else {
    url.searchParams.delete("digest");
    if (url.hash === `#${dailyDigestAnchorId}`) url.hash = "";
  }
  window.history.replaceState(null, "", url);
}

export function DailyDigest({
  actorId,
  online,
}: {
  actorId: string;
  online: boolean;
}) {
  const t = useTranslations("DailyDigest");
  const search = useSearchParams();
  const open = search.get("digest") === "open";
  const toggle = useRef<HTMLButtonElement>(null);
  const [Content, setContent] = useState<DigestContent | "failed" | null>(null);
  useEffect(() => {
    if (!open || !online || Content) return;
    let active = true;
    void import("./daily-digest-content").then(
      ({ DigestContent }) => {
        if (active) setContent(() => DigestContent);
      },
      () => {
        if (active) setContent("failed");
      },
    );
    return () => {
      active = false;
    };
  }, [open, online, Content]);

  useEffect(() => {
    if (!open || window.location.hash !== `#${dailyDigestAnchorId}`) return;
    const frame = requestAnimationFrame(() => toggle.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, search]);

  const body =
    Content === "failed" ? (
      <DigestProblem
        retry={() => {
          toggle.current?.focus();
          setContent(null);
        }}
      />
    ) : Content ? (
      <Content actorId={actorId} />
    ) : (
      <DigestLoading />
    );

  return (
    <section
      id={dailyDigestAnchorId}
      className={styles.digest}
      aria-labelledby={dailyDigestToggleId}
    >
      <h2>
        <button
          type="button"
          id={dailyDigestToggleId}
          ref={toggle}
          className={styles.toggle}
          aria-expanded={open}
          aria-controls="daily-digest-content"
          onClick={() => toggleDigest(!open)}
        >
          <ListChecks size={18} aria-hidden="true" />
          <span>{t("title")}</span>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      </h2>
      <div id="daily-digest-content" hidden={!open} className={styles.content}>
        {open && (online ? body : <p role="status">{t("offline")}</p>)}
      </div>
    </section>
  );
}
