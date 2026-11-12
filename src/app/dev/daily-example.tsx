"use client";

import { useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import { BrandWordmark } from "../../components/brand-wordmark";
import {
  Button,
  Checkbox,
  Field,
  Input,
  fieldDescriptionId,
} from "../../components/ui/controls";
import { Sheet, useToast } from "../../components/ui/overlays";
import styles from "./daily-example.module.css";

type PreviewTask = { id: number; title: string | null; done: boolean };

/** Disposable design examples: no task queries, persistence or business mutations. */
export function DailyExample() {
  const t = useTranslations("Ui");
  const brand = useTranslations("App");
  const [tasks, setTasks] = useState<PreviewTask[]>([
    { id: 1, title: null, done: false },
    { id: 2, title: null, done: false },
  ]);
  const nextId = useRef(3);
  const input = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [open, setOpen] = useState(false);
  const toast = useToast();

  function addExample(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = title.trim();
    if (!value) {
      setInvalid(true);
      input.current?.focus();
      return;
    }
    const id = nextId.current++;
    setTasks((current) => [...current, { id, title: value, done: false }]);
    setOpen(false);
    setTitle("");
    toast({
      message: t("preview.added"),
      action: {
        label: t("undo"),
        onClick: () =>
          setTasks((current) => current.filter((task) => task.id !== id)),
      },
    });
  }

  return (
    <main className={styles.daily}>
      <BrandWordmark alt={brand("brand")} priority />
      <header className={styles.header}>
        <div>
          <p className={styles.date}>{t("preview.date")}</p>
          <h1>{t("preview.title")}</h1>
        </div>
        <Sheet
          trigger={
            <Button variant="primary">
              <Plus aria-hidden="true" size={18} />
              {t("content.emptyAction")}
            </Button>
          }
          title={t("overlays.captureTitle")}
          description={t("preview.captureDescription")}
          closeLabel={t("close")}
          open={open}
          onOpenChange={(value) => {
            setOpen(value);
            if (value) setInvalid(false);
          }}
          initialFocusRef={input}
        >
          <form className={styles.capture} onSubmit={addExample} noValidate>
            <Field
              id="daily-capture"
              label={t("field.title")}
              error={invalid ? t("preview.titleRequired") : undefined}
            >
              <Input
                ref={input}
                id="daily-capture"
                dir="auto"
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                  setInvalid(false);
                }}
                placeholder={t("field.placeholder")}
                aria-required="true"
                aria-invalid={invalid || undefined}
                aria-describedby={
                  invalid ? fieldDescriptionId("daily-capture") : undefined
                }
              />
            </Field>
            <Button type="submit" variant="primary">
              {t("overlays.captureAction")}
            </Button>
          </form>
        </Sheet>
      </header>
      <section aria-labelledby="preview-today" className={styles.today}>
        <h2 id="preview-today">{t("content.section")}</h2>
        <ul id="preview-tasks" className={styles.tasks}>
          {tasks.map((task) => (
            <li
              key={task.id}
              className={styles.task}
              data-preview-task
              data-done={task.done}
            >
              <Checkbox
                checked={task.done}
                onCheckedChange={(checked) => {
                  const done = checked === true;
                  setTasks((current) =>
                    current.map((item) =>
                      item.id === task.id ? { ...item, done } : item,
                    ),
                  );
                  toast({
                    message: t("preview.updated"),
                    action: {
                      label: t("undo"),
                      onClick: () =>
                        setTasks((current) =>
                          current.map((item) =>
                            item.id === task.id
                              ? { ...item, done: task.done }
                              : item,
                          ),
                        ),
                    },
                  });
                }}
                label={
                  <span className={styles.taskBody}>
                    <bdi className={styles.taskTitle} dir="auto">
                      {task.title ??
                        t(
                          task.id === 1
                            ? "content.sampleTitle"
                            : "content.secondTitle",
                        )}
                    </bdi>
                    <span className={styles.meta}>
                      <span>
                        {t(
                          task.done
                            ? "status.DONE"
                            : task.id === 1
                              ? "status.IN_PROGRESS"
                              : "status.TODO",
                        )}
                      </span>
                      {task.title === null && <bdi>{t("content.project")}</bdi>}
                      <span>{t("content.due")}</span>
                    </span>
                  </span>
                }
              />
            </li>
          ))}
        </ul>
      </section>
      <p className={styles.notice}>{t("preview.notice")}</p>
    </main>
  );
}
