// The theatre card: the shared frame plus its activity readout, target tiles and two choice rows.

import { BASE_STYLE } from "../styles.ts";

export const THEATRE_STYLE = `${BASE_STYLE}
.stage{display:flex;flex-direction:column;padding:6px 12px 8px}
.activity{flex:1;display:flex;flex-direction:column;justify-content:center;text-align:center}
.phase{font-size:14px;font-weight:600;height:20px;color:var(--nrha-muted)}
.phase.ok{color:var(--nrha-ok)}.phase.busy{color:var(--nrha-focus)}.phase.warn{color:color-mix(in srgb,var(--nrha-warn) 70%,var(--nrha-fg))}.phase.bad{color:var(--nrha-error)}
.label{font-size:32px;line-height:44px;height:44px;letter-spacing:-.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sub{font-size:13px;line-height:18px;height:18px;color:var(--nrha-muted);font-variant-numeric:tabular-nums}
.bar{height:4px;margin:6px 24px 0;border-radius:2px;overflow:hidden;visibility:hidden;background:var(--nrha-ctl)}
.bar.on{visibility:visible}.bar i{display:block;height:100%;background:var(--nrha-focus);transition:width .3s ease-out}
.tiles{flex:none;margin:0;display:grid;grid-template-columns:1fr 1fr;gap:6px;list-style:none;padding:0}
.tile{height:44px;min-width:0;border-radius:10px;background:var(--nrha-ctl);display:grid;grid-template-columns:auto 1fr;column-gap:8px;align-items:center;
  align-content:center;padding:0 10px;font-size:13px;line-height:17px}
.tile:last-child{grid-column:1/-1}
.tile .dot{grid-row:1/3}
.tile .what{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tile .how{min-width:0;font-size:12px;line-height:16px;color:var(--nrha-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.row{height:42px;display:grid;grid-template-columns:repeat(var(--n,3),1fr);background:var(--nrha-ctl);border-radius:12px;overflow:hidden}
.opt{border:0;background:none;color:var(--nrha-fg);display:flex;align-items:center;justify-content:center;gap:6px;min-width:0;font:inherit;font-size:13px;
  cursor:pointer;border-radius:11px;position:relative;white-space:nowrap}
.opt[aria-checked=true].settled{background:var(--nrha-ok);color:#fff}
.opt[aria-checked=true]:not(.settled){box-shadow:inset 0 0 0 2px var(--nrha-focus)}
.opt:disabled{opacity:.45;cursor:default}
.placeholder{display:grid;place-items:center;padding:24px;text-align:center;color:var(--nrha-muted);font-size:14px;line-height:20px}
`;
