import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  IndentDecrease,
  IndentIncrease,
  Redo2,
  Reply,
  Send,
  Undo2,
  type LucideProps,
} from "lucide-react";

// Nondirectional marks (checks, clocks, search, logos) cannot enter this API.
const directionalIcons = {
  "arrow-left": ArrowLeft,
  "arrow-right": ArrowRight,
  "chevron-left": ChevronLeft,
  "chevron-right": ChevronRight,
  "chevrons-left": ChevronsLeft,
  "chevrons-right": ChevronsRight,
  send: Send,
  reply: Reply,
  undo: Undo2,
  redo: Redo2,
  "indent-decrease": IndentDecrease,
  "indent-increase": IndentIncrease,
} as const;

export type DirectionalIconName = keyof typeof directionalIcons;
export type DirectionalIconProps = Omit<LucideProps, "children"> & {
  name: DirectionalIconName;
};

/** Pass a translated aria-label for a meaningful icon; otherwise it is decorative. */
export function DirectionalIcon({
  name,
  className,
  ...props
}: DirectionalIconProps) {
  const Icon = directionalIcons[name];
  const decorative = !props["aria-label"] && !props["aria-labelledby"];

  return (
    <Icon
      aria-hidden={decorative ? true : undefined}
      focusable="false"
      strokeWidth={1.75}
      {...props}
      className={["rtl:-scale-x-100", className].filter(Boolean).join(" ")}
    />
  );
}
