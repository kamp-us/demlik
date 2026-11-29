#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import { cleanExit, defineProgram, exitWith, outputTo } from "./cli.js";
import {
  resolveCollapseSettings,
  resolveNodeKindRules,
  resolveThresholds,
  withEntryPresets,
} from "./config.js";
import { readDuplicationSettings } from "./duplication/report.js";
import { findRepoRoot } from "./extract/project.js";
import { decide, passesOf } from "./modes/decide.js";
import { runAnswer } from "./modes/run.js";
import type { Key, Opts } from "./modes/table.js";

defineProgram()
  .action((targetPath: string, opts: Opts, command: Command) => {
    const resolved = path.resolve(targetPath);

    let stat: fs.Stats;
    try {
      stat = fs.statSync(resolved);
    } catch {
      cleanExit(`no such path: ${resolved}`);
      return;
    }
    if (!stat.isDirectory()) {
      cleanExit(`${resolved} is not a directory`);
      return;
    }
    const rootAbsolute = fs.realpathSync(resolved);

    const thresholds = resolveThresholds(opts.thresholds, cleanExit);
    if (thresholds === null) return;
    const fileKindRules = resolveNodeKindRules(opts.nodeKinds, cleanExit);
    if (fileKindRules === null) return;
    const kindRules = withEntryPresets(fileKindRules, opts.entryPreset, cleanExit);
    if (kindRules === null) return;
    const collapseSettings = resolveCollapseSettings(opts.collapseConfig, cleanExit);
    if (collapseSettings === null) return;

    const given = new Set(
      (Object.keys(opts) as Key[]).filter((key) => command.getOptionValueSource(key) === "cli"),
    );
    const decision = decide(given);
    if (decision.kind === "refused") {
      cleanExit(decision.message);
      return;
    }
    const duplicationSettings = readDuplicationSettings(opts.duplicationConfig, cleanExit);
    if (duplicationSettings === null) return;

    const code = runAnswer(
      {
        opts,
        given,
        rootAbsolute,
        repoRoot: findRepoRoot(rootAbsolute),
        out: {
          emit: outputTo(opts.out),
          report: cleanExit,
          json: opts.json === true,
          pretty: opts.pretty === true,
        },
        thresholds,
        kindRules,
        collapseSettings,
        duplicationSettings,
        passes: passesOf(given),
      },
      decision,
    );
    if (typeof code === "number") exitWith(code);
    else void code.then(exitWith);
  })
  .parse();
