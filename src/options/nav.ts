/** The side menu: groups of panes. Pane ids are the page's #hash, also used by links from the panel. */
export interface Pane {
  id: string;
  label: string;
  /** Shown under the pane's heading. */
  intro: string;
  /** SVG path data on a 20×20 grid, stroked. */
  icon: string;
}

export const GROUPS: { label: string; panes: Pane[] }[] = [
  {
    label: 'Model',
    panes: [
      { id: 'provider', label: 'Model server', intro: 'Where your model runs. WebHand has no server: requests go only to the provider you choose.', icon: 'M4 3.5h12v5H4zM4 11.5h12v5H4zM7 6h.01M7 14h.01' },
      { id: 'models', label: 'Models', intro: 'Which models to use, and how they generate.', icon: 'M10 2.5l6.5 3.75v7.5L10 17.5l-6.5-3.75v-7.5zM3.5 6.25L10 10l6.5-3.75M10 10v7.5' },
      { id: 'setup', label: 'Setup help', intro: 'Install a local model server and let WebHand connect to it.', icon: 'M10 17.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15zM7.8 7.8a2.2 2.2 0 1 1 3.2 2c-.7.4-1 .8-1 1.6M10 14h.01' },
    ],
  },
  {
    label: 'Agent',
    panes: [
      { id: 'agent', label: 'Behavior', intro: 'What the agent reads, how far it may go, and what you see on the page.', icon: 'M3 6h7M14 6h3M3 14h3M10 14h7M12 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 16a2 2 0 1 0 0-4 2 2 0 0 0 0 4z' },
      { id: 'sites', label: 'Site permissions', intro: 'What WebHand may do on each site. Changes here apply at once.', icon: 'M10 2.5l6 2.2v4.6c0 3.9-2.5 6.8-6 8.2-3.5-1.4-6-4.3-6-8.2V4.7zM7.3 9.8l2 2 3.4-3.6' },
      { id: 'developer', label: 'Advanced features', intro: 'Extra tools that are off until you turn them on.', icon: 'M6.5 6L2.5 10l4 4M13.5 6l4 4-4 4M11.5 4l-3 12' },
    ],
  },
  {
    label: 'Automation',
    panes: [
      { id: 'shortcuts', label: 'Shortcuts', intro: 'Prompts you run by typing / in the panel.', icon: 'M11 2.5L4.5 11.5H10l-1 6 6.5-9H10z' },
      { id: 'recordings', label: 'Recorded workflows', intro: 'Tasks you did yourself while recording, as a guide for the agent.', icon: 'M10 17.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15zM10 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z' },
      { id: 'schedules', label: 'Scheduled tasks', intro: 'Prompts that run by themselves in a background tab.', icon: 'M3.5 5h13v11.5h-13zM3.5 8.5h13M7 3v3M13 3v3M10 10.5v2.2l1.6 1' },
    ],
  },
  {
    label: 'Privacy',
    panes: [{ id: 'data', label: 'Your data', intro: 'Chats, recordings, shortcuts and schedules are stored only in this browser profile.', icon: 'M10 7.5c3.6 0 6-1.1 6-2.5s-2.4-2.5-6-2.5S4 3.6 4 5s2.4 2.5 6 2.5zM4 5v10c0 1.4 2.4 2.5 6 2.5s6-1.1 6-2.5V5M4 10c0 1.4 2.4 2.5 6 2.5s6-1.1 6-2.5' }],
  },
];

export const PANES: Pane[] = GROUPS.flatMap((g) => g.panes);

/** The pane a #hash belongs to. "setup-cors" is a part of "setup". */
export function paneFor(hash: string): Pane {
  return PANES.find((p) => p.id === hash) ?? PANES.find((p) => hash.startsWith(`${p.id}-`)) ?? (PANES[0] as Pane);
}
