"use client";

import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { useDirection } from "radix-ui/direction";
import * as SelectPrimitive from "radix-ui/select";
import type { AriaAttributes } from "react";
import { controlIconProps as iconProps } from "./control-icon-props";
import styles from "./controls.module.css";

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
