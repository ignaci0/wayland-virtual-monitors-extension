/* config.js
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

// Minimal TOML-subset parser for vmon config files.
// Mirrors VmonConfig::ordered_layout_names(): layout_order first
// (existing layouts only), then remaining layouts alphabetically.

export function parseVmonConfig(text) {
    const layoutOrder = [];
    let defaultLayout = null;
    const layouts = Object.create(null);

    let currentLayout = null;
    let currentMonitor = null;
    let inLayoutOrder = false;

    const quotedStrings = value => {
        const found = [];
        const re = /"((?:[^"\\]|\\.)*)"/g;
        let m;
        while ((m = re.exec(value)) !== null)
            found.push(m[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\'));
        return found;
    };

    const ensureLayout = name => {
        if (!layouts[name])
            layouts[name] = {description: '', monitors: []};
        return layouts[name];
    };

    for (const rawLine of text.split('\n')) {
        const line = rawLine.trim();
        if (line === '' || line.startsWith('#'))
            continue;

        if (inLayoutOrder) {
            if (line.startsWith(']')) {
                inLayoutOrder = false;
                continue;
            }
            layoutOrder.push(...quotedStrings(line));
            continue;
        }

        if (!currentLayout && !currentMonitor) {
            const eq = line.indexOf('=');
            if (eq !== -1) {
                const key = line.slice(0, eq).trim();
                const value = line.slice(eq + 1).trim();

                if (key === 'layout_order') {
                    layoutOrder.push(...quotedStrings(value));
                    if (value.includes('[') && !value.includes(']'))
                        inLayoutOrder = true;
                    continue;
                }

                if (key === 'default_layout') {
                    const names = quotedStrings(value);
                    if (names.length > 0)
                        defaultLayout = names[0];
                    continue;
                }
            }
        }

        const monitorSection = line.match(
            /^\[\[layouts\.(?:"([^"]+)"|([^\s.\]]+))\.monitors\]\]$/);
        if (monitorSection) {
            const name = monitorSection[1] ?? monitorSection[2];
            currentLayout = ensureLayout(name);
            currentMonitor = {name: '', x: 0, y: 0, width: 0, height: 0};
            currentLayout.monitors.push(currentMonitor);
            continue;
        }

        const section = line.match(
            /^\[layouts\.(?:"([^"]+)"|([^\s.\]]+))\]\s*$/);
        if (section) {
            currentLayout = ensureLayout(section[1] ?? section[2]);
            currentMonitor = null;
            continue;
        }

        if (!line.startsWith('[')) {
            const eq = line.indexOf('=');
            if (eq === -1)
                continue;
            const key = line.slice(0, eq).trim();
            const rawValue = line.slice(eq + 1).trim();
            const strings = quotedStrings(rawValue);

            if (currentMonitor) {
                if (key === 'name' && strings.length > 0)
                    currentMonitor.name = strings[0];
                else if (['x', 'y', 'width', 'height'].includes(key)) {
                    const num = parseInt(rawValue, 10);
                    if (!Number.isNaN(num))
                        currentMonitor[key] = num;
                }
            } else if (currentLayout && key === 'description' &&
                strings.length > 0) {
                currentLayout.description = strings[0];
            }
        }
    }

    return {defaultLayout, layoutOrder, layouts};
}

// Same order as VmonConfig::ordered_layout_names(): layout_order
// first (deduped, only existing layouts), then remaining layouts
// alphabetically.
export function orderedLayoutNames(parsed) {
    const out = [];
    const seen = new Set();
    for (const name of parsed.layoutOrder) {
        if (parsed.layouts[name] && !seen.has(name)) {
            seen.add(name);
            out.push(name);
        }
    }
    for (const name of Object.keys(parsed.layouts).sort()) {
        if (!seen.has(name)) {
            seen.add(name);
            out.push(name);
        }
    }
    return out;
}
