import type {
  ConnectorConformanceFinding,
  ConnectorConformanceSubject,
} from "./conformance-core.ts";
import {
  checkOriginalResolver,
  checkSampleBatches,
} from "./conformance-resolver.ts";
import { checkScheduledMove } from "./conformance-scheduled.ts";
import {
  checkIdentityReadBack,
  checkLocatorAndContact,
  checkSchemeDeclaration,
} from "./conformance-scheme.ts";
import {
  checkDeclaredVersions,
  checkPrefixLocators,
  checkSourceReadLocators,
} from "./conformance-versions.ts";

export async function connectorConformance<RecordFixture>(
  subject: ConnectorConformanceSubject<RecordFixture>,
): Promise<readonly ConnectorConformanceFinding[]> {
  const checks: readonly ((
    target: ConnectorConformanceSubject<RecordFixture>,
  ) => Promise<readonly ConnectorConformanceFinding[]>)[] = [
    checkSchemeDeclaration,
    checkLocatorAndContact,
    checkIdentityReadBack,
    checkSourceReadLocators,
    checkPrefixLocators,
    checkDeclaredVersions,
    checkOriginalResolver,
    checkSampleBatches,
    checkScheduledMove,
  ];
  const findings: ConnectorConformanceFinding[] = [];
  for (const runCheck of checks) {
    const checkFindings = await runCheck(subject);
    findings.push(...checkFindings);
  }
  return findings;
}
