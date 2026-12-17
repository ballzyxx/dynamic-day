"use strict";

const { DateTime } = require("luxon");

const aeroData = require("./data/aero.json");
const tz = require("./data/tz.json");

const allowedTimeType = ["local", "server", "static"];
const allowedDayPart = ["night", "night-weather", "morning", "morning-weather", "day", "day-weather", "evening", "evening-weather"];

// The helper NPC that "resets" the sky before a new one is sent. Not every game client has it (the Bloodmoon client
// does not), so it is only spawned when the client's own data has it.
const RESET_NPC = { huntingZoneId: 1023, templateId: 8005000, gameId: 696969696969n };

// Bloodmoon fixes (2026-12-17):
// - the reset NPC is spawned only if the client has it (queryData), never in the lobby or a loading screen;
// - a bad "staticTime" or delay in settings.json no longer throws in a timer (on the official Toolbox that is an error
//   box that stops the game);
// - "dn roll" always picks a different sky, and a forced change keeps the day part right;
// - "dn type" and "dn day" apply at once; the half-hour timer is never doubled;
// - "server" time uses settings.serverTimeZone (the Bloodmoon server's clock) before the publisher table;
// - new installs get useWeather like updated ones (it was missing from the defaults).
class DynamicDayTime {
	constructor(mod) {
		mod.game.initialize("me");

		let intervalRef = null;
		let lastAero = undefined;
		let lastDayPart = undefined;
		let resetNpc = null; // null: not asked yet, then true/false: the client has the reset NPC

		const num = (value, fallback, min, max) => {
			const n = Number(value);
			return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
		};

		const checkResetNpc = () => {
			if (resetNpc !== null) return;
			resetNpc = false;
			try {
				Promise.resolve(mod.queryData("/NpcData@huntingZoneId=?/Template@id=?/", [RESET_NPC.huntingZoneId, RESET_NPC.templateId], false, false))
					.then(result => { resetNpc = !!result; })
					.catch(() => { resetNpc = false; });
			} catch (_) {
				resetNpc = false;
			}
		};

		const canSend = () => mod.game.isIngame && !mod.game.isInLoadingScreen && mod.game.me && !mod.game.me.inDungeon;

		const sendAero = (aero, blendTime) => {
			mod.send("S_AERO", 1, {
				"enabled": true,
				"blendTime": blendTime,
				"aeroSet": aero
			});
		};

		const resetAero = () => {
			if (resetNpc !== true) return;
			mod.send("S_SPAWN_NPC", mod.majorPatchVersion >= 101 ? 12 : 11, {
				gameId: RESET_NPC.gameId,
				templateId: RESET_NPC.templateId,
				huntingZoneId: RESET_NPC.huntingZoneId,
				spawnScript: 105,
				visible: true
			});
			mod.send("S_DESPAWN_NPC", 3, {
				gameId: RESET_NPC.gameId,
				type: 1
			});
		};

		const applyAero = (aero, blendTime) => {
			if (!aero || !canSend()) return;
			try {
				resetAero();
				sendAero(aero, blendTime);
			} catch (e) {
				mod.error(e);
			}
		};

		const currentHour = () => {
			if (mod.settings.timeType === "server") {
				const zone = mod.settings.serverTimeZone || tz[mod.publisher];
				if (zone) {
					const time = DateTime.utc().setZone(zone);
					if (time.isValid) return time.hour;
				}
			}
			return DateTime.local().hour;
		};

		const getCurrentDayState = () => {
			if (mod.settings.timeType === "static" && allowedDayPart.includes(mod.settings.staticTime)) {
				return mod.settings.staticTime;
			}
			const hours = currentHour();
			const weather = mod.settings.useWeather ? "-weather" : "";
			if ((hours >= 23) || (hours <= 4)) return `night${weather}`;
			else if (hours <= 10) return `morning${weather}`;
			else if (hours <= 16) return `day${weather}`;
			return `evening${weather}`;
		};

		// a random sky of that day part, other than the current one when there is a choice
		const pickAero = dayPart => {
			const list = aeroData.enumAero[dayPart] || [];
			const choices = list.length > 1 ? list.filter(aero => aero !== lastAero) : list;
			return choices.length ? choices[Math.floor(Math.random() * choices.length)] : undefined;
		};

		const generateAero = (force = false) => {
			const newDayPart = getCurrentDayState();

			if (!force && newDayPart === lastDayPart) return;

			const newAero = pickAero(newDayPart);
			if (!newAero) return;

			lastDayPart = newDayPart;
			lastAero = newAero;
			applyAero(newAero, num(mod.settings.transitionTime, 5, 0, 60));
		};

		const safe = fn => () => {
			try {
				fn();
			} catch (e) {
				mod.error(e);
			}
		};

		mod.hook("S_LOGIN", "event", () => {
			checkResetNpc();
			if (intervalRef) mod.clearInterval(intervalRef);
			intervalRef = mod.setInterval(safe(() => generateAero()), num(mod.settings.updateTryDelay, 1800000, 60000, 86400000));
		});

		mod.hook("S_RETURN_TO_LOBBY", "event", () => {
			if (intervalRef) mod.clearInterval(intervalRef);
			intervalRef = null;
		});

		mod.hook("S_SPAWN_ME", "event", () => {
			mod.setTimeout(safe(() => {
				if (lastAero === undefined)
					generateAero();
				else
					applyAero(lastAero, 1);
			}), num(mod.settings.delayAtSpawn, 3000, 0, 60000));
		});

		mod.command.add("dn", {
			"type": (type) => {
				if (!allowedTimeType.includes(type)) {
					mod.command.message("Invalid time type parameter! Use local, server or static.");
					return;
				}
				mod.settings.timeType = type;
				mod.command.message(`Time type changed to "${mod.settings.timeType}"`);
				generateAero();
			},
			"day": (daypart) => {
				if (mod.settings.timeType !== "static") {
					mod.command.message("You can't manually change current status - time type is not static");
					return;
				}

				if (!allowedDayPart.includes(daypart)) {
					mod.command.message(`Invalid day type parameter! Use ${allowedDayPart.join(", ")}.`);
					return;
				}

				mod.settings.staticTime = daypart;
				mod.command.message(`Day part changed to "${daypart}"`);
				generateAero(true);
			},
			"weather": () => {
				mod.settings.useWeather = !mod.settings.useWeather;
				mod.command.message(`Apply weather: ${mod.settings.useWeather}`);
			},
			"roll": () => {
				mod.command.message(mod.game.me && mod.game.me.inDungeon ?
					"Picking a different sky; it shows when you leave the dungeon" :
					"Applying different aero based on day time");
				generateAero(true);
			},
			"$default": () => {
				mod.command.message("Commands: dn type <local|server|static>, dn day <day part>, dn roll, dn weather");
			}
		});
	}
}

module.exports = DynamicDayTime;
