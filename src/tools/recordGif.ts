import { defineTool } from './types';

export default defineTool({
  name: 'record_gif',
  description:
    'Record your actions as an animated GIF for the user: "start" before the steps to show, "stop" at the end. Each action adds a frame before and after it. The GIF is offered to the user in the panel.',
  schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['start', 'stop'] },
      filename: { type: 'string', description: 'For stop, e.g. "checkout-flow.gif".' },
    },
    required: ['action'],
  },
  requiresApproval: false,
  async execute({ action, filename }, ctx) {
    if (action === 'start') {
      await ctx.gif.start();
      return { ok: true, content: 'Recording a GIF: every action from now on adds frames before and after it. Call record_gif with action "stop" when done.', summary: 'Started GIF recording.' };
    }
    const gif = await ctx.gif.stop(filename);
    if (!gif) return { ok: false, error: { code: 'UNKNOWN', message: 'No GIF recording is running (call record_gif with action "start" first), or nothing was recorded.' } };
    return {
      ok: true,
      content: `The GIF (${gif.frames} frames, ${Math.round(gif.bytes / 1024)} KB) is ready for the user to download from the panel as "${gif.name}".`,
      summary: `Recorded ${gif.name}: ${gif.frames} frames.`,
      file: { name: gif.name, dataUrl: gif.dataUrl },
    };
  },
});
