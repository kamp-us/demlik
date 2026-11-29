---
"@demlik/code-graph": minor
---

Add four report-only views for finding where one decision or one shape is spread across files, all combinable with `--clones` and `--clumps` and refused beside any gate flag. They need an accessible `tsconfig.json`.

- `--builders` lists named record types built inside functions in two or more files, split by discriminant. A literal that spreads a value of the owner's own type is an update, not a build. It leaves out port owners, all-optional patch shapes, component inputs, declared-content literals and composition roots.
- `--twins` lists record declarations with the same property shape in two or more files.
- `--branches` lists named types compared with a string literal or switched on in two or more files, with every site and the files outside the declaring file.
- `--spread [name]` ranks closed string-literal unions and enums by `addCost`, the number of files you touch to add a case, with each member's files and the files holding a complete table, switch or array.

`--duplication-config` now also sets `minProperties`, `discriminantKeys`, `testFilePatterns` and `generatedFilePatterns`.
