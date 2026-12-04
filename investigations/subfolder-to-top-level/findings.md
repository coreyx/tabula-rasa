# Findings: A sub-folder can't be dropped back to the top level between folders

## Problem

In the Folders pane, dragging a sub-folder up or down onto the drop line between two top-level folders nests it inside the folder above the line instead of making it a top-level folder. The only way to get a sub-folder back to the top level is to drop it at the very bottom of the pane. A line between two top-level folders should put the folder at the top level. A folder should nest only when it is held over a folder (the row highlights), or when the line sits between or after the rows of a sub-folder list.

## Investigation

- Read the folder drop path: `positionFor` (`src/ui/dnd/types.ts:102`) splits a folder row into a top quarter (`before`), a middle half (`inside`) and a bottom quarter (`after`). A `before` or `after` drop goes to `resolveFolder` (`src/ui/dnd/resolve.ts:90`), which asks `projectFolder` (`resolve.ts:67`) where the folder lands. The same function sets how far the drop line is indented (`src/ui/dashboard/Shell.tsx:146`).
- `projectFolder` follows the flattened-tree pattern from the design (horizontal drag offset changes the nesting depth). It starts from the dragged folder's own depth, adds one level per 14 px moved sideways, and clamps the result to what the gap allows: no deeper than one below the row above, no shallower than the row below (`resolve.ts:78-80`).
- Ran `projectFolder` in a unit probe on the sample library (Work with sub-folder Sub, then Home and a new top-level folder Misc), dragging Sub with no sideways movement:

  | Drop line | Result |
  |---|---|
  | Between Home and Misc | Nested in Home (depth 1) |
  | Below Home, the last row | Nested in Home (depth 1) |
  | Between Home and Misc, moved 14 px left | Top level after Home (depth 0) |

## Root Cause(s)

1. **The projected depth starts from the dragged folder's own depth, not from the gap it is dropped in** (`src/ui/dnd/resolve.ts:80`). A sub-folder starts at depth 1. Between two top-level folders the gap allows depth 0 or 1, so with no sideways movement the folder keeps depth 1 and nests in the folder above the line. Getting depth 0 takes a deliberate move of about 14 px to the left, which nothing on screen suggests.
2. **The bottom of the pane works only because it is a different drop zone.** Dropping below the last folder hits the folder-root zone, which `resolveFolder` maps straight to the top level without any projection (`resolve.ts:93-95`).

```mermaid
flowchart LR
  A[Sub-folder, depth 1] --> B[Dropped on line between two top-level folders, no sideways move]
  B --> C["depth = own depth 1 + 0 indents"]
  C --> D["clamp to gap: 0..1 keeps 1"]
  D --> E[Nested in the folder above the line]
```

## Recommended Fix

Start the projection from the level of the gap instead of the dragged folder's own level: the level of the row above the line, or the level of the row below when that row is the first child of the row above, and the top level when there is no row above. A line between two top-level folders then means top level, and a line between or after the rows of a sub-folder list means that sub-folder list. Moving sideways still nests or un-nests from there. The one exception is the folder's own current spot, which keeps the folder's own level, so picking a folder up and dropping it back where it was still changes nothing. Add a browser test that drags a sub-folder onto the line between two top-level folders, and unit tests for the gap levels.
