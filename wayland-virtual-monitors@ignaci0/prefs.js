/* prefs.js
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

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const VmonPreferencesGroup = GObject.registerClass(
class VmonPreferencesGroup extends Adw.PreferencesGroup {
    constructor(settings) {
        super({
            title: _('Wayland Virtual Monitors'),
            description: _('Choose which vmonctl binary and presenter socket the panel menu uses. Leave Presenter socket empty for the vmonctl default.'),
        });

        this._settings = settings;
        this._handlers = [];

        this.add(this._createEntryRow('vmonctl', _('vmonctl command')));
        this.add(this._createEntryRow('socket', _('Presenter socket')));

        const refreshRow = new Adw.SwitchRow({
            title: _('Refresh layout list when the menu opens'),
            subtitle: _('Query vmonctl each time the panel menu is opened'),
        });
        settings.bind('refresh-on-open', refreshRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        this.add(refreshRow);

        this.connect('destroy', () => {
            for (const id of this._handlers)
                this._settings.disconnect(id);
            this._handlers = [];
        });
    }

    _createEntryRow(key, title) {
        const row = new Adw.EntryRow({
            title,
            text: this._settings.get_string(key),
            show_apply_button: true,
        });
        row.connect('apply', () => {
            this._settings.set_string(key, row.get_text());
        });
        this._handlers.push(
            this._settings.connect(`changed::${key}`, () => {
                const value = this._settings.get_string(key);
                if (row.get_text() !== value)
                    row.set_text(value);
            }));
        return row;
    }
});

export default class VirtualMonitorsPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const page = new Adw.PreferencesPage({
            title: _('General'),
        });
        page.add(new VmonPreferencesGroup(this.getSettings()));
        window.add(page);
    }
}
