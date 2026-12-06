"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import {
  Button,
  Checkbox,
  Chip,
  Combobox,
  Field,
  Input,
  RadioGroup,
  Select,
  Switch,
  Textarea,
  fieldDescriptionId,
} from "../../components/ui/controls";
import {
  Avatar,
  AvatarGroup,
  Card,
  EmptyState,
  SectionHeader,
  SegmentedProgress,
  Skeleton,
  StatTile,
  StatusButton,
  StatusPill,
  TaskRow,
  type Status,
} from "../../components/ui/content";
import { DatePicker } from "../../components/ui/date-picker";
import { Sheet, SidePanel, useToast } from "../../components/ui/overlays";
import styles from "./dev.module.css";
import {
  ContentStateExamples,
  DisabledDateExample,
  FieldStateExamples,
} from "./state-examples";

export function ComponentGallery({ locale }: { locale: "en" | "ar" }) {
  const t = useTranslations("Ui");
  const [project, setProject] = useState("");
  const [check, setCheck] = useState(true);
  const [reminders, setReminders] = useState(false);
  const [visibility, setVisibility] = useState("team");
  const [chip, setChip] = useState(true);
  const [status, setStatus] = useState<Status>("IN_PROGRESS");
  const [collapsed, setCollapsed] = useState(false);
  const [date, setDate] = useState<string>();
  const [capture, setCapture] = useState(false);
  const [loading, setLoading] = useState(false);
  const toast = useToast();
  const statuses: Status[] = [
    "TODO",
    "IN_PROGRESS",
    "IN_REVIEW",
    "DONE",
    "DROPPED",
  ];
  const labels = {
    TODO: t("status.TODO"),
    IN_PROGRESS: t("status.IN_PROGRESS"),
    IN_REVIEW: t("status.IN_REVIEW"),
    DONE: t("status.DONE"),
    DROPPED: t("status.DROPPED"),
  };
  const options = ["website", "launch", "operations"].map((value) => ({
    value,
    label: t(`projects.${value}`),
  }));
  const complete = () =>
    toast({
      message: t("saved"),
      action: {
        label: t("undo"),
        onClick: () => toast({ message: t("restored") }),
      },
    });
  const rowProps = {
    labels,
    menuLabel: t("status.menu"),
    meta: (
      <>
        <span>{t("content.project")}</span>
        <span>{t("content.due")}</span>
      </>
    ),
  };
  return (
    <main className={styles.main}>
      <div className={styles.intro}>
        <p className={styles.eyebrow}>{t("subtitle")}</p>
        <h1>{t("title")}</h1>
        <p>{t("guide")}</p>
      </div>
      <nav className={styles.anchors} aria-label={t("title")}>
        {["actions", "selection", "content", "overlays", "dates"].map(
          (section) => (
            <a key={section} href={`#${section}`}>
              {t(`sections.${section}`)}
            </a>
          ),
        )}
      </nav>
      <Section id="actions" title={t("sections.actions")}>
        <p className={styles.note}>{t("states.hover")}</p>
        <div className={styles.row}>
          {["primary", "secondary", "ghost", "danger"].map((variant) => (
            <Button
              key={variant}
              variant={variant as "primary" | "secondary" | "ghost" | "danger"}
            >
              {t(`button.${variant}`)}
            </Button>
          ))}
        </div>
        <div className={styles.row}>
          <Button size="sm" variant="secondary">
            {t("button.small")}
          </Button>
          <Button size="md" variant="secondary">
            {t("button.medium")}
          </Button>
          <Button size="lg" variant="secondary">
            {t("button.large")}
          </Button>
          <Button disabled>{t("states.disabled")}</Button>
          <Button loading>{t("button.loading")}</Button>
          <Button loading={loading} data-testid="loading-demo">
            {t("button.secondary")}
          </Button>
          <Checkbox
            label={t("states.loading")}
            checked={loading}
            onCheckedChange={(value) => setLoading(value === true)}
          />
        </div>
        <div className={styles.grid}>
          <Field
            id="task-title"
            label={t("field.title")}
            helper={t("field.helper")}
          >
            <Input
              id="task-title"
              placeholder={t("field.placeholder")}
              aria-describedby={fieldDescriptionId("task-title")}
            />
          </Field>
          <Field
            id="invalid-title"
            label={t("states.error")}
            error={t("field.error")}
          >
            <Input
              id="invalid-title"
              invalid
              aria-invalid="true"
              aria-describedby={fieldDescriptionId("invalid-title")}
            />
          </Field>
          <Field id="task-notes" label={t("field.notes")}>
            <Textarea
              id="task-notes"
              placeholder={t("field.notesPlaceholder")}
            />
          </Field>
          <Field id="disabled-title" label={t("states.disabled")}>
            <Input
              id="disabled-title"
              disabled
              value={t("content.sampleTitle")}
              readOnly
            />
          </Field>
          <Field id="project-select" label={t("field.project")}>
            <Select
              id="project-select"
              options={options}
              value={project}
              onValueChange={setProject}
              placeholder={t("field.projectPlaceholder")}
            />
          </Field>
          <Field id="project-combobox" label={t("field.search")}>
            <Combobox
              id="project-combobox"
              options={options}
              value={project}
              onValueChange={setProject}
              placeholder={t("field.projectPlaceholder")}
              searchLabel={t("field.search")}
              emptyLabel={t("field.empty")}
            />
          </Field>
          <Field id="disabled-select" label={t("states.disabled")}>
            <Select
              id="disabled-select"
              options={options}
              value="website"
              onValueChange={() => {}}
              disabled
            />
          </Field>
          <Field id="disabled-combobox" label={t("states.disabled")}>
            <Combobox
              id="disabled-combobox"
              options={options}
              value="website"
              onValueChange={() => {}}
              disabled
              searchLabel={t("field.search")}
              emptyLabel={t("field.empty")}
            />
          </Field>
        </div>
      </Section>
      <FieldStateExamples />
      <Section id="selection" title={t("sections.selection")}>
        <div className={styles.grid}>
          <div className={styles.stack}>
            <Checkbox
              label={t("selection.check")}
              checked={check}
              onCheckedChange={(value) => setCheck(value === true)}
            />
            <Checkbox
              label={t("selection.mixed")}
              checked="indeterminate"
              onCheckedChange={() => {}}
            />
            <Checkbox
              label={t("states.disabled")}
              checked={false}
              disabled
              onCheckedChange={() => {}}
            />
            <Switch
              label={t("selection.switch")}
              checked={reminders}
              onCheckedChange={setReminders}
            />
            <Switch
              label={t("states.disabled")}
              checked
              disabled
              onCheckedChange={() => {}}
            />
          </div>
          <RadioGroup
            label={t("selection.radio")}
            options={[
              { value: "team", label: t("selection.team") },
              { value: "private", label: t("selection.private") },
            ]}
            value={visibility}
            onValueChange={setVisibility}
          />
          <RadioGroup
            label={t("states.disabled")}
            options={[
              { value: "team", label: t("selection.team") },
              { value: "private", label: t("selection.private") },
            ]}
            value="team"
            onValueChange={() => {}}
            disabled
          />
        </div>
        <div className={styles.row}>
          {chip && (
            <Chip
              selected
              onRemove={() => setChip(false)}
              removeLabel={t("selection.remove")}
            >
              {t("selection.chip")}
            </Chip>
          )}
          <Chip>{t("states.default")}</Chip>
          <Chip disabled>{t("states.disabled")}</Chip>
        </div>
        <div className={styles.row}>
          {statuses.map((value) => (
            <StatusPill key={value} status={value} label={labels[value]} />
          ))}
          <StatusButton
            status={status}
            labels={labels}
            menuLabel={t("status.menu")}
            onChange={setStatus}
          />
          <StatusButton
            status="TODO"
            labels={labels}
            menuLabel={t("status.menu")}
            disabled
          />
        </div>
        <div className={styles.row}>
          <Avatar name={t("content.owner")} />
          <AvatarGroup
            people={[
              t("content.owner"),
              t("content.other"),
              t("content.third"),
              t("content.fourth"),
              t("content.fifth"),
            ].map((name) => ({ name }))}
            overflowLabel={t("content.more", { count: 2 })}
          />
        </div>
      </Section>
      <Section id="content" title={t("sections.content")}>
        <Card>
          <SectionHeader
            title={t("content.section")}
            count={3}
            collapsed={collapsed}
            onToggle={() => setCollapsed(!collapsed)}
          />
          {!collapsed && (
            <div className={styles.taskList}>
              <TaskRow
                {...rowProps}
                title={t("content.sampleTitle")}
                status={status}
                onStatusChange={setStatus}
                onComplete={complete}
                completeLabel={t("overlays.showToast")}
                onSchedule={() =>
                  document
                    .getElementById("dates")
                    ?.scrollIntoView({ behavior: "instant" })
                }
                scheduleLabel={t("button.secondary")}
              />
              <TaskRow
                {...rowProps}
                title={t("content.secondTitle")}
                status="IN_REVIEW"
                owner={t("content.other")}
                blockedLabel={t("content.blocked")}
                priorityLabel={t("content.priority")}
                selected
              />
              <TaskRow
                {...rowProps}
                title={t("content.completedTitle")}
                status="DONE"
              />
            </div>
          )}
        </Card>
        <div className={styles.grid}>
          <Card>
            <h3>{t("content.card")}</h3>
            <p>{t("content.cardDescription")}</p>
          </Card>
          <StatTile
            label={t("content.tile")}
            value="12"
            delta={t("content.delta")}
            trend="up"
            onClick={() => toast({ message: t("content.progress") })}
          />
        </div>
        <Card>
          <EmptyState
            title={t("content.emptyTitle")}
            description={t("content.emptyDescription")}
            action={
              <Button variant="secondary" onClick={() => setCapture(true)}>
                {t("content.emptyAction")}
              </Button>
            }
          />
        </Card>
        <div className={styles.grid}>
          <Skeleton kind="row" label={t("content.skeleton")} />
          <Skeleton kind="tile" label={t("content.skeleton")} />
          <Skeleton kind="chart" label={t("content.skeleton")} />
        </div>
      </Section>
      <ContentStateExamples />
      <Section id="overlays" title={t("sections.overlays")}>
        <div className={styles.row}>
          <Sheet
            trigger={<Button variant="secondary">{t("overlays.sheet")}</Button>}
            title={t("overlays.captureTitle")}
            description={t("overlays.captureDescription")}
            closeLabel={t("close")}
            open={capture}
            onOpenChange={setCapture}
          >
            <div className={styles.stack}>
              <Field id="capture-title" label={t("field.title")}>
                <Input
                  id="capture-title"
                  placeholder={t("field.placeholder")}
                />
              </Field>
              <Button
                onClick={() => {
                  setCapture(false);
                  toast({ message: t("overlays.example") });
                }}
              >
                {t("overlays.captureAction")}
              </Button>
            </div>
          </Sheet>
          <SidePanel
            trigger={<Button variant="secondary">{t("overlays.panel")}</Button>}
            title={t("overlays.detailTitle")}
            description={t("overlays.detailDescription")}
            closeLabel={t("close")}
          >
            <p dir="auto">{t("overlays.detailBody")}</p>
            <div className={styles.row}>
              <StatusPill status={status} label={labels[status]} />
              <Chip>{t("content.project")}</Chip>
            </div>
          </SidePanel>
          <Button variant="secondary" onClick={complete}>
            {t("overlays.showToast")}
          </Button>
          <Button
            variant="secondary"
            onClick={() =>
              toast({
                message: t("overlays.error"),
                tone: "error",
                action: {
                  label: t("overlays.retry"),
                  onClick: () => toast({ message: t("overlays.example") }),
                },
              })
            }
          >
            {t("overlays.showError")}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              toast({ message: t("saved") });
              toast({ message: t("overlays.queued") });
            }}
          >
            {t("overlays.queue")}
          </Button>
        </div>
        <aside className={styles.offline}>
          <span className={styles.note}>{t("overlays.example")}</span>
          <p>{t("overlays.offline")}</p>
        </aside>
      </Section>
      <Section id="dates" title={t("sections.dates")}>
        <DatePicker
          label={t("date.label")}
          value={date}
          onValueChange={setDate}
          today="2026-10-28"
          holidays={["2026-10-30"]}
          locale={locale}
          labels={{
            today: t("date.today"),
            tomorrow: t("date.tomorrow"),
            thursday: t("date.thursday"),
            nextWeek: t("date.nextWeek"),
            pick: t("date.pick"),
            nonWorking: t("date.nonWorking"),
            holiday: t("date.holiday"),
            previousMonth: t("date.previousMonth"),
            nextMonth: t("date.nextMonth"),
          }}
        />
        <p className={styles.note}>{t("date.holidayNote")}</p>
        <DisabledDateExample locale={locale} />
        <SegmentedProgress
          total={20}
          done={12}
          progress={4}
          review={2}
          label={t("content.progress")}
          labels={{
            done: labels.DONE,
            progress: labels.IN_PROGRESS,
            review: labels.IN_REVIEW,
            todo: labels.TODO,
          }}
        />
      </Section>
    </main>
  );
}

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      className={styles.section}
      aria-labelledby={`${id}-heading`}
    >
      <h2 id={`${id}-heading`}>{title}</h2>
      <div className={styles.stack}>{children}</div>
    </section>
  );
}
