# Node-RED Home Automation for Home Assistant

A Home Assistant custom integration for the
[Node-RED Home Automation](https://github.com/avantics-hq/node-red-home-automation)
nodes. The nodes own the automation and the device contracts; this integration
owns how they are presented and controlled in Home Assistant.

## Scope

Add each heating channel, hot water channel and theatre from **Settings →
Devices & services → Add integration → Node-RED Home Automation**. It needs
the nodes at 8.2.1 or later.

Every card below can be added and configured in the dashboard's visual editor:
its device pickers list only the Node-RED nodes' own devices, and it refuses
what the YAML would refuse. The YAML shown is what the editor writes.

### Heating and hot water: `custom:nrha-channel-card`

```yaml
type: custom:nrha-channel-card
device_id: <the channel's device>
```

- **Heating Boost asks for a temperature and a duration.** Choosing Boost on the
  thermostat control collects both and sends them in one request to the heating
  node, so a boost never runs at an inferred target. Hot water boosts for its
  receiver's fixed 60 minutes.
- **Every control shows as pending until the node answers it.** Mode, Target,
  Boost and End boost each send a fresh request ID, and the control stays
  pending until the node's Last request answers that ID: confirmed once the
  receiver has kept it, or failed or refused with the node's reason in the
  status line.
- **One override state.** The thermostat control shows whether the heating is
  following its schedule, held to a temporary target, boosted or in manual
  mode, with the target and the end time, as the heating node publishes it.
- **The receiver's schedule, read-only.** The header's schedule button swaps
  the gauge for the week the node read from the receiver: a day at a time, its
  changes listed once, with what is in force now and next. Edit it on the wall
  thermostat.

The actions behind it, for scripts and automations too, each take an optional
`request_id` (1 to 64 characters) that the channel's Last request sensor echoes
with the node's answer:

| Action | Fields |
|---|---|
| `node_red_home_automation.boost` | `device_id`, `minutes` (heating 1 to 360; hot water exactly 60), `temperature` (heating only, 5 to 32 °C in half degrees) |
| `node_red_home_automation.end_boost` | `device_id` |
| `node_red_home_automation.set_mode` | `device_id`, `mode` (`auto`, `heat` or `off`) |
| `node_red_home_automation.set_target` | `device_id`, `temperature` (heating only) |

### Summary: `custom:nrha-summary-card`

```yaml
type: custom:nrha-summary-card
tap_action:                                              # optional: Home Assistant's own actions
  action: navigate
  navigation_path: /dashboard-home/heating-and-hot-water
# hold_action, double_tap_action                         # optional, as for any card
# device_ids: [<heating device>, <hot water device>]    # optional; default: first heating, first hot water
# name: Heating & hot water                              # optional header text
# show_name: false                                       # optional: no header, two grid rows instead of three
```

One full-width, read-only line per channel for an overview dashboard: the same
status sentence as the channel card (unavailable, no recent report, no report
yet, hold, boost, schedule and its off period), the room temperature for
heating, and the cylinder and whether it's ready for hot water. It sends no
requests of its own. What a tap, hold or double tap does is the dashboard's
choice, with Home Assistant's `tap_action`, `hold_action` and
`double_tap_action`; with none set (the default) the card isn't clickable.

### Theatre: `custom:nrha-theatre-card`

```yaml
type: custom:nrha-theatre-card
device_id: <the theatre controller's device>
labels:              # optional: names for the node's screen and source ids
  playstation: PS5
  projector: Cinema
devices: details     # optional: device tiles behind a Devices button, 5 rows; default tiles, 8 rows
```

- **The activity and its devices.** The node's phase, the activity it reports
  (or is switching to), how long the switch took, and a tile per device
  (display, AVR, source, lighting, backlighting) from its health sensor.
- **Screen and Source choose one activity.** The card builds both rows from
  the activity profiles the node publishes (node 8.3.0 or later): each
  activity's display and source, as the Requested activity select's
  `activities` attribute. A profile redeploy changes the card with no edit.
  The node publishes ids, not names: screens `off`, `tv` and `projector` read
  as Off, TV and Projector, any other id is capitalised, and `labels` renames
  any of them. The card says what it can't show (an activity without a
  screen, two activities on one screen and source, an older node) instead of
  guessing. Source stays in place, disabled, while the screen is Off. The
  choice is outlined until the node reports it ready, then filled. Requests go
  through the node's own activity select.

These follow the node package's contracts rather than reconstructing node state
in Home Assistant.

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
