import { z } from "zod";
import { globToRegExp } from "../kinds/glob.js";

export const DuplicationSettingsSchema = z
  .object({
    cloneMinNodes: z.number().int().positive().default(14),
    cloneMinFiles: z.number().int().min(3).default(3),
    cloneIgnoreIdentifiers: z.boolean().default(false),
    cloneIgnoreLiterals: z.boolean().default(false),
    clumpMinValues: z.number().int().min(3).default(3),
    clumpMinSites: z.number().int().min(3).default(3),
  })
  .strict();

export type DuplicationSettings = z.infer<typeof DuplicationSettingsSchema>;

const FilePatternSchema = z
  .string()
  .min(1)
  .refine((pattern) => {
    try {
      globToRegExp(pattern);
      return true;
    } catch {
      return false;
    }
  }, "invalid file glob");

export const TypeDuplicationSettingsSchema = z
  .object({
    minProperties: z.number().int().positive().default(3),
    discriminantKeys: z
      .array(z.string().min(1))
      .default(["kind", "type", "_tag", "tag", "status", "phase", "outcome", "event"]),
    generatedFilePatterns: z
      .array(FilePatternSchema)
      .default(["**/*.d.ts", "**/*.graphql.ts", "**/__generated__/**", "**/.next/**"]),
    testFilePatterns: z
      .array(FilePatternSchema)
      .default([
        "**/*.test.*",
        "**/*.spec.*",
        "**/*.fixture.*",
        "**/*.test-d.ts",
        "**/__fixtures__/**",
        "**/__tests__/**",
        "**/fixtures/**",
        "**/test-helpers/**",
        "**/fakes/**",
        "**/fake-*",
        "**/in-memory-*",
        "**/stub-*",
        "**/*test-worker.*",
        "**/*.stories.tsx",
        "**/mocks.*",
        "**/testing.*",
        "**/__mocks__/**",
        "**/test/**",
      ]),
  })
  .strict();

export const DuplicationReportSettingsSchema = DuplicationSettingsSchema.extend(
  TypeDuplicationSettingsSchema.shape,
);

export type DuplicationReportSettings = z.infer<typeof DuplicationReportSettingsSchema>;
export type TypeDuplicationSettings = z.infer<typeof TypeDuplicationSettingsSchema>;
