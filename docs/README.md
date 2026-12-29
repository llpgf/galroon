# Documentation

## Using Galroon

- User guide: [繁體中文](user/USER_GUIDE.zh-TW.md) · [简体中文](user/USER_GUIDE.zh-CN.md) · [English](user/USER_GUIDE.md) · [日本語](user/USER_GUIDE.ja.md)
- [Platform support and limits](user/SUPPORT.md)
- [Installing with an AI agent](user/AGENT_INSTALL.md)
- [Core on a NAS](development/NAS.md)
- Outside the home: [繁體中文](user/OUTSIDE.zh-TW.md) · [English](user/OUTSIDE.md)

## Working on Galroon

- [Contributing](../CONTRIBUTING.md) and [what is in this repository](development/REPOSITORY.md)
- [Architecture](development/ARCHITECTURE.md)
- [Interface design](development/DESIGN.md)
- [API contract](development/API_CONTRACT.md)
- [The Windows test version](development/TEST_VERSION.md)
- [Plan for one Core and several clients](development/LAN_CORE_PLAN.md)

## How each part works

Written while the part was built, with the reasons and the evidence of that time.

- **Arriving and matching:** [intake](features/AUTOMATIC_INTAKE.md), [watching folders](features/WATCHING.md),
  [matching](features/MATCHING.md), [match history](features/MATCHING_HISTORY.md),
  [assistant suggestions](features/AI_SUGGESTIONS.md), [grouping files](features/MEMBERSHIP.md)
- **Files:** [filing](features/FILING.md), [getting files](features/ACQUISITION.md),
  [undo](features/UNDO.md), [activity](features/TIMELINE.md),
  [problems](features/ISSUES.md), [library care](features/LIBRARY_CARE.md)
- **Collection:** [library](features/LIBRARY.md), [lists](features/LISTS.md), [tags](features/TAG_MANAGEMENT.md),
  [preferences](features/PREFERENCES.md), [corrections](features/RELATIONSHIP_CORRECTIONS.md) and
  [overrides](features/RELATIONSHIP_OVERRIDES.md)
- **Accounts:** [VNDB](features/VNDB_SYNC.md), [Bangumi](features/BANGUMI.md)
- **Core:** [collections](features/COLLECTION_CONTEXT.md), [connection](features/CONNECTION.md),
  [access](features/ACCESS.md), [outside the home](features/REMOTE.md),
  [pairing](features/PAIRING.md), [backups](features/BACKUP_HISTORY.md),
  [updates](features/UPDATES.md), [logs](features/DIAGNOSTICS.md), [assistant server](features/MCP.md)
