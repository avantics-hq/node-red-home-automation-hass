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
- **One override state.** The thermostat control shows whether the heating is
  following its schedule, held to a temporary target, boosted or in manual
  mode, with the target and the end time, as the heating node publishes it.

Both depend on heating-contract changes in the node package; this repository
follows that contract rather than reconstructing node state in Home Assistant.

## UX guide

The cards follow the rules in [docs/ux-guide.html](docs/ux-guide.html): stable
layout, controls that never move when pressed, and truthful status. Open it
locally in a browser; it needs no build.

## Status

Not yet installable. The integration will be distributed as a HACS custom
repository once the first controls work against a released node package.

## Licence

MIT; see [LICENSE](LICENSE).
