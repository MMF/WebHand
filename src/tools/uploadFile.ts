import { creationKind } from '../agent/creationGuard';
import { actionResult } from './actionResult';
import { defineTool } from './types';

export default defineTool({
  name: 'upload_file',
  description: 'Upload a file the user picks into a file input or drop zone.',
  schema: {
    type: 'object',
    properties: {
      ref: { type: 'integer' },
      file: { type: 'string', description: 'Which file the user should pick.' },
      reason: { type: 'string', description: 'Only to repeat a blocked upload: why again.' },
    },
    required: ['ref', 'file'],
  },
  async requiresApproval({ ref, file }, ctx) {
    const info = await ctx.act.info(ref);
    return { reason: 'upload', level: 'sensitive', summary: `Upload ${file} to ${info.role} "${info.name}"`, targetRef: ref, needsFile: { hint: file } };
  },
  async creation({ ref }, ctx) {
    const info = await ctx.act.info(ref).catch(() => null);
    return creationKind('upload_file', info);
  },
  async execute({ ref }, ctx) {
    const f = ctx.approvedFile;
    if (!f) return { ok: false, error: { code: 'UNKNOWN', message: 'No file was picked. Ask the user which file to upload.' } };
    const o = await ctx.act.setFiles(ref, [{ name: f.name, type: f.type, data: f.data }]);
    return actionResult(`Uploaded "${f.name}" (${Math.round(f.size / 1024)} KB).`, o);
  },
});
