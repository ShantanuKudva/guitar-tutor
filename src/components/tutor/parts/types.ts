// Client-safe part types. Type-only re-exports are erased, so no server code reaches the bundle.
export type { UiPart, UiToolInputs } from "@/lib/tutor/ui-tools";
export type { TutorPart, ChatMessage } from "@/lib/tutor/tutor";
