/* extension.js
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 2 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {orderedLayoutNames, parseVmonConfig} from './config.js';

import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const REPO_URL = 'https://github.com/ignaci0/wayland-virtual-monitors';
const GUI_DESKTOP_ID = 'io.github.wayland_virtual_monitors.VmonGui.desktop';

// `vmonctl list` rows look like:
//   * Right 16:9           (2 monitors)  2 monitors
//     Single Monitor       (1 monitors)  1 monitors
// Names may contain spaces, so delimit on ` (N monitors)`.
const LIST_ROW_RE = /^(\*| ) (.+?) \((\d+) monitors\) +(.*)$/;
const ACTIVE_HEADER_RE = /^Active layout:\s*(.+?)\s*$/;

function isCancelled(error) {
    return error instanceof GLib.Error &&
        error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}

function reportError(message, error) {
    const text = `Wayland Virtual Monitors: ${message}`;
    if (error !== undefined)
        console.error(text, error);
    else
        console.error(text);
}

const Indicator = GObject.registerClass(
class Indicator extends PanelMenu.Button {
    _init(onMenuOpened) {
        super._init(0.0, _('Virtual Monitors'));

        this.add_child(new St.Icon({
            icon_name: 'video-display-symbolic',
            style_class: 'system-status-icon',
        }));

        this._menuOpenId = this.menu.connect(
            'open-state-changed', (_menu, open) => {
                if (open)
                    onMenuOpened();
            });
    }

    destroy() {
        if (this._menuOpenId) {
            this.menu.disconnect(this._menuOpenId);
            this._menuOpenId = 0;
        }
        super.destroy();
    }
});

export default class VirtualMonitorsExtension extends Extension {
    enable() {
        this._cancellable = new Gio.Cancellable();
        this._refreshing = false;
        this._pendingSwitch = false;
        this._layouts = [];
        this._activeLayout = null;

        this._settings = this.getSettings();
        this._settingsHandlers = [
            this._settings.connect('changed::vmonctl', () => this._refreshLayouts()),
            this._settings.connect('changed::socket', () => this._refreshLayouts()),
        ];

        this._indicator = new Indicator(() => this._onMenuOpened());
        Main.panel.addToStatusArea(this.uuid, this._indicator);

        this._rebuildMenu();
        this._refreshLayouts();
    }

    disable() {
        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }
        this._refreshing = false;
        this._pendingSwitch = false;

        if (this._settingsHandlers) {
            for (const id of this._settingsHandlers)
                this._settings.disconnect(id);
            this._settingsHandlers = null;
            this._settings = null;
        }

        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }

        this._layouts = [];
        this._activeLayout = null;
    }

    _onMenuOpened() {
        if (this._settings && this._settings.get_boolean('refresh-on-open'))
            this._refreshLayouts();
    }

    _vmonctlArgv(subcommand, ...args) {
        const bin = this._settings.get_string('vmonctl').trim() || 'vmonctl';
        const argv = [bin];
        const socket = this._settings.get_string('socket').trim();
        if (socket !== '')
            argv.push('--socket', socket);
        argv.push(subcommand, ...args);
        return argv;
    }

    _run(argv, cancellable) {
        return new Promise(resolve => {
            if (cancellable.is_cancelled()) {
                resolve({ok: false, cancelled: true, stdout: '', stderr: ''});
                return;
            }

            let proc;
            try {
                proc = new Gio.Subprocess({
                    argv,
                    flags: Gio.SubprocessFlags.STDOUT_PIPE |
                        Gio.SubprocessFlags.STDERR_PIPE,
                });
                proc.init(cancellable);
            } catch (e) {
                resolve({
                    ok: false,
                    cancelled: isCancelled(e) || cancellable.is_cancelled(),
                    stdout: '',
                    stderr: String(e),
                });
                return;
            }

            const cancelId = cancellable.connect(() => proc.force_exit());

            proc.communicate_utf8_async(null, cancellable, (p, res) => {
                cancellable.disconnect(cancelId);
                try {
                    const [, stdout, stderr] = p.communicate_utf8_finish(res);
                    resolve({
                        ok: p.get_successful(),
                        cancelled: cancellable.is_cancelled(),
                        stdout: stdout ?? '',
                        stderr: stderr ?? '',
                    });
                } catch (e) {
                    resolve({
                        ok: false,
                        cancelled: isCancelled(e) || cancellable.is_cancelled(),
                        stdout: '',
                        stderr: String(e),
                    });
                }
            });
        });
    }

    _readFileAsync(file, cancellable) {
        return new Promise((resolve, reject) => {
            file.load_contents_async(cancellable, (f, res) => {
                try {
                    const [ok, contents] = f.load_contents_finish(res);
                    resolve(ok ? new TextDecoder().decode(contents) : null);
                } catch (e) {
                    reject(e);
                }
            });
        });
    }

    // Prefer the per-user config over the system file, matching vmon-gui.
    async _loadConfig(cancellable) {
        const candidates = [
            GLib.build_filenamev([GLib.get_user_config_dir(), 'vmon', 'config.toml']),
            '/etc/vmon/config.toml',
        ];
        for (const path of candidates) {
            if (cancellable.is_cancelled())
                return null;

            const file = Gio.File.new_for_path(path);
            try {
                const text = await this._readFileAsync(file, cancellable);
                return text === null ? null : parseVmonConfig(text);
            } catch (e) {
                if (isCancelled(e))
                    return null;
                if (e instanceof GLib.Error &&
                    e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                    continue;
                reportError(`cannot read ${path}`, e);
                return null;
            }
        }
        return null;
    }

    async _refreshLayouts(preserveActiveName = null) {
        const cancellable = this._cancellable;
        if (!cancellable || cancellable.is_cancelled() || this._refreshing)
            return;
        this._refreshing = true;

        try {
            const parsed = await this._loadConfig(cancellable);
            if (cancellable.is_cancelled())
                return;

            const configLayouts = parsed
                ? orderedLayoutNames(parsed).map(name => ({
                    name,
                    monitorCount: parsed.layouts[name].monitors.length,
                    description: parsed.layouts[name].description,
                }))
                : [];

            // Query the presenter for the active layout and any profiles
            // not listed in the local config file.
            let daemonActive = null;
            const daemonRows = [];
            const {ok, cancelled, stdout, stderr} =
                await this._run(this._vmonctlArgv('list'), cancellable);
            if (cancelled || cancellable.is_cancelled())
                return;

            if (ok) {
                for (const line of stdout.split('\n')) {
                    const header = line.match(ACTIVE_HEADER_RE);
                    if (header) {
                        daemonActive = header[1];
                        continue;
                    }
                    const row = line.match(LIST_ROW_RE);
                    if (!row)
                        continue;
                    const name = row[2].trim();
                    daemonRows.push({
                        name,
                        monitorCount: parseInt(row[3], 10),
                        description: row[4],
                    });
                    if (row[1] === '*')
                        daemonActive = name;
                }
            } else {
                reportError(`vmonctl list failed: ${stderr.trim()}`);
            }

            const configNames = new Set(configLayouts.map(l => l.name));
            const merged = [
                ...configLayouts,
                ...daemonRows.filter(row => !configNames.has(row.name)),
            ];

            this._layouts = merged;
            if (daemonActive && merged.some(l => l.name === daemonActive))
                this._activeLayout = daemonActive;
            else if (preserveActiveName && merged.some(l => l.name === preserveActiveName))
                this._activeLayout = preserveActiveName;
            else if (parsed?.defaultLayout && merged.some(l => l.name === parsed.defaultLayout))
                this._activeLayout = parsed.defaultLayout;
            else
                this._activeLayout = null;
            this._rebuildMenu();
        } catch (e) {
            reportError('refresh failed', e);
            if (!cancellable.is_cancelled()) {
                this._layouts = [];
                this._activeLayout = null;
                this._rebuildMenu();
            }
        } finally {
            if (this._cancellable === cancellable)
                this._refreshing = false;
        }
    }

    _rebuildMenu() {
        if (!this._indicator)
            return;
        const menu = this._indicator.menu;
        menu.removeAll();

        if (this._layouts.length > 0) {
            const section = new PopupMenu.PopupMenuSection();
            for (const layout of this._layouts) {
                const item = new PopupMenu.PopupMenuItem(layout.name);
                item.setOrnament(
                    layout.name === this._activeLayout
                        ? PopupMenu.Ornament.CHECK
                        : PopupMenu.Ornament.NONE);
                item.connect('activate', () => this._switchLayout(layout.name));
                section.addMenuItem(item);
            }
            menu.addMenuItem(section);
            menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        } else {
            const unavailable = new PopupMenu.PopupMenuItem(
                _('Virtual Monitors unavailable'));
            unavailable.setSensitive(false);
            menu.addMenuItem(unavailable);

            const retry = new PopupMenu.PopupMenuItem(_('Refresh'));
            retry.connect('activate', () => this._refreshLayouts());
            menu.addMenuItem(retry);
            menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        }

        const openGui = new PopupMenu.PopupMenuItem(_('Open Virtual Monitors…'));
        openGui.connect('activate', () => this._openGui());
        menu.addMenuItem(openGui);

        const prefs = new PopupMenu.PopupMenuItem(_('Preferences'));
        prefs.connect('activate', () => this.openPreferences());
        menu.addMenuItem(prefs);

        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const repo = new PopupMenu.PopupMenuItem(_('GitHub Repository'));
        repo.connect('activate', () => this._openRepo());
        menu.addMenuItem(repo);
    }

    async _switchLayout(name) {
        const cancellable = this._cancellable;
        if (!cancellable || cancellable.is_cancelled() || this._pendingSwitch)
            return;
        this._pendingSwitch = true;

        try {
            let {ok, cancelled, stderr} = await this._run(
                this._vmonctlArgv('layout', name), cancellable);
            if (cancelled || cancellable.is_cancelled())
                return;

            if (!ok) {
                // If the presenter only loaded the system config, a user-defined
                // layout won't be known by name — apply its geometry directly.
                const parsed = await this._loadConfig(cancellable);
                if (cancellable.is_cancelled())
                    return;

                const profile = parsed?.layouts[name];
                if (profile && profile.monitors.length > 0 &&
                    profile.monitors.every(m => m.width > 0 && m.height > 0)) {
                    const specs = profile.monitors.map(m =>
                        `${m.name}=${m.width}x${m.height}+${m.x}+${m.y}`);
                    ({ok, cancelled, stderr} = await this._run(
                        this._vmonctlArgv('apply', ...specs), cancellable));
                    if (cancelled || cancellable.is_cancelled())
                        return;
                }
            }

            if (ok) {
                this._activeLayout = name;
                this._rebuildMenu();
                await this._refreshLayouts(name);
            } else {
                reportError(`switching to '${name}' failed: ${stderr.trim()}`);
                Main.notify(_('Failed to switch to “%s”').format(name));
            }
        } finally {
            if (this._cancellable === cancellable)
                this._pendingSwitch = false;
        }
    }

    _openGui() {
        const info = GioUnix.DesktopAppInfo.new(GUI_DESKTOP_ID);
        if (info) {
            try {
                info.launch([], null);
                return;
            } catch (e) {
                reportError('failed to launch desktop entry', e);
            }
        }

        // Fall back to the binary directly if the desktop entry is missing.
        try {
            const proc = new Gio.Subprocess({
                argv: ['vmon-gui'],
                flags: Gio.SubprocessFlags.NONE,
            });
            proc.init(null);
        } catch (e) {
            reportError('cannot launch vmon-gui', e);
            Main.notify(_('Virtual Monitors GUI is not installed'));
        }
    }

    _openRepo() {
        try {
            Gio.AppInfo.launch_default_for_uri(REPO_URL, null);
        } catch (e) {
            reportError('cannot open repository', e);
        }
    }
}
