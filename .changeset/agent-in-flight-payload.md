---
"@demlik/tea": patch
---

Agent checkpoints stop saving a duplicate prompt while a model or summary call is running or waiting to retry. Retries and resumed calls rebuild the prompt from the saved conversation, including when loading older checkpoints.
