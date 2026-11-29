import fs from "node:fs";
import path from "node:path";
import type * as ts from "../engine/tsgo.js";
import { findNearestTsConfig, type SourceUnit } from "../extract/project.js";

const realFiles = new Map<string, string>();
function realFile(fileName: string): string {
  const cached = realFiles.get(fileName);
  if (cached !== undefined) return cached;
  let resolved = fileName;
  try {
    resolved = fs.realpathSync(fileName);
  } catch {}
  realFiles.set(fileName, resolved);
  return resolved;
}

export function ownSource(node: ts.Node): boolean {
  const resolved = realFile(node.getSourceFile().fileName);
  return !resolved.endsWith(".d.ts") && !resolved.split(path.sep).includes("node_modules");
}

export function typeProjects(units: readonly SourceUnit[]): Map<string, SourceUnit[]> {
  const projects = new Map<string, SourceUnit[]>();
  const configByDirectory = new Map<string, string>();
  for (const unit of units) {
    const directory = path.dirname(unit.absolutePath);
    const config = configByDirectory.get(directory) ?? findNearestTsConfig(directory);
    if (config === null) {
      throw new Error(`no tsconfig found for type reports at ${directory}`);
    }
    configByDirectory.set(directory, config);
    const files = projects.get(config) ?? [];
    files.push(unit);
    projects.set(config, files);
  }
  return projects;
}
