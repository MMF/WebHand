import { actionResult } from './actionResult';
import { defineTool } from './types';

export default defineTool({
  name: 'upload_file',
  description:
    'Upload a file into a file input or drop zone (by ref). The user picks the file in the side panel and approves: ' +
    'say which file you need in "file", e.g. "your CV as a PDF".',
  schema: {
    type: 'object',
    properties: {
      ref: { type: 'integer', description: 'The file input, its button, or the drop zone.' },
      file: { type: 'string', description: 'Which file the user should pick.' },
    },
    required: ['ref', 'file'],
  },
  async requiresApproval({ ref, file }, ctx) {
    const info = await ctx.act.info(ref);
    return { reason: 'upload', level: 'sensitive', summary: `Upload ${file} to ${info.role} "${info.name}"`, targetRef: ref, needsFile: { hint: file } };
  },
  async execute({ ref }, ctx) {
    const f = ctx.approvedFile;
    if (!f) return { ok: false, error: { code: 'UNKNOWN', message: 'No file was picked. Ask the user which file to upload.' } };
    const o = await ctx.act.setFiles(ref, [{ name: f.name, type: f.type, data: f.data }]);
    return actionResult(`Uploaded "${f.name}" (${Math.round(f.size / 1024)} KB).`, o);
  },
});
