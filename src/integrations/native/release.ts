import {readFileSync} from 'node:fs';

/** One reviewed release pin shared by setup, transport and runtime discovery. */
const pin=JSON.parse(readFileSync(new URL('../../../native-toolkit-release.json',import.meta.url),'utf8'));
if(!/^\d+\.\d+\.\d+(?:-rc\.\d+)?$/.test(pin.version)||!Number.isSafeInteger(pin.nativeProtocol)||pin.nativeProtocol<1||!/^[a-f0-9]{64}$/.test(pin.archiveSha256))
  throw Error('NATIVE_RELEASE_PIN_INVALID');
if (!/^[a-f0-9]{40}$/.test(pin.sourceBuild?.commit) || pin.sourceBuild.version !== pin.version + "+map-export-batch")
  throw Error("NATIVE_SOURCE_PIN_INVALID");
export const sourceBuild: Readonly<{commit:string;version:string}> = Object.freeze(pin.sourceBuild);
export const nativeRelease:Readonly<{version:string;nativeProtocol:number;archiveSha256:string}>=Object.freeze(pin);

export function verifyPackageIdentity(
  receipt: {sourceCommit?:string;version:string;nativeProtocol:number;archiveSha256?:string;executable:string},
  localBuild: boolean,
) {
  const expected = localBuild ? sourceBuild.version : nativeRelease.version;
  if (receipt.version !== expected || receipt.nativeProtocol !== nativeRelease.nativeProtocol)
    throw Error("NATIVE_RUNTIME_PROTOCOL_MISMATCH: install the complete pinned package");
  const valid = localBuild
    ? receipt.sourceCommit === sourceBuild.commit && receipt.executable === "SC2NativeMCP.exe"
    : receipt.archiveSha256 === nativeRelease.archiveSha256;
  if (!valid) throw Error("NATIVE_RUNTIME_PACKAGE_MISMATCH: install the complete pinned package");
}
