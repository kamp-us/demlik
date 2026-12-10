---
"@demlik/tea": minor
---

**Breaking:** an agent can no longer keep a window of recent tool images with `media: { retain: { ceiling, floor } }`. Every image a tool result shows the model stays in the prompt until compaction folds it away. To bound image weight, fold with `compaction: { compactWhen, keepTurns }` and read the `imageBytes` and `imageCount` facts, such as `compactWhen: (f) => f.imageBytes > 4_000_000 || f.imageCount >= 8`.

- Removed from `@demlik/tea/agent`: the `media` option on `defineAgent`'s config (`DefineAgentConfig`), and the third `media` argument of `renderPrompt`. `renderPrompt(prompt, partsOf)` renders every projected image.
- `compactWhen`'s `imageBytes` and `imageCount` facts now count every image in the held tool results, the same images the prompt shows.
- `resolveMediaParts`, `MediaReference` and the other content types are unchanged: a host still resolves its blob references at its model boundary.
- No saved Model changes. The window was computed from the conversation each time it rendered; nothing was stored.
