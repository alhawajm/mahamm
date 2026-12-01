"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { DirectionalIcon } from "../../components/directional-icon";
import { Skeleton } from "../../components/ui/content";
import { Button } from "../../components/ui/controls";
import { ignoreShortcut } from "../../lib/keyboard-shortcuts";
import styles from "./review-presentation.module.css";

export const weeklyReviewSteps = [
  "done",
  "decisions",
  "blocked",
  "comingUp",
  "loadCheck",
] as const;

export type WeeklyReviewStep = (typeof weeklyReviewSteps)[number];

const widget =
  'form, [role="dialog"], [role="alertdialog"], [role="grid"], [role="tablist"], [role="slider"], [data-radix-popper-content-wrapper]';
const interactive = `${widget}, a, button, input, select, textarea, summary, [contenteditable], [tabindex]:not([tabindex="-1"]), [role="button"], [role="combobox"], [role="menu"], [role="listbox"]`;
const openOverlay =
  'dialog[open], [role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [aria-modal="true"]:not([data-state="closed"])';

interface ReviewPresentationProps {
  renderStep(step: WeeklyReviewStep): ReactNode;
  finalAction?: ReactNode;
  period?: ReactNode;
  isLoading?: boolean;
  stageHeadingRef?: RefObject<HTMLHeadingElement | null>;
}

export function ReviewPresentation({
  renderStep,
  finalAction,
  period,
  isLoading = false,
  stageHeadingRef,
}: ReviewPresentationProps) {
  const t = useTranslations("WeeklyReview");
  const rtl = useLocale() === "ar";
  const [index, setIndex] = useState(0);
  const root = useRef<HTMLElement>(null);
  const localHeading = useRef<HTMLHeadingElement>(null);
  const heading = stageHeadingRef ?? localHeading;
  const focusHeading = useRef(false);
  const touchStart = useRef<{ id: number; x: number; y: number } | null>(null);
  const titleId = useId();
  const stepId = useId();
  const last = weeklyReviewSteps.length - 1;
  const step = weeklyReviewSteps[index];
  const section = t(`sections.${step}`);
  const position = {
    current: String(index + 1),
    total: String(weeklyReviewSteps.length),
  };

  const navigate = useCallback(
    (delta: number, moveFocus = false) => {
      const next = index + delta;
      if (next < 0 || next > last) return;
      focusHeading.current = moveFocus;
      setIndex(next);
    },
    [index, last],
  );

  useEffect(() => {
    if (!focusHeading.current) return;
    focusHeading.current = false;
    heading.current?.focus();
  }, [heading, index]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (
        (event.key !== "ArrowLeft" && event.key !== "ArrowRight") ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        ignoreShortcut(event)
      )
        return;
      const target = event.target;
      if (!(target instanceof Element) || target.closest(widget)) return;
      const container = root.current;
      if (
        !container ||
        (target !== document.body &&
          target !== container.closest("main") &&
          !container.contains(target)) ||
        document.querySelector(openOverlay)
      )
        return;
      event.preventDefault();
      const forwards = event.key === (rtl ? "ArrowLeft" : "ArrowRight");
      navigate(forwards ? 1 : -1, !target.closest("[data-review-navigation]"));
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, rtl]);

  function startSwipe(event: PointerEvent<HTMLElement>) {
    if (event.pointerType !== "touch") return;
    const target = event.target;
    const control =
      target instanceof Element ? target.closest(interactive) : null;
    touchStart.current =
      event.isPrimary &&
      target instanceof Element &&
      event.currentTarget.contains(target) &&
      (!control || !event.currentTarget.contains(control))
        ? { id: event.pointerId, x: event.clientX, y: event.clientY }
        : null;
  }

  function finishSwipe(event: PointerEvent<HTMLElement>) {
    const start = touchStart.current;
    touchStart.current = null;
    const target = event.target;
    if (
      !start ||
      start.id !== event.pointerId ||
      !(target instanceof Element) ||
      !event.currentTarget.contains(target) ||
      target.closest(widget) ||
      document.querySelector(openOverlay)
    )
      return;
    const x = event.clientX - start.x;
    const y = event.clientY - start.y;
    if (Math.abs(x) < 64 || Math.abs(x) < Math.abs(y) * 1.5) return;
    const forwards = rtl ? x > 0 : x < 0;
    navigate(forwards ? 1 : -1);
  }

  return (
    <section
      aria-labelledby={titleId}
      className={styles.presentation}
      dir={rtl ? "rtl" : "ltr"}
      ref={root}
    >
      <header className={styles.header}>
        <div className={styles.headingLine}>
          <h1 id={titleId}>{t("title")}</h1>
          {period && <div className={styles.period}>{period}</div>}
        </div>
        <ol aria-label={t("progressLabel")} className={styles.progress}>
          {weeklyReviewSteps.map((item, number) => (
            <li
              aria-current={number === index ? "step" : undefined}
              data-complete={number < index || undefined}
              key={item}
            >
              <span>{t(`sections.${item}`)}</span>
            </li>
          ))}
        </ol>
        <div className={styles.navigationLine}>
          <p>{t("position", position)}</p>
          <nav
            aria-label={t("navigation")}
            className={styles.navigation}
            data-review-navigation=""
          >
            <Button
              aria-disabled={index === 0 || undefined}
              className={styles.navigationButton}
              onClick={() => navigate(-1)}
            >
              <DirectionalIcon name="arrow-left" size={18} />
              {t("previous")}
            </Button>
            <Button
              aria-disabled={index === last || undefined}
              className={styles.navigationButton}
              onClick={() => navigate(1)}
            >
              {t("next")}
              <DirectionalIcon name="arrow-right" size={18} />
            </Button>
          </nav>
        </div>
      </header>
      <div aria-atomic="true" className="sr-only" role="status">
        {t("announcement", { ...position, section })}
      </div>
      <section
        aria-labelledby={stepId}
        className={styles.stage}
        onPointerCancel={() => {
          touchStart.current = null;
        }}
        onPointerDown={startSwipe}
        onPointerUp={finishSwipe}
      >
        <h2 id={stepId} ref={heading} tabIndex={-1}>
          {section}
        </h2>
        <div className={styles.content} key={step}>
          {isLoading ? (
            <Skeleton kind="row" label={t("loading")} />
          ) : (
            (renderStep(step) ?? <p className={styles.empty}>{t("empty")}</p>)
          )}
        </div>
        {index === last && finalAction && !isLoading && (
          <div className={styles.finalAction}>{finalAction}</div>
        )}
      </section>
      <p className={styles.keyboardHint}>{t("keyboardHint")}</p>
    </section>
  );
}
