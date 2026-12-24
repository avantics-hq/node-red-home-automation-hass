# Node-RED Home Automation for Home Assistant

A Home Assistant custom integration for the
[Node-RED Home Automation](https://github.com/avantics-hq/node-red-home-automation)
nodes. The nodes own the automation and the device contracts; this integration
owns how they are presented and controlled in Home Assistant.

## Scope

The first controls are for the heating and hot-water nodes:

- **Heating Boost asks for a temperature and a duration.** Choosing Boost on the
  thermostat control collects both and sends them in one request to the heating
  node, so a boost never runs at an inferred target. Hot water stays
  duration-only, because its receiver target is fixed.
- **A boost shows as pending until the node answers it.** The card gives each
  heating boost a request ID (the `boost` action's optional `request_id`) and
  waits for the node's Last request to answer that ID: confirmed once the
  receiver has kept the temperature, or failed or refused with the node's
  reason in the status line. Hot water boosts carry no ID, because the node
  takes them as bare minutes.
- **One override state.** The thermostat control shows whether the heating is
  following its schedule, held to a temporary target, boosted or in manual
  mode, with the target and the end time, as the heating node publishes it.
- **The receiver's schedule, read-only.** The header's schedule button swaps
  the gauge for the week the node read from the receiver: a day at a time, its
  changes listed once, with what is in force now and next. Edit it on the wall
  thermostat.

Both depend on heating-contract changes in the node package; this repository
follows that contract rather than reconstructing node state in Home Assistant.

## UX guide

The cards follow the rules in [docs/ux-guide.html](docs/ux-guide.html): stable
layout, controls that never move when pressed, and truthful status. Open it
locally in a browser; it needs no build.

## Development

Both halves are typed and strictly checked. The card is TypeScript under
`frontend/src`, bundled by esbuild into the single file the integration serves,
`custom_components/node_red_home_automation/frontend/nrha-channel-card.js`.
That bundle is committed, because HACS installs the repository as committed,
and the checks fail if it differs from its source. The card has no runtime
dependencies; everything in `package.json` is build and test tooling, pinned.

Prerequisites: Node 24, Python 3.14 and a Chromium or Chrome binary for the
browser checks.

```bash
# Card: install, then typecheck, lint, unit tests, bundle check, browser checks
npm ci
npm run build                      # after any change under frontend/src
CHROME_PATH=/usr/sbin/chromium npm run check

# Integration: strict mypy and the Home Assistant tests
python3.14 -m venv .venv
.venv/bin/pip install --group test --group check
.venv/bin/mypy
.venv/bin/python -m pytest -q -p no:cacheprovider
```

The browser checks render the built card against a mock Home Assistant at
320 and 600 px and fail if any region moves between states, a region is empty,
a control is under 40 px, the boost picker or schedule panel overflows or lets
the gauge show through, a boost can be sent without its values, or a boost
stops showing as pending before the node answers its request ID. Screenshots of every state
go to `/tmp/nrha-card-shots` (set `NRHA_SHOTS` to change it). CI runs the same
commands on every push and pull request.

## Status

Not yet installable. The integration will be distributed as a HACS custom
repository once the first controls work against a released node package.

## Licence

MIT; see [LICENSE](LICENSE).
