export const gettext = text => text;

export class Extension {
    path = '/extension';
    metadata = {url: 'https://example.org/freon'};
    preferencesOpened = 0;

    getSettings() {
        return this.testSettings;
    }

    openPreferences() {
        this.preferencesOpened++;
    }
}
