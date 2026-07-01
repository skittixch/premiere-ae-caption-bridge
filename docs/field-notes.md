# Field Notes

This starter came from a production need: keep the edit source of truth in
Premiere, export only the chosen dialogue track, then rebuild captions in After
Effects without modal script alerts.

The most important implementation details are:

- Query Premiere audio tracks through collection length plus `getItemAt(index)`.
- Export selected-track audio by temporarily muting the other audio tracks and
  restoring all mute states in a `finally` block.
- Keep word timings source-aware so a transcript from a prior media file cannot
  silently drive the current sequence.
- Treat the ` | ` text editor as a grouping editor, not a free transcript editor,
  unless you also update timing metadata.
- Run After Effects through a pending-request queue and JSON status files instead
  of `alert()` dialogs.
