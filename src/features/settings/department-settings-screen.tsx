"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState, type FormEvent } from "react";
import { DirectionalIcon } from "../../components/directional-icon";
import { Card } from "../../components/ui/content";
import {
  Button,
  Field,
  Input,
  fieldDescriptionId,
} from "../../components/ui/controls";
import { Sheet } from "../../components/ui/overlays";
import {
  adminDepartmentInputSchema,
  adminSettingsActorHeader,
  adminSettingsSchema,
  type AdminDepartmentInput,
  type AdminSettings,
} from "../../lib/admin-settings";
import { useCapture } from "../capture/provider";
import { projectCacheKey } from "../projects/cache";
import { teamKey } from "../team/cache";
import styles from "./department-settings.module.css";
import shell from "./settings.module.css";

type Department = AdminSettings["departments"][number];
type Editor = { department: Department | null };
type NameField = keyof AdminDepartmentInput;
type SaveProblem =
  "saveError" | "conflict" | "unavailable" | "access" | "offline";

class DepartmentSaveError extends Error {
  constructor(readonly problem: SaveProblem) {
    super(problem);
  }
}

function saveProblem(status: number): SaveProblem {
  if (status === 409) return "conflict";
  if (status === 404) return "unavailable";
  if (status === 401 || status === 403) return "access";
  return "saveError";
}

function DepartmentEditor({
  actorId,
  department,
  online,
  close,
  restoreFocus,
  onSaved,
}: {
  actorId: string;
  department: Department | null;
  online: boolean;
  close: () => void;
  restoreFocus: (event: Event) => void;
  onSaved: (departments: Department[]) => void;
}) {
  const t = useTranslations("DepartmentsSettings");
  const locale = useLocale();
  const router = useRouter();
  const firstInput = useRef<HTMLInputElement>(null);
  const secondInput = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<AdminDepartmentInput>({
    nameEn: department?.nameEn ?? "",
    nameAr: department?.nameAr ?? "",
  });
  const [invalidFields, setInvalidFields] = useState<NameField[]>([]);
  const first = locale === "ar" ? "nameAr" : "nameEn";
  const second = first === "nameAr" ? "nameEn" : "nameAr";
  const fieldOrder: NameField[] = [first, second];
  const save = useMutation({
    networkMode: "always",
    mutationFn: async (input: AdminDepartmentInput) => {
      if (!navigator.onLine) throw new DepartmentSaveError("offline");
      const endpoint = "/api/admin/settings/departments";
      const response = await fetch(
        department
          ? `${endpoint}/${encodeURIComponent(department.id)}`
          : endpoint,
        {
          method: department ? "PATCH" : "POST",
          headers: {
            "Content-Type": "application/json",
            [adminSettingsActorHeader]: actorId,
          },
          body: JSON.stringify(input),
        },
      );
      if (!response.ok)
        throw new DepartmentSaveError(saveProblem(response.status));
      return adminSettingsSchema.parse(await response.json()).departments;
    },
    onSuccess: onSaved,
    onError: (error) => {
      if (error instanceof DepartmentSaveError && error.problem === "access")
        router.refresh();
    },
  });
  const problem = save.isError
    ? save.error instanceof DepartmentSaveError
      ? save.error.problem
      : "saveError"
    : null;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || save.isPending) return;
    const parsed = adminDepartmentInputSchema.safeParse(draft);
    if (!parsed.success) {
      const invalid = fieldOrder.filter((name) =>
        parsed.error.issues.some((issue) => issue.path[0] === name),
      );
      setInvalidFields(invalid);
      (invalid.includes(first) ? firstInput : secondInput).current?.focus();
      return;
    }
    setInvalidFields([]);
    save.mutate(parsed.data);
  }

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) close();
      }}
      trigger={<span hidden />}
      title={t(department ? "editTitle" : "addTitle")}
      description={t("formDescription")}
      closeLabel={t("close")}
      initialFocusRef={firstInput}
      onCloseAutoFocus={restoreFocus}
    >
      <form
        className={styles.form}
        onSubmit={submit}
        noValidate
        aria-busy={save.isPending}
      >
        {fieldOrder.map((name) => {
          const fieldId = `department-${name}`;
          const invalid = invalidFields.includes(name);
          return (
            <Field
              key={name}
              id={fieldId}
              label={t(name)}
              error={invalid ? t("invalidName") : undefined}
            >
              <Input
                id={fieldId}
                lang={name === "nameAr" ? "ar" : "en"}
                ref={name === first ? firstInput : secondInput}
                value={draft[name]}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setDraft((previous) => ({
                    ...previous,
                    [name]: value,
                  }));
                  setInvalidFields((previous) =>
                    previous.filter((field) => field !== name),
                  );
                  if (save.isError) save.reset();
                }}
                required
                maxLength={100}
                invalid={invalid}
                aria-describedby={
                  invalid ? fieldDescriptionId(fieldId) : undefined
                }
                disabled={save.isPending}
              />
            </Field>
          );
        })}
        {!online ? (
          <p className={shell.offline} role="status">
            {t("offline")}
          </p>
        ) : problem ? (
          <p className={shell.error} role="alert">
            {t(problem)}
          </p>
        ) : null}
        <div className={shell.actions}>
          <Button
            variant="primary"
            type="submit"
            loading={save.isPending}
            disabled={!online}
          >
            {t("save")}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

export function DepartmentSettingsScreen({
  actorId,
  initial,
}: {
  actorId: string;
  initial: Department[];
}) {
  const t = useTranslations("DepartmentsSettings");
  const locale = useLocale();
  const { online } = useCapture();
  const queryClient = useQueryClient();
  const [departments, setDepartments] = useState(initial);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [saved, setSaved] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const primaryName = locale === "ar" ? "nameAr" : "nameEn";
  const secondaryName = primaryName === "nameAr" ? "nameEn" : "nameAr";
  const collator = new Intl.Collator(locale, { sensitivity: "base" });
  const sorted = departments.toSorted(
    (a, b) =>
      collator.compare(a[primaryName], b[primaryName]) ||
      a.id.localeCompare(b.id),
  );

  function edit(button: HTMLButtonElement, department: Department | null) {
    opener.current = button;
    setSaved(false);
    setEditor({ department });
  }

  return (
    <div className={shell.screen}>
      <Link href="/settings/admin" className={styles.back}>
        <DirectionalIcon name="arrow-left" size={18} />
        {t("back")}
      </Link>
      <header className={styles.heading}>
        <h1>{t("title")}</h1>
        <Button
          variant="primary"
          onClick={(event) => edit(event.currentTarget, null)}
        >
          {t("addTitle")}
        </Button>
      </header>
      {!online && !editor && (
        <p className={shell.offline} role="status">
          {t("offline")}
        </p>
      )}
      <Card className={shell.card}>
        {sorted.length === 0 ? (
          <p className={shell.hint}>{t("empty")}</p>
        ) : (
          <ul className={styles.list}>
            {sorted.map((department) => (
              <li key={department.id}>
                <button
                  type="button"
                  className={styles.row}
                  aria-label={t("editName", { name: department[primaryName] })}
                  onClick={(event) => edit(event.currentTarget, department)}
                >
                  <span className={styles.names}>
                    <span>
                      <bdi dir="auto" lang={locale === "ar" ? "ar" : "en"}>
                        {department[primaryName]}
                      </bdi>
                    </span>
                    <span className={shell.hint}>
                      <bdi dir="auto" lang={locale === "ar" ? "en" : "ar"}>
                        {department[secondaryName]}
                      </bdi>
                    </span>
                  </span>
                  <DirectionalIcon name="chevron-right" size={18} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <div className={shell.hint} role="status">
        {saved ? t("saved") : ""}
      </div>
      {editor && (
        <DepartmentEditor
          actorId={actorId}
          department={editor.department}
          online={online}
          close={() => setEditor(null)}
          restoreFocus={(event) => {
            if (!opener.current?.isConnected) return;
            event.preventDefault();
            opener.current.focus({ preventScroll: true });
          }}
          onSaved={(updated) => {
            setDepartments(updated);
            setEditor(null);
            setSaved(true);
            void queryClient.invalidateQueries({
              queryKey: projectCacheKey(actorId),
            });
            void queryClient.invalidateQueries({ queryKey: teamKey(actorId) });
          }}
        />
      )}
    </div>
  );
}
