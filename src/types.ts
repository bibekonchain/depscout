export type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';
export type Scope = 'prod' | 'dev';
export type Confidence = 'high' | 'medium' | 'low';
export type FixTier = 'auto' | 'review-soon' | 'investigate';
export type HygieneKind = 'deprecated' | 'abandoned' | 'unused' | 'phantom' | 'overrides' | 'none';
export const SEV_ORDER: Record<Severity, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1, UNKNOWN: 0 };

export interface Issue {
  kind: 'vuln' | 'deprecated' | 'abandoned';
  id: string; // CVE-…, GHSA-…, "deprecated", "abandoned"
  severity: Severity;
  summary: string;
  fixedVersions: string[];
  url?: string;
}

/** One flagged name@version (aggregated across every place it is installed). */
export interface Finding {
  key: string;
  name: string;
  version: string;
  scope: Scope;
  workspace?: string;
  nodeIds: string[];
  issues: Issue[];
  confidence: Confidence;
  /** Human-readable context, e.g. why a direct "abandoned" package is done rather than dead. */
  note?: string;
}

export type FixType = 'remove' | 'refresh' | 'upgrade' | 'override' | 'alternative' | 'manual';

export interface AlternativeCandidate {
  name: string;
  version: string;
  score: number;
  description?: string;
  monthlyDownloads?: number;
  lastPublish?: string;
  depCount?: number;
  depDepth?: number;
  breakdown: {
    relevance: number; downloads: number; recency: number; depth: number;
    maintainers: number; downloadRatio: number; similarity: number;
  };
}

export interface Recommendation {
  type: FixType;
  rank: number; // lower is better
  title: string;
  command: string;
  explanation: string;
  target?: string;
  overrideEntry?: { key: string; value: string };
  major?: boolean;
  /** Safe to run without review: remove, lockfile refresh, or an in-range upgrade. */
  safe?: boolean;
  tier?: FixTier;
  others: string[]; // other options considered
  alternatives?: AlternativeCandidate[];
}

export interface Resolution {
  name: string;
  version: string;
  scope: Scope;
  workspace?: string;
  issues: Issue[];
  path: string[];
  rootDep: string;
  rootKind: string;
  extraRoots: number;
  rootCount: number;
  confidence: Confidence;
  affectedFiles: string[];
  recommendation: Recommendation;
  tier: FixTier;
  note?: string;
}

export interface InstallScript { name: string; version: string; scope: Scope }

export interface UnusedDep { name: string; section: string; range: string; workspace?: string }
export interface PhantomDep {
  name: string;
  files: string[];
  fileCount: number;
  devOnly: boolean;
  installedVia: string[];
  installedVersion?: string;
  confidence: 'high' | 'low';
  command: string;
  workspace?: string;
}
export interface RedundantOverride { key: string; spec: string; status: 'redundant' | 'ineffective'; reason: string }

export interface ScopeStats {
  packages: number;
  flagged: number;
  vulns: Record<Severity, number>;
  deprecated: number;
  abandoned: number;
}

export type LockfileStatus = 'ok' | 'unreadable' | 'empty';
export type SupportLevel = 'stable' | 'experimental';
export interface LockfileDocumentInfo { index: number; importers: number; packages: number; snapshots: number; chosen?: boolean }

export interface AuditReport {
  meta: { project: string; generatedAt: string; tool: string; offline: boolean; packageManager: 'npm' | 'pnpm' | 'yarn'; warnings: string[]; filesScanned: number; dataComplete: boolean; lockfileStatus: LockfileStatus; lockfileDocuments?: LockfileDocumentInfo[]; supportLevel: SupportLevel; analyzedPackages: number; lockfilePackages?: number };
  score: { value: number | null; grade: string; breakdown: { label: string; penalty: number }[] };
  split: { prod: ScopeStats; dev: ScopeStats };
  /** Raw risk findings, before fix resolution/hiding. Used for CI predicates. */
  findings: Finding[];
  unused: UnusedDep[];
  phantom: PhantomDep[];
  installScripts: InstallScript[];
  redundantOverrides: RedundantOverride[];
  resolutions: Resolution[];
  overridesSnippet: Record<string, string>;
  triage: { auto: string[]; reviewSoon: string[]; investigate: string[] };
  commands: string[];
  needsReview: string[];
}
