"use strict";

// Bloodmoon (2026-12-17): useWeather was only added for updated installs (case 3), so new installs had none;
// serverTimeZone (version 4) is the clock "server" time uses: the Bloodmoon server's (UTC+2 with EU summer time).
const DefaultSettings = {
	"timeType": "local",
	"staticTime": "night",
	"updateTryDelay": 1800000,
	"delayAtSpawn": 3000,
	"transitionTime": 5,
	"useWeather": true,
	"serverTimeZone": "Europe/Athens"
}

module.exports = function MigrateSettings(from_ver, to_ver, settings) {
	if (from_ver === undefined) {
		// Migrate legacy config file
		return { ...DefaultSettings, ...settings };
	} else if (from_ver === null) {
		// No config file exists, use default settings
		return { ...DefaultSettings };
	} else {
		// Migrate from older version (using the new system) to latest one
		if (from_ver + 1 < to_ver) {
			// Recursively upgrade in one-version steps
			settings = MigrateSettings(from_ver, from_ver + 1, settings);
			return MigrateSettings(from_ver + 1, to_ver, settings);
		}

		// If we reach this point it's guaranteed that from_ver === to_ver - 1, so we can implement
		// a switch for each version step that upgrades to the next version. This enables us to
		// upgrade from any version to the latest version without additional effort!
		switch (to_ver) {
			case 2:
				settings.staticTime = "night";
				break;
			case 3:
				settings.useWeather = true;
				break;
			case 4:
				settings.serverTimeZone = DefaultSettings.serverTimeZone;
				break;
		}

		return settings;
	}
};