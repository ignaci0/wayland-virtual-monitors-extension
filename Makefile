UUID := wayland-virtual-monitors@ignaci0
ZIP := $(UUID).shell-extension.zip

.PHONY: pack install enable disable uninstall clean

pack:
	gnome-extensions pack $(UUID) --force --extra-source=config.js -o .

install: pack
	gnome-extensions install $(ZIP) --force

enable:
	gnome-extensions enable $(UUID)

disable:
	gnome-extensions disable $(UUID)

uninstall:
	gnome-extensions uninstall $(UUID)

clean:
	rm -f $(ZIP)
