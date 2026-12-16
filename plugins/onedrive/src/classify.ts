/**
 * Classifier of the `onedrive` service: `(tool, args, resources) → slices`.
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7 ; docs/spec/vaubaan-gateway.md
 *            §10 ("a classification error is a security hole").
 * Handbook : docs/handbook/services/onedrive.md.
 *
 * Pure. The call is read once by `readDriveCall`; `d` is the drive ref. A ref the slice
 * grammar cannot carry is refused: written `[*]`, its slice would name no drive and reach the
 * root (`levelsOfSlice`), the Microsoft account, where nothing of this plugin sits.
 *
 *   list_folder     drive[d].folder[f].R
 *   search_files    drive[d].file[*].R
 *   read_file       drive[d].file[id].content.R
 *   upload_file     drive[d].file.W
 *   create_folder   drive[d].folder.W
 */

import {
  ANY_IDENT,
  identSegment,
  isSliceIdent,
  type ClassifyOutcome,
  type Resource,
  type Slice,
  type SliceSegment,
} from '@vaubaan/plugin-sdk';

import { readDriveCall } from './call.ts';
import { SERVICE_ID, TOOL } from './identity.ts';

const name = (value: string): SliceSegment => ({ kind: 'name', value });
const ident = (value: string | null): SliceSegment =>
  value === null ? ANY_IDENT : identSegment(value);

function slice(action: 'R' | 'W', path: readonly SliceSegment[]): Slice {
  return { service: SERVICE_ID, path, action };
}

/** Why a call on a drive whose ref no slice can carry is refused (discovery makes none). */
export function driveRefOutsideGrammar(ref: string): string {
  return `drive: '${ref}' cannot be named in a slice (letters, digits, '_', '.', '/', '~', '-'); the call is refused rather than decided on no drive.`;
}

export function classifyOneDrive(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): ClassifyOutcome {
  const read = readDriveCall(tool, args, resources);
  if ('denied' in read) return read;
  const { call } = read;
  if (!isSliceIdent(call.drive.ref)) return { denied: driveRefOutsideGrammar(call.drive.ref) };
  const root = [name('drive'), identSegment(call.drive.ref)];
  switch (call.tool) {
    case TOOL.listFolder:
      return { slices: [slice('R', [...root, name('folder'), ident(call.folder)])] };
    case TOOL.searchFiles:
      return { slices: [slice('R', [...root, name('file'), ANY_IDENT])] };
    case TOOL.readFile:
      return {
        slices: [slice('R', [...root, name('file'), ident(call.file), name('content')])],
      };
    case TOOL.uploadFile:
      return { slices: [slice('W', [...root, name('file')])] };
    case TOOL.createFolder:
      return { slices: [slice('W', [...root, name('folder')])] };
    default:
      return { denied: `unknown tool '${tool}'` };
  }
}
