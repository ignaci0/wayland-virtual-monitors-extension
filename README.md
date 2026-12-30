# Wayland Virtual Monitors — GNOME Shell Extension

Top-panel indicator for [wayland-virtual-monitors](https://github.com/ignaci0/wayland-virtual-monitors):
switch virtual monitor layout profiles with a single click, in the same
order as the `vmon-gui` layout list, or open the GUI to manage them.

## Requirements

- GNOME Shell **51** (tested on 51.2; `shell-version` in `metadata.json`
  lists only versions actually tested — see below).
- `vmon-presenter` running and `vmonctl` on `PATH` (or set the
  **vmonctl command** in the extension preferences). The extension
  queries the presenter through `vmonctl list` and switches with
  `vmonctl layout <name>`; it never edits config files itself.

## Install

From a release zip:

```sh
gnome-extensions install wayland-virtual-monitors@ignaci0.shell-extension.zip --force
gnome-extensions enable wayland-virtual-monitors@ignaci0
```

From source:

```sh
make install   # packs and installs the zip
make enable
```

## Usage

- Click the display icon in the top panel.
- Click a layout name to switch to it immediately. The layout marked
  with a check is the active one.
- **Open Virtual Monitors…** launches `vmon-gui` (single-instance).
- **Preferences** sets the `vmonctl` command, presenter socket
  (empty = `vmonctl` default), and whether the list is refreshed
  whenever the menu opens.
- **GitHub Repository** opens
  <https://github.com/ignaci0/wayland-virtual-monitors>.

If the presenter is not running, the menu shows an unavailable state
with a Refresh action instead of stale layout data.

## Development

```sh
make pack     # build the zip
make install  # pack + install
make enable   # / make disable
```

Lint with [Shexli](https://gitlab.gnome.org/Infrastructure/extensions-web)
(the GNOME team's static analyzer):

```sh
python3 -m venv .shexli-venv
.shexli-venv/bin/python -m pip install \
    'git+https://gitlab.gnome.org/Infrastructure/extensions-web.git#subdirectory=shexli'
.shexli-venv/bin/shexli wayland-virtual-monitors@ignaci0.shell-extension.zip
```

The PyPI release (0.2.1) is stale: it hardcodes `major > 50` as a
future release and false-positives `EGO-M-004` on `shell-version:
["51"]`. The git build computes the latest stable major from the
release schedule and passes cleanly. Do not remove `51` to silence
the PyPI build.

Version compatibility: the code uses only ES-module / `PanelMenu.Button` /
`Gio.Subprocess` APIs available since GNOME 45, but only versions that
have been run and verified are added to `shell-version`. Run the
install/enable/switch checks on a version before listing it.

## License

GPL-2.0-or-later, matching the extension template license headers.
