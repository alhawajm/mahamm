export type CapturePriority = "NORMAL" | "HIGH" | "URGENT";

export interface CaptureContext {
  today: string;
  /** Explicit instant: the parser never reads the wall clock. */
  now: Date;
  currentUserId: string;
  users: readonly {
    id: string;
    nameEn: string;
    nameAr?: string | null;
    active?: boolean;
  }[];
  projects: readonly {
    id: string;
    name: string;
    status?: "ACTIVE" | "ARCHIVED";
  }[];
  holidays: ReadonlySet<string>;
  locale: "en" | "ar";
}

/** Half-open UTF-16 offsets into the original input, suitable for String.slice. */
export interface CaptureSpan {
  start: number;
  end: number;
}

export type CaptureToken = CaptureSpan & {
  text: string;
  removed: boolean;
} & (
    | {
        kind: "person" | "project";
        status: "resolved" | "unknown" | "ambiguous";
        candidateIds: string[];
        value?: string;
      }
    | { kind: "date" | "time"; value: string }
    | { kind: "priority"; value: CapturePriority }
  );

export interface ParsedCapture {
  title: string;
  ownerId: string;
  projectId?: string;
  dueDate?: string;
  dueTime?: string;
  priority: CapturePriority;
  tokens: CaptureToken[];
  warnings: { code: "weekend" | "holiday"; date: string }[];
  /** A later capture UI must resolve references before saving. */
  needsResolution: boolean;
}

/** Internal matches use offsets into normalized text until mapped to source. */
export interface CaptureExpression extends CaptureSpan {
  value: string;
}
