"use client";

import { useQuery } from "@tanstack/react-query";
import { Command } from "cmdk";
import { CalendarDays, Folder, Plus, UserRound } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, useState, type Ref } from "react";
import { Button } from "../../components/ui/basic-controls";
import { Skeleton, StatusGlyph } from "../../components/ui/content";
import { normalizeForMatch } from "../../lib/capture/normalize";
import {
  maxSearchQueryLength,
  searchActorHeader,
  searchResultSchema,
  type SearchResult,
} from "../../lib/search";
import { useCaptureControls } from "../capture/provider";
import { paths, readRecents, type Recent } from "./recents";
import styles from "./workspace-search.module.css";

function useSearchResults(
  actorId: string,
  value: string,
  recents: Recent[],
  enabled: boolean,
) {
  const needle = value.trim();
  const [settled, setSettled] = useState(needle);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(needle), 180);
    return () => window.clearTimeout(timer);
  }, [needle]);
  const editing = Boolean(needle && needle !== settled);
  const parameters = new URLSearchParams();
  if (needle) parameters.set("q", settled);
  else for (const recent of recents) parameters.append("recent", recent);
  const queryString = parameters.toString();
  const query = useQuery({
    queryKey: ["workspace-search", actorId, queryString],
    enabled: enabled && !editing && Boolean(queryString),
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/search?${queryString}`, {
        signal,
        cache: "no-store",
        headers: { [searchActorHeader]: actorId },
      });
      if (!response.ok) throw new Error("Search failed");
      return searchResultSchema.parse(await response.json());
    },
  });
  return {
    data:
      enabled && !editing && !query.isFetching && !query.isError
        ? query.data
        : undefined,
    waiting: enabled && (editing || query.isFetching),
    failed: enabled && !editing && query.isError,
    retry: query.refetch,
  };
}

type Result =
  | { kind: "task"; data: SearchResult["tasks"][number] }
  | { kind: "project"; data: SearchResult["projects"][number] }
  | { kind: "person"; data: SearchResult["people"][number] };

function resultGroups(data: SearchResult | undefined) {
  return {
    tasks:
      data?.tasks.map((item) => ({ kind: "task", data: item }) as const) ?? [],
    projects:
      data?.projects.map(
        (item) => ({ kind: "project", data: item }) as const,
      ) ?? [],
    people:
      data?.people.map((item) => ({ kind: "person", data: item }) as const) ??
      [],
  };
}

function ResultOption({
  result,
  onNavigate,
}: {
  result: Result;
  onNavigate(href: string): void;
}) {
  const t = useTranslations("Search");
  const status = useTranslations("Ui.status");
  const locale = useLocale();
  const { kind, data } = result;
  const archived = kind === "project" && data.status === "ARCHIVED";
  return (
    <Command.Item
      className={styles.option}
      value={`${kind}:${data.id}`}
      onSelect={() =>
        onNavigate(`${paths[kind]}${encodeURIComponent(data.id)}`)
      }
    >
      {kind === "task" ? (
        <>
          <StatusGlyph status={data.status} label={status(data.status)} />
          <span className={styles.resultText}>
            <bdi dir="auto">{data.title}</bdi>
            {(data.project || data.blocked) && (
              <span className={styles.meta}>
                {data.project && <bdi dir="auto">{data.project.name}</bdi>}
                {data.blocked && <span>{t("blocked")}</span>}
              </span>
            )}
          </span>
        </>
      ) : kind === "project" ? (
        <>
          <Folder size={18} aria-hidden="true" />
          <span className={styles.resultText}>
            <bdi dir="auto">{data.name}</bdi>
            {archived && <span className={styles.meta}>{t("archived")}</span>}
          </span>
        </>
      ) : (
        <>
          <UserRound size={18} aria-hidden="true" />
          <span className={styles.resultText}>
            <bdi dir="auto">
              {locale === "ar" ? data.nameAr || data.nameEn : data.nameEn}
            </bdi>
          </span>
        </>
      )}
    </Command.Item>
  );
}

export function SearchContents({
  actorId,
  input,
  initialValue,
  onNavigate,
  onHelp,
}: {
  actorId: string;
  input: Ref<HTMLInputElement>;
  initialValue: string;
  onNavigate(href: string): void;
  onHelp(): void;
}) {
  const t = useTranslations("Search");
  const projects = useTranslations("Projects");
  const format = useFormatter();
  const { online } = useCaptureControls();
  const [value, setValue] = useState(initialValue);
  const [composing, setComposing] = useState(false);
  const [recents] = useState(() => readRecents(actorId));
  const search = useSearchResults(
    actorId,
    value,
    recents,
    online && !composing,
  );
  const groups = resultGroups(search.data);
  const all = [...groups.tasks, ...groups.projects, ...groups.people];
  const needle = normalizeForMatch(value.trim());
  const blank = !value.trim();
  const recentResults = blank
    ? recents.flatMap((key) =>
        all.filter((item) => key === `${item.kind}:${item.data.id}`),
      )
    : [];
  const actions = [
    {
      id: "new-project",
      label: projects("newProject"),
      href: "/projects?new=1",
      icon: Plus,
      enabled: online,
    },
    {
      id: "review",
      label: t("goToReview"),
      href: "/review",
      icon: CalendarDays,
      enabled: true,
    },
  ].filter(
    ({ label }) =>
      blank || (needle && normalizeForMatch(label).includes(needle)),
  );
  const count = all.length + actions.length;
  let status = "";
  if (!online) status = t("offline");
  else if (search.waiting) status = t("loading");
  else if (search.failed) status = t("unavailable");
  else if (!blank && !composing) {
    status =
      count === 0
        ? t("noResults")
        : t("results", {
            count,
            shown: format.number(count, { numberingSystem: "latn" }),
          });
  }

  return (
    <div>
      <Command label={t("input")} shouldFilter={false} vimBindings={false}>
        <Command.Input
          ref={input}
          className={styles.input}
          dir="auto"
          value={value}
          onValueChange={setValue}
          maxLength={maxSearchQueryLength}
          placeholder={t("placeholder")}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={() => setComposing(false)}
          onKeyDown={(event) => {
            const vertical =
              event.key === "ArrowUp" || event.key === "ArrowDown";
            const editing =
              event.shiftKey || event.altKey || event.ctrlKey || event.metaKey;
            if (
              event.key === "Home" ||
              event.key === "End" ||
              (vertical && editing)
            )
              event.stopPropagation();
          }}
        />
        <div role="status" className={styles.status}>
          {status}
        </div>
        {search.waiting && !blank && (
          <div aria-hidden="true">
            <Skeleton kind="row" label={t("loading")} />
          </div>
        )}
        <Command.List label={t("input")} className={styles.list}>
          {blank && recentResults.length > 0 && (
            <Command.Group heading={t("recent")} className={styles.group}>
              {recentResults.map((result) => (
                <ResultOption
                  key={`${result.kind}:${result.data.id}`}
                  result={result}
                  onNavigate={onNavigate}
                />
              ))}
            </Command.Group>
          )}
          {!blank &&
            Object.entries(groups).map(
              ([group, results]) =>
                results.length > 0 && (
                  <Command.Group
                    key={group}
                    heading={t(group as keyof typeof groups)}
                    className={styles.group}
                  >
                    {results.map((result) => (
                      <ResultOption
                        key={result.data.id}
                        result={result}
                        onNavigate={onNavigate}
                      />
                    ))}
                  </Command.Group>
                ),
            )}
          {actions.length > 0 && (
            <Command.Group heading={t("actions")} className={styles.group}>
              {actions.map(({ id, label, href, icon: Icon, enabled }) => (
                <Command.Item
                  className={styles.option}
                  key={id}
                  value={id}
                  disabled={!enabled}
                  onSelect={() => onNavigate(href)}
                >
                  <Icon size={18} aria-hidden="true" />
                  <span>{label}</span>
                </Command.Item>
              ))}
            </Command.Group>
          )}
        </Command.List>
      </Command>
      {search.failed && (
        <Button variant="secondary" onClick={() => void search.retry()}>
          {t("retry")}
        </Button>
      )}
      <footer className={styles.footer}>
        <Button variant="ghost" onClick={onHelp}>
          {t("shortcuts")}
        </Button>
      </footer>
    </div>
  );
}
