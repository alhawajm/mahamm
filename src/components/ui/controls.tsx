"use client";

import { useDirection } from "radix-ui/direction";
import * as RadioPrimitive from "radix-ui/radio-group";
import { useId } from "react";
import styles from "./controls.module.css";
import type { SelectOption } from "./select";

export {
  Button,
  Checkbox,
  Chip,
  Field,
  Input,
  Switch,
  Textarea,
  fieldDescriptionId,
  type ButtonProps,
  type CheckboxProps,
  type ChipProps,
  type FieldProps,
  type SwitchProps,
} from "./basic-controls";
export { Combobox, type ComboboxProps } from "./combobox";
export { Select, type SelectOption, type SelectProps } from "./select";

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
