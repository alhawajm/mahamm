"use client";

import { Command } from "cmdk";
import {
  Check,
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  Minus,
  X,
} from "lucide-react";
import * as CheckboxPrimitive from "radix-ui/checkbox";
import { useDirection } from "radix-ui/direction";
import * as PopoverPrimitive from "radix-ui/popover";
import * as RadioPrimitive from "radix-ui/radio-group";
import * as SelectPrimitive from "radix-ui/select";
import * as SwitchPrimitive from "radix-ui/switch";
import * as TooltipPrimitive from "radix-ui/tooltip";
import {
  useId,
  useRef,
  useState,
  type AriaAttributes,
  type ComponentProps,
  type ReactNode,
} from "react";
import styles from "./controls.module.css";

function classes(...values: (string | undefined)[]) {
  return values.filter(Boolean).join(" ");
}

const iconProps = {
  "aria-hidden": true,
  focusable: false,
  size: 16,
  strokeWidth: 1.75,
} as const;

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

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends Pick<
  AriaAttributes,
  "aria-label" | "aria-labelledby" | "aria-describedby" | "aria-invalid"
> {
  id?: string;
  name?: string;
  options: readonly SelectOption[];
  value: string;
  onValueChange(value: string): void;
  placeholder?: string;
  disabled?: boolean;
  dir?: "ltr" | "rtl";
}

export function Select({
  id,
  name,
  options,
  value,
  onValueChange,
  placeholder,
  disabled,
  dir,
  ...aria
}: SelectProps) {
  return (
    <SelectPrimitive.Root
      name={name}
      value={value}
      onValueChange={onValueChange}
      disabled={disabled}
      dir={useDirection(dir)}
    >
      <SelectPrimitive.Trigger
        id={id}
        {...aria}
        className={styles.selectTrigger}
      >
        <SelectPrimitive.Value placeholder={placeholder} />
        <SelectPrimitive.Icon className={styles.trailingIcon}>
          <ChevronDown {...iconProps} />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          className={styles.selectContent}
        >
          <SelectPrimitive.ScrollUpButton className={styles.scrollButton}>
            <ChevronUp {...iconProps} />
          </SelectPrimitive.ScrollUpButton>
          <SelectPrimitive.Viewport className={styles.viewport}>
            {options.map((option) => (
              <SelectPrimitive.Item
                key={option.value}
                value={option.value}
                disabled={option.disabled}
                textValue={option.label}
                className={styles.option}
              >
                <SelectPrimitive.ItemText>
                  <bdi>{option.label}</bdi>
                </SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator className={styles.trailingIcon}>
                  <Check {...iconProps} />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
          <SelectPrimitive.ScrollDownButton className={styles.scrollButton}>
            <ChevronDown {...iconProps} />
          </SelectPrimitive.ScrollDownButton>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

export interface ComboboxProps extends SelectProps {
  searchLabel: string;
  emptyLabel: string;
}

/** Search/arrow navigation stays in cmdk; selection closes and restores trigger focus. */
export function Combobox({
  id,
  name,
  options,
  value,
  onValueChange,
  placeholder,
  disabled,
  dir,
  searchLabel,
  emptyLabel,
  ...aria
}: ComboboxProps) {
  const [open, setOpen] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const popupId = useId();
  const direction = useDirection(dir);
  if (disabled && open) setOpen(false);
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      {name && (
        <input type="hidden" name={name} value={value} disabled={disabled} />
      )}
      <PopoverPrimitive.Trigger asChild>
        <button
          id={id}
          type="button"
          {...aria}
          role="combobox"
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-controls={open ? popupId : undefined}
          disabled={disabled}
          className={styles.selectTrigger}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setOpen(true);
            }
          }}
        >
          <bdi>
            {options.find((option) => option.value === value)?.label ||
              placeholder}
          </bdi>
          <ChevronsUpDown {...iconProps} className={styles.trailingIcon} />
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          id={popupId}
          dir={direction}
          aria-label={searchLabel}
          align="start"
          sideOffset={4}
          className={styles.comboboxContent}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            search.current?.focus();
          }}
        >
          <Command label={searchLabel} defaultValue={value} loop>
            <Command.Input
              dir="auto"
              ref={search}
              placeholder={searchLabel}
              className={styles.search}
            />
            <Command.List label={searchLabel} className={styles.commandList}>
              <Command.Empty className={styles.empty}>
                {emptyLabel}
              </Command.Empty>
              {options.map((option) => (
                <Command.Item
                  key={option.value}
                  value={option.value}
                  keywords={[option.label]}
                  disabled={option.disabled}
                  className={styles.option}
                  onSelect={() => {
                    onValueChange(option.value);
                    setOpen(false);
                  }}
                >
                  <bdi>{option.label}</bdi>
                  {value === option.value && (
                    <Check {...iconProps} className={styles.trailingIcon} />
                  )}
                </Command.Item>
              ))}
            </Command.List>
          </Command>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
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

export interface RadioGroupProps {
  label: string;
  options: readonly SelectOption[];
  value: string;
  onValueChange(value: string): void;
  disabled?: boolean;
  dir?: "ltr" | "rtl";
}

export function RadioGroup({
  label,
  options,
  value,
  onValueChange,
  disabled,
  dir,
}: RadioGroupProps) {
  const id = useId();
  const direction = useDirection(dir);
  return (
    <fieldset className={styles.fieldset} disabled={disabled}>
      <legend className={styles.fieldLabel}>{label}</legend>
      <RadioPrimitive.Root
        aria-label={label}
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        dir={direction}
        className={styles.radioGroup}
      >
        {options.map((option, index) => (
          <label
            key={option.value}
            htmlFor={`${id}-${index}`}
            className={styles.choice}
            data-disabled={disabled || option.disabled || undefined}
          >
            <RadioPrimitive.Item
              id={`${id}-${index}`}
              value={option.value}
              disabled={option.disabled}
              className={styles.choiceControl}
            >
              <span aria-hidden="true" className={styles.radioCircle}>
                <RadioPrimitive.Indicator className={styles.radioDot} />
              </span>
            </RadioPrimitive.Item>
            <bdi>{option.label}</bdi>
          </label>
        ))}
      </RadioPrimitive.Root>
    </fieldset>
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
