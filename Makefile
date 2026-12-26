EXTENSION_DIR = extension
GETTEXT_DOMAIN = freon

# Identity of the build. The source holds the public one.
UUID_NAMESPACE = tiagosantosvdl.github.io
PACKAGE = gnome-shell-extension-freon-tiagosantosvdl
PROJECT_URL = https://github.com/tiagosantosvdl/gnome-shell-extension-freon
RELEASE_URL = $(PROJECT_URL)/releases/tag/
PACKAGE_FLAGS = --zip

UUID = freon@$(UUID_NAMESPACE)
INSTALL_PATH = $(HOME)/.local/share/gnome-shell/extensions/$(UUID)

.PHONY: all build install clean test lint lint-fix release _build

all: build
build: _build

install: _build
	mkdir -p $(INSTALL_PATH)
	cp -r _build/. $(INSTALL_PATH)/

# At most 1 GB per process and 5 minutes; tests/js_test.py has its own, shorter limit.
test:
	prlimit --data=1073741824 timeout --kill-after=10 300 python3 -B -m unittest discover -s tests -p '*test.py'

lint:
	npx eslint $(EXTENSION_DIR) tests eslint.config.js

lint-fix:
	npx eslint --fix $(EXTENSION_DIR) tests eslint.config.js

clean:
	rm -rf _build dist

# Build release payloads without installing into the running GNOME session.
# Translations are compiled from po/; the committed locale/ copies are not used.
_build:
	rm -rf _build
	mkdir -p _build
	cp $(EXTENSION_DIR)/metadata.json $(EXTENSION_DIR)/*.js $(EXTENSION_DIR)/stylesheet.css LICENSE NOTICE _build/
	cp -r $(EXTENSION_DIR)/icons $(EXTENSION_DIR)/schemas _build/
	sed -i 's|@tiagosantosvdl\.github\.io|@$(UUID_NAMESPACE)|' _build/metadata.json _build/panelSpacing.js
	sed -i 's|"url": "[^"]*"|"url": "$(PROJECT_URL)"|' _build/metadata.json
	glib-compile-schemas --strict _build/schemas
	set -e; for source in $(EXTENSION_DIR)/po/*.po; do \
		language=$$(basename "$$source" .po); \
		mkdir -p "_build/locale/$$language/LC_MESSAGES"; \
		msgfmt --check "$$source" -o "_build/locale/$$language/LC_MESSAGES/$(GETTEXT_DOMAIN).mo"; \
	done

release: _build
	python3 scripts/package-release.py --build-dir _build --uuid $(UUID) --package $(PACKAGE) \
		--url $(PROJECT_URL) --release-url $(RELEASE_URL) $(PACKAGE_FLAGS)

# Settings of a checkout that builds with another identity. Last, so that they win and
# `all` stays the default target.
-include .gitlab/internal.mk
