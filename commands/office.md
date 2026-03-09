---
name: office
description: Open the Agent Office dashboard in your browser
---

Open the Agent Office dashboard at http://localhost:3847

Run this command to open it:

```bash
open http://localhost:3847 2>/dev/null || start http://localhost:3847 2>/dev/null || xdg-open http://localhost:3847 2>/dev/null || echo "Open http://localhost:3847 in your browser"
```

The dashboard shows:
- Live SVG office with stick figure agents at their current activities
- Ralph Wiggum security guard (blocking/releasing indicator for Ralph loops)
- Agent management controls (pause/resume/kill/reassign)
- Skills and hooks panels
- Session history with replay
- Activity log
