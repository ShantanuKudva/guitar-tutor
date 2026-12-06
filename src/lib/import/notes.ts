// Shared by the import UI and the import API: the user's "Notes for Claude" about how the record sounds.

export const MAX_NOTES_CHARS = 2000;

export const NOTES_TOO_LONG_MESSAGE = `Your notes for Claude are too long. Keep them under ${MAX_NOTES_CHARS} characters.`;

/**
 * Trims the notes. Returns undefined for empty notes, or { error } when they are too long.
 */
export function cleanNotes(raw: unknown): { notes?: string; error?: string } {
  if (typeof raw !== "string") return {};
  const notes = raw.trim();
  if (!notes) return {};
  if (notes.length > MAX_NOTES_CHARS) return { error: NOTES_TOO_LONG_MESSAGE };
  return { notes };
}

/** At most this many entries in save_song's notesApplied, each cut to NOTE_APPLIED_MAX_CHARS. */
export const MAX_NOTES_APPLIED = 20;
export const NOTE_APPLIED_MAX_CHARS = 300;

/** Keeps the non-empty strings of save_song's notesApplied, trimmed and capped. Anything else becomes []. */
export function cleanNotesApplied(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is string => typeof x === "string")
    .map((x) => x.trim().slice(0, NOTE_APPLIED_MAX_CHARS))
    .filter(Boolean)
    .slice(0, MAX_NOTES_APPLIED);
}
