"use client";

import { Check, Minus, X } from "lucide-react";
import * as CheckboxPrimitive from "radix-ui/checkbox";
import * as SwitchPrimitive from "radix-ui/switch";
import * as TooltipPrimitive from "radix-ui/tooltip";
import { useId, type ComponentProps, type ReactNode } from "react";
import { controlIconProps as iconProps } from "./control-icon-props";
import styles from "./controls.module.css";

function classes(...values: (string | undefined)[]) {
  return values.filter(Boolean).join(" ");
}

export type ButtonProps = ComponentProps<"button"> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
};

export function Button({
  variant = "secondary",
  size = "lg",
  loading = false,
  disabled,
  children,
  className,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      data-variant={variant}
      data-size={size}
      className={classes(styles.button, className)}
    >
      <span className={styles.buttonContent}>{children}</span>
      {loading && <span aria-hidden="true" className={styles.spinner} />}
    </button>
  );
}

export function fieldDescriptionId(id: string) {
  return `${id}-description`;
}

export interface FieldProps {
  id: string;
  label: ReactNode;
  helper?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
}

/** Set the child's id and aria-describedby={fieldDescriptionId(id)} explicitly. */
export function Field({ id, label, helper, error, children }: FieldProps) {
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.fieldLabel}>
        {label}
      </label>
      {children}
      {(error || helper) && (
        <p
          id={fieldDescriptionId(id)}
          role={error ? "alert" : undefined}
          className={error ? styles.error : styles.description}
        >
          {error || helper}
        </p>
      )}
    </div>
  );
}

export function Input({
  invalid,
  className,
  ...props
}: ComponentProps<"input"> & { invalid?: boolean }) {
  return (
    <input
      dir={props.type === "email" || props.type === "url" ? "ltr" : "auto"}
      {...props}
      aria-invalid={invalid || props["aria-invalid"]}
      className={classes(styles.input, className)}
    />
  );
}

export function Textarea({
  invalid,
  className,
  ...props
}: ComponentProps<"textarea"> & { invalid?: boolean }) {
  return (
    <textarea
      dir="auto"
      {...props}
      aria-invalid={invalid || props["aria-invalid"]}
      className={classes(styles.input, styles.textarea, className)}
    />
  );
}

export interface CheckboxProps {
  label: ReactNode;
  checked: boolean | "indeterminate";
  onCheckedChange(checked: boolean | "indeterminate"): void;
  disabled?: boolean;
  id?: string;
}

export function Checkbox({
  label,
  checked,
  onCheckedChange,
  disabled,
  id,
}: CheckboxProps) {
  const generated = useId();
  return (
    <label
      htmlFor={id || generated}
      className={styles.choice}
      data-disabled={disabled || undefined}
    >
      <CheckboxPrimitive.Root
        id={id || generated}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        className={styles.choiceControl}
      >
        <span aria-hidden="true" className={styles.checkboxBox}>
          <CheckboxPrimitive.Indicator>
            {checked === "indeterminate" ? (
              <Minus {...iconProps} />
            ) : (
              <Check {...iconProps} />
            )}
          </CheckboxPrimitive.Indicator>
        </span>
      </CheckboxPrimitive.Root>
      <span>{label}</span>
    </label>
  );
}

export interface SwitchProps {
  label: ReactNode;
  checked: boolean;
  onCheckedChange(checked: boolean): void;
  disabled?: boolean;
  id?: string;
}

export function Switch({
  label,
  checked,
  onCheckedChange,
  disabled,
  id,
}: SwitchProps) {
  const generated = useId();
  return (
    <label
      htmlFor={id || generated}
      className={styles.choice}
      data-disabled={disabled || undefined}
    >
      <SwitchPrimitive.Root
        id={id || generated}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        className={styles.switch}
      >
        <span aria-hidden="true" className={styles.switchTrack}>
          <SwitchPrimitive.Thumb className={styles.switchThumb} />
        </span>
      </SwitchPrimitive.Root>
      <span>{label}</span>
    </label>
  );
}

export type ChipProps = {
  children: ReactNode;
  selected?: boolean;
  disabled?: boolean;
} & (
  | { onRemove(): void; removeLabel: string }
  | { onRemove?: undefined; removeLabel?: never }
);

export function Chip({
  children,
  selected,
  disabled,
  onRemove,
  removeLabel,
}: ChipProps) {
  return (
    <span
      className={styles.chip}
      data-selected={selected || undefined}
      aria-disabled={disabled || undefined}
    >
      {selected && <Check {...iconProps} />}
      <span className={styles.chipText}>{children}</span>
      {onRemove && (
        <TooltipPrimitive.Provider delayDuration={300}>
          <TooltipPrimitive.Root>
            <TooltipPrimitive.Trigger asChild>
              <button
                type="button"
                aria-label={removeLabel}
                disabled={disabled}
                onClick={onRemove}
                className={styles.chipRemove}
              >
                <X {...iconProps} />
              </button>
            </TooltipPrimitive.Trigger>
            <TooltipPrimitive.Portal>
              <TooltipPrimitive.Content
                sideOffset={4}
                className={styles.tooltip}
              >
                {removeLabel}
              </TooltipPrimitive.Content>
            </TooltipPrimitive.Portal>
          </TooltipPrimitive.Root>
        </TooltipPrimitive.Provider>
      )}
    </span>
  );
}
