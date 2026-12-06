"use client";

import { Command } from "cmdk";
import { Check, ChevronsUpDown } from "lucide-react";
import { useDirection } from "radix-ui/direction";
import * as PopoverPrimitive from "radix-ui/popover";
import { useId, useRef, useState } from "react";
import { controlIconProps as iconProps } from "./control-icon-props";
import styles from "./controls.module.css";
import type { SelectProps } from "./select";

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
