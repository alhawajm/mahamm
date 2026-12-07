import type { CaptureContextDto } from "../../lib/capture-context";
import type {
  CaptureDraft,
  CaptureDraftKind,
  CaptureReferenceKind,
  DerivedCaptureDraft,
} from "../../lib/capture/draft";
import type { CaptureContext } from "../../lib/capture/types";

export interface CaptureDetails {
  requesterId?: string;
  description: string;
  checklistText: string;
  checklistDraftText?: string;
  isPrivate: boolean;
}

export type CaptureProblem =
  | "emptyTitle"
  | "unresolved"
  | "privateOwner"
  | "requesterUnavailable"
  | "invalidDetails"
  | "saveFailed"
  | "offlineSaveFailed";

export interface CaptureController {
  actorId: string;
  lookup?: CaptureContextDto;
  context?: CaptureContext;
  draft: CaptureDraft;
  derived?: DerivedCaptureDraft;
  details: CaptureDetails;
  online: boolean;
  loading: boolean;
  contextError: boolean;
  problem: CaptureProblem | null;
  hasFailedSave: boolean;
  queuedCount: number;
  hasOfflineReview: boolean;
  reviewingOffline: boolean;
  saving: boolean;
  focusVersion: number;
  editInput(input: string): void;
  setDueDate(date?: string): void;
  patchDetails(patch: Partial<CaptureDetails>): void;
  chooseReference(
    kind: CaptureReferenceKind,
    id: string,
    appendSpace?: boolean,
  ): void;
  makeLiteral(kind: CaptureDraftKind): void;
  submit(): Promise<boolean>;
  retryFailed(): Promise<boolean>;
  discardFailed(): void;
  retryContext(): void;
  syncOffline(): void;
  reviewOffline(): void;
  cancelOfflineReview(): void;
  open(): void;
  close(): void;
  setProjectScope(projectId: string | null): void;
}
