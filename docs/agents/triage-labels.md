# Triage labels

Use one state for incoming work. Local files use the role name in `Status:`.
For GitHub issues use the existing labels in `kamp-us/demlik`.

| Role and local status | GitHub label |
| --- | --- |
| `needs-triage` | `status:needs-triage` |
| `needs-info` | `status:needs-info` |
| `ready-for-agent` | `ready-for:agent` |
| `ready-for-human` | `ready-for:human` |
| `wontfix` | `closed-by-triage` |

For GitHub categories, map `bug` to `type:bug` and `enhancement` to `type:feature`.
Treat blocking relationships separately from triage state.
