// Card styles. Colours come from Home Assistant theme variables with fallbacks (R11).

/** What every card shares: theme variables, the five regions' frame, the header dot, the status line and focus. */
export const BASE_STYLE = `
:host{display:block;height:100%;
  --nrha-fg:var(--primary-text-color,#212121);--nrha-muted:var(--secondary-text-color,#727272);
  --nrha-bg:var(--ha-card-background,var(--card-background-color,#fff));--nrha-line:var(--divider-color,rgba(0,0,0,.12));
  --nrha-ctl:rgba(127,127,127,.14);--nrha-schedule:var(--state-climate-auto-color,#4caf50);
  --nrha-heat:var(--state-climate-heat-color,#ff8100);--nrha-boost:#e64a19;--nrha-off:var(--state-climate-off-color,#8a8a8a);
  --nrha-water:#2196f3;--nrha-ok:var(--success-color,#4caf50);--nrha-warn:var(--warning-color,#f9a825);--nrha-error:var(--error-color,#db4437);
  --nrha-focus:var(--primary-color,#03a9f4)}
*{box-sizing:border-box}
.card{height:100%;min-height:488px;display:flex;flex-direction:column;background:var(--nrha-bg);color:var(--nrha-fg);
  border-radius:var(--ha-card-border-radius,12px);border:var(--ha-card-border-width,1px) solid var(--ha-card-border-color,var(--nrha-line));
  box-shadow:var(--ha-card-box-shadow,none);overflow:hidden;font-family:var(--ha-font-family-body,Roboto,'Helvetica Neue',Arial,sans-serif)}
.header{flex:none;height:40px;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 14px}
.name{font-size:16px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.health{flex:none;width:24px;height:24px;display:grid;place-items:center;margin-left:auto}
.dot{width:10px;height:10px;border-radius:50%;background:var(--nrha-ok);flex:none}
.warn>.dot,.dot.warn{background:var(--nrha-warn)}.fail>.dot,.dot.fail{background:var(--nrha-error)}.dot.none{background:var(--nrha-off)}
.header.with-button{padding-right:4px}
.iconbtn{flex:none;width:40px;height:40px;border:0;border-radius:50%;background:none;color:var(--nrha-fg);display:grid;place-items:center;cursor:pointer;padding:0}
.iconbtn.open{background:var(--nrha-ctl)}.iconbtn:disabled{opacity:.38;cursor:default}
.stage{flex:1 0 262px;position:relative}
.status{flex:none;margin:0 12px 10px;height:44px;border-radius:10px;background:var(--nrha-ctl);padding:4px 10px;display:flex;align-items:center;gap:8px;font-size:13px;line-height:18px}
.status.warn{background:color-mix(in srgb,var(--nrha-warn) 22%,transparent)}
.status.fail{background:color-mix(in srgb,var(--nrha-error) 18%,transparent)}
.stext{flex:1;min-width:0;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.stext b{font-weight:600}
.controls{flex:none;padding:0 12px 12px;display:flex;flex-direction:column;gap:8px}
.icon{width:20px;height:20px;fill:currentColor;flex:none}
button:focus-visible,.chip:focus-visible{outline:2px solid var(--nrha-focus);outline-offset:2px}
.pending::before{content:"";position:absolute;right:10px;top:50%;width:14px;height:14px;margin-top:-7px;border-radius:50%;
  border:2px solid currentColor;border-right-color:transparent;animation:spin .8s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{transition:none!important;animation:none!important}}
`;

/** The heating and hot water channel card. */
export const STYLE = `${BASE_STYLE}
.sched .icon+.icon,.sched.open .icon:first-child{display:none}.sched.open .icon+.icon{display:block}
.sched-panel{position:absolute;inset:6px 12px;border-radius:12px;background:var(--nrha-ctl);padding:8px 6px;display:flex;flex-direction:column;gap:8px}
.sched-panel[hidden],.sched-panel [hidden]{display:none}
.slabel{display:flex;justify-content:space-between;gap:8px;padding:0 6px;white-space:nowrap}.sread{overflow:hidden;text-overflow:ellipsis}
.week{flex:1;min-height:0;display:flex;flex-direction:column;gap:8px}
.days{flex:none;height:40px;display:grid;grid-template-columns:repeat(7,1fr);background:var(--nrha-bg);border-radius:20px;overflow:hidden}
.day{border:0;background:none;color:var(--nrha-fg);font:inherit;font-size:13px;cursor:pointer;border-radius:20px;padding:0}
.day.today{font-weight:700}.day[aria-pressed=true]{background:var(--nrha-fg);color:var(--nrha-bg)}
.timeline{flex:none;position:relative;height:24px;margin:0 6px;border-radius:6px;background:var(--nrha-bg);border:1px solid var(--nrha-line);overflow:hidden}
.segs i{position:absolute;top:0;bottom:0}
.now{position:absolute;top:0;bottom:0;width:2px;margin-left:-1px;background:var(--nrha-fg)}
.ticks{flex:none;display:flex;justify-content:space-between;margin:-6px 6px 0;font-size:11px;color:var(--nrha-muted)}
.changes{flex:1;min-height:0;overflow-y:auto;list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px;font-size:14px;font-variant-numeric:tabular-nums}
.change{flex:none;display:flex;align-items:center;gap:10px;height:28px;padding:0 8px;border-radius:8px}
.change .t{width:44px;color:var(--nrha-muted)}.change .sw{width:10px;height:10px;border-radius:3px;flex:none}
.change.current{background:var(--nrha-bg);font-weight:600}.change .tag{margin-left:auto;font-size:12px;color:var(--nrha-muted);font-weight:400}
.snote{margin:auto;padding:0 12px;text-align:center;font-size:14px;line-height:20px;color:var(--nrha-muted)}
.gauge{position:absolute;left:50%;top:calc(50% - 131px);width:250px;height:250px;transform:translateX(-50%);touch-action:none}
.gauge svg{display:block;width:100%;height:100%;overflow:visible}
.track{fill:none;stroke:var(--nrha-ctl);stroke-width:18;stroke-linecap:round}
.value{fill:none;stroke-width:18;stroke-linecap:round;transition:stroke .18s ease-in-out}
.handle{fill:var(--nrha-bg);stroke-width:4;cursor:grab}.handle:focus{outline:none}
.handle-ring{fill:none;stroke:var(--nrha-focus);stroke-width:3;opacity:0}
.gauge:focus-within .handle-ring{opacity:1}
.hit{fill:none;stroke:transparent;stroke-width:44;pointer-events:stroke;cursor:pointer}
/* The readout hangs from a fixed line, so every channel's reading sits at one height however many lines follow it. */
.centre{position:absolute;top:calc(50% - 72px);left:0;right:0;display:flex;flex-direction:column;align-items:center;text-align:center;pointer-events:none}
.action{font-size:14px;font-weight:600;color:var(--nrha-muted);height:20px}
.action.on{color:var(--nrha-heat)}.action.boost{color:var(--nrha-boost)}
.big{font-size:68px;line-height:68px;height:68px;letter-spacing:-2px;font-variant-numeric:tabular-nums;font-weight:400}
.big .tail{display:inline-block;position:relative;letter-spacing:0;margin-left:2px}
.big .frac{font-size:30px}
.big .deg{position:absolute;right:0;top:5.5px;font-size:20px;line-height:20px;white-space:nowrap}
.sub{font-size:13px;color:var(--nrha-muted);height:18px;margin-top:4px;font-variant-numeric:tabular-nums}
.steps{position:absolute;top:calc(50% + 83px);left:50%;transform:translateX(-50%);display:flex;gap:24px}
.round{width:42px;height:42px;border-radius:50%;border:1px solid var(--nrha-line);background:none;color:var(--nrha-fg);font:inherit;font-size:24px;line-height:1;display:grid;place-items:center;cursor:pointer;padding:0}
.round:disabled{opacity:.38;cursor:default}
.readiness{position:absolute;top:calc(50% + 83px);left:12px;right:12px;height:42px;display:flex;align-items:center;justify-content:center;font-size:13px;color:var(--nrha-muted)}
.readiness.ready{color:var(--nrha-schedule);font-weight:600}
.picker{position:absolute;inset:6px 12px;border-radius:12px;background:var(--nrha-ctl);padding:10px 12px;display:flex;flex-direction:column;gap:8px}
.picker[hidden]{display:none}
.plabel{font-size:12px;color:var(--nrha-muted)}
.prow{display:flex;align-items:center;justify-content:space-between;gap:8px}
.pval{font-size:22px;font-variant-numeric:tabular-nums;min-width:96px;text-align:center}.pval.empty{font-size:15px;color:var(--nrha-muted)}
.chips{display:flex;gap:6px;flex-wrap:nowrap}
.chip{flex:1;min-width:0;height:40px;border-radius:20px;border:1px solid var(--nrha-line);background:var(--nrha-bg);color:var(--nrha-fg);font:inherit;font-size:13px;cursor:pointer;padding:0 4px;white-space:nowrap}
.chip[aria-checked=true]{background:var(--nrha-boost);border-color:var(--nrha-boost);color:#fff}
.pactions{display:flex;gap:8px;margin-top:auto}
.btn{flex:1;height:40px;border-radius:10px;font:inherit;font-size:14px;cursor:pointer;border:1px solid var(--nrha-line);background:none;color:var(--nrha-fg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:0 6px}
.btn.primary{background:var(--nrha-boost);border-color:var(--nrha-boost);color:#fff}.btn:disabled{opacity:.42;cursor:default}
.end{flex:none;height:28px;border-radius:14px;border:1px solid var(--nrha-line);background:var(--nrha-bg);color:var(--nrha-fg);font:inherit;font-size:12px;padding:0 10px;cursor:pointer;position:relative}
.end::after{content:"";position:absolute;inset:-6px -2px}
.end[hidden]{display:none}
.modes{height:42px;display:grid;grid-template-columns:repeat(3,1fr);background:var(--nrha-ctl);border-radius:12px;overflow:hidden}
.mode{border:0;background:none;color:var(--nrha-fg);display:flex;align-items:center;justify-content:center;gap:6px;font:inherit;font-size:13px;cursor:pointer;border-radius:11px;position:relative}
.mode[aria-checked=true]{color:#fff}.mode[aria-checked=true].schedule{background:var(--nrha-schedule)}
.mode[aria-checked=true].heat{background:var(--nrha-heat)}.mode[aria-checked=true].off{background:var(--nrha-off)}
.mode.underlying{box-shadow:inset 0 0 0 2px var(--nrha-schedule);color:var(--nrha-fg)}
.mode.underlying.heat{box-shadow:inset 0 0 0 2px var(--nrha-heat)}.mode.underlying.off{box-shadow:inset 0 0 0 2px var(--nrha-off)}
.mode:disabled,.act:disabled{opacity:.45;cursor:default}
.act{height:42px;border-radius:12px;border:0;background:var(--nrha-ctl);color:var(--nrha-fg);display:flex;align-items:center;justify-content:center;gap:8px;font:inherit;font-size:14px;cursor:pointer;font-variant-numeric:tabular-nums;position:relative}
.act.running{background:var(--nrha-boost);color:#fff}
`;
