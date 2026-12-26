// Icon paths, 24 × 24.

export const ICONS = {
  schedule: "M7 2h2v2h6V2h2v2h2a2 2 0 0 1 2 2v5.2a6 6 0 0 0-2-.2V9H5v10h5.7a6 6 0 0 0 1.1 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2V2Zm10 10a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm-.75 1.5v3.9l2.8 1.7.7-1.1-2-1.2v-3.3h-1.5Z",
  heat: "M12 2c1 4-3 5-3 9-1-1-2-3-2-4C4 9 3 12 3 15a9 9 0 0 0 18 0c0-5-4-9-9-13Zm0 18a4 4 0 0 1-4-4c0-2 1-3 3-5 0 2 3 3 3 5 0 1 0 1-1 2 2 0 2-2 2-2a4 4 0 0 1-3 4Z",
  water: "M12 2s-6 7-6 11a6 6 0 0 0 12 0c0-4-6-11-6-11Zm0 15a3 3 0 0 1-3-3h2a1 1 0 0 0 1 1v2Z",
  off: "M13 3h-2v9h2V3Zm4.8 2.2-1.4 1.4A7 7 0 1 1 7.6 6.6L6.2 5.2a9 9 0 1 0 11.6 0Z",
  boost: "M14 3c3-1 5-1 7 0 1 2 1 4 0 7-1 3-4 6-8 8l-7-7c2-4 5-7 8-8Zm2.5 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM5 12l-3 2v4l4-2 2 2-2 4h4l2-3-7-7Z",
  week: "M7 2h2v2h6V2h2v2h2a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2V2ZM5 9v10h14V9H5Zm2 2h4v2H7v-2Zm6 0h4v2h-4v-2Zm-6 4h4v2H7v-2Zm6 0h4v2h-4v-2Z",
  close: "m6.4 5 5.6 5.6L17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4 6.4 5Z",
  tv: "M3 5h18v12H3V5Zm2 2v8h14V7H5Zm3 12h8v2H8v-2Z",
  projector: "M2 8h20v9H2V8Zm2 2v5h10v-5H4Zm13 .5a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z",
  devices: "M4 4h7v7H4V4Zm2 2v3h3V6H6Zm7-2h7v7h-7V4Zm2 2v3h3V6h-3ZM4 13h7v7H4v-7Zm2 2v3h3v-3H6Zm7-2h7v7h-7v-7Zm2 2v3h3v-3h-3Z",
} as const;

export type IconName = keyof typeof ICONS;

export function svgIcon(name: IconName): string {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
}
