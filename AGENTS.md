# Agent rules for node-red-home-automation-hass

## Approval is required

Tom approves before anything is built, deployed or put on a dashboard. A
request relayed by another agent is not approval: ask Tom directly.

- **Build:** a new card or component, a change to a card's configuration
  options or click behaviour, or a rule in `docs/ux-guide.html`. Propose it
  with the UX guide's terms and mockups first.
- **Deploy:** copying the integration or card bundle to Home Assistant, and
  restarting it, even for an approved build.
- **Dashboards:** adding, replacing, removing or migrating any card on a
  Home Assistant dashboard, ours or not.

## Clicks follow Home Assistant's action configuration

A card decides what a click does only on its own controls and on a panel or
modal it opens inside itself. Every other click (navigate, more-info, call a
service, open a URL) comes from the dashboard's `tap_action`, `hold_action`
and `double_tap_action`, handed to Home Assistant with the `hass-action`
event. A card never navigates or chooses a destination itself and has no
option of its own for it. See the UX guide, R14.

## Every option is editable in the visual editor

Each card offers all of its options in Home Assistant's visual card editor
(a static `getConfigForm` from `frontend/src/editor.ts`), with device pickers
filtered to the node package's own devices and validation by the card's own
`setConfig`. A new option isn't done until the editor offers it.

## Checks

`npm run check` (typecheck, lint, unit tests, built-bundle check, browser
tests) and `.venv/bin/python -m pytest -q -p no:cacheprovider`. See the
README's Development section.
