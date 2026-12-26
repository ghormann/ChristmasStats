const mqtt = require("mqtt");
const mqttPattern = require("mqtt-pattern");
const db = require("./db.js");
const { seasonStart, minutesSinceSeasonStart, showDayKey } = require("./season.js");
const { createRecorder } = require("./recorder.js");

var current_status = "Unknown";
var current_song = "Unknown";
var today_power = {
    ampSeconds: 0,
    seconds: 0,
    cnt: 0,
};

// Each reading counts for the time since the previous one, up to this limit
// so an outage is not counted as usage.
const MAX_READING_GAP_SECONDS = 5;
var last_power_ts = null;

var cache_yearPower = {
    when: 0,
    data: [],
};

var config = {};
var client = null;
var timers = [];

// nameQueue arrives every ~2s and name_estimate every ~1s; only keep rows
// that say something new, plus a heartbeat so flat periods are visible.
const nameQueueRecorder = createRecorder({ minIntervalMs: 0, heartbeatMs: 60000 });
const nameEstimateRecorder = createRecorder({ minIntervalMs: 15000, heartbeatMs: 60000 });

var handlers = [
    {
        topic: "/christmas/power/Power1",
        callback: async function (topic, message) {
            try {
                let data = JSON.parse(message.toString()); // should be array
                let sensor = 1;
                let total = 0.0;
                data.forEach(function (e) {
                    total += e;
                });

                let now = Date.now();
                let seconds = last_power_ts === null ? 0
                    : Math.min(Math.max((now - last_power_ts) / 1000, 0), MAX_READING_GAP_SECONDS);
                last_power_ts = now;
                today_power.ampSeconds += total * seconds;
                today_power.seconds += seconds;
                today_power.cnt += 1;
                db.insertPower(current_song, sensor, total, data);
            } catch (e) {
                console.log(e);
            }
        },
    },
    {
        topic: "/christmas/falcon/player/fpp2/playlist_details",
        callback: async function (topic, message) {
            try {
                let data = JSON.parse(message.toString());
                current_status = data.status;
                current_song = current_status;

                if ("activePlaylists" in data) {
                    data.activePlaylists.forEach(function (e) {
                        current_song = e.name;
                    });
                }
            } catch (e) {
                console.log(e);
            }
        },
    },
    {
        topic: "/christmas/falcon/player/fpp2/playlist/name/status",
        callback: async function (topic, message) {
            try {
                name = message.toString();
                if (name && name.length > 0) {
                    await db.insertEvent("planSong", name);
                }
            } catch (e) {
                console.log(e);
            }
        },
    },
    {
        topic: "/christmas/personsName",
        callback: function (topic, message) {
            data = JSON.parse(message.toString());
            name = message.toString();
            insertName(data.name, data.from, "Normal");
        },
    },
    {
        topic: "/christmas/personsNameFront",
        callback: function (topic, message) {
            data = JSON.parse(message.toString());
            name = message.toString();
            insertName(data.name, data.from, "Front");
        },
    },
    {
        topic: "/christmas/personsNameLow",
        callback: function (topic, message) {
            data = JSON.parse(message.toString());
            name = message.toString();
            insertName(data.name, data.from, "Low");
        },
    },
    {
        topic: "/christmas/vote/add",
        callback: async function (topic, message) {
            try {
                obj = JSON.parse(message.toString());
                console.log("Vote ", obj);
                await db.insertVote(obj.playlist, obj.source);
            } catch (e) {
                console.log(e);
            }
        },
    },
    {
        topic: "/christmas/snowmanvote/add",
        callback: async function (topic, message) {
            try {
                obj = JSON.parse(message.toString());
                console.log("Snowman Vote here:", obj);
                await db.insertSnowmanVote(obj.name, obj.source);
                console.log("Snowman done");
            } catch (e) {
                console.log(e);
            }
        },
    },
    {
        topic: "/christmas/FPPButton/+",
        callback: async function (topic) {
            let parts = topic.split("/");
            let color = parts[3];
            await db.insertButton(color);
        },
    },
    {
        topic: "/christmas/falcon/player/+/fppd_status",
        callback: async function (topic, message) {
            let data = JSON.parse(message.toString())
            let parts = topic.split("/");
            let device = parts[4];
            if ("sensors" in data) {
                for (const sensor of data.sensors) {
                    await db.insertSensor(device, sensor.label, sensor.value, sensor.valueType);
                }
            }
            if ("uptimeDays" in data) {
                await db.insertSensor(device, 'fpp uptime', data["uptimeDays"], 'Days');
            }
        },
    },
    {
        topic: "shelly/+/status/temperature:0",
        callback: async function (topic, message) {
            let data = JSON.parse(message.toString())
            let parts = topic.split("/");
            let device = parts[1];
            if ("tF" in data) {
                console.log('Temp: ', data.tF)
                await db.insertSensor(device, "tF", data.tF, "temperature");
            }
        },
    },
    {
        topic: "shelly/+/status/humidity:0",
        callback: async function (topic, message) {
            let data = JSON.parse(message.toString())
            let parts = topic.split("/");
            let device = parts[1];
            if ("rh" in data) {
                console.log('humidity: ', data.rh)
                await db.insertSensor(device, "rh", data.rh, "humidity");
            }
        },
    },
    {
        topic: "shelly/+/status/devicepower:0",
        callback: async function (topic, message) {
            let data = JSON.parse(message.toString())
            let parts = topic.split("/");
            let device = parts[1];
            if ("battery" in data) {
                console.log('Bat PCT: ', data.battery.percent)
                console.log('Bat Voltage: ', data.battery.V)
                await db.insertSensor(device, "Battery_Percentage", data.battery.percent, "Battery");
                await db.insertSensor(device, "Battery_Voltage", data.battery.V, "Voltage");
            }
        },
    },

    {
        topic: "car-counter/+",
        callback: async function (topic, message) {
            try {
                let data = JSON.parse(message.toString());
                let parts = topic.split("/");
                let camera = parts[1];
                await db.insertCarCount(camera, data.count, data.processing_seconds, data.status);
            } catch (e) {
                console.log(e);
            }
        },
    },
    {
        topic: "/christmas/nameAction",
        callback: async function (topic, message) {
            try {
                msg = message.toString();
                console.log("NameAction ", msg);
                await db.insertEvent("nameAction", msg);
            } catch (e) {
                console.log(e);
            }
        },
    },
    {
        topic: "/christmas/nameQueue",
        callback: async function (topic, message) {
            try {
                let data = JSON.parse(message.toString());
                let normal = (data.normal || []).length;
                let low = (data.low || []).length;
                let ready = (data.ready || []).length;
                let key = [normal, low, ready, data.status].join("|");
                if (nameQueueRecorder.shouldRecord(key)) {
                    await db.insertNameQueue(normal, low, ready, data.status);
                }
            } catch (e) {
                console.log(e);
            }
        },
    },
    {
        topic: "/christmas/scheduler/name_estimate",
        callback: async function (topic, message) {
            try {
                let data = JSON.parse(message.toString());
                let key = data.estimated_seconds + "|" + data.message;
                if (nameEstimateRecorder.shouldRecord(key)) {
                    await db.insertNameEstimate(data.estimated_seconds, data.message);
                }
            } catch (e) {
                console.log(e);
            }
        },
    },
    {
        topic: "/christmas/sms/received",
        callback: async function (topic, message) {
            try {
                let data = JSON.parse(message.toString());
                await db.insertSmsReceived(data);
            } catch (e) {
                console.log(e);
            }
        },
    },
    {
        topic: "/christmas/nameBatch",
        callback: async function (topic, message) {
            try {
                let data = JSON.parse(message.toString());
                await db.insertNameBatch(data.ts, data.names);
            } catch (e) {
                console.log(e);
            }
        },
    },
    {
        topic: "/christmas/vote/visitors",
        callback: async function (topic, message) {
            try {
                let data = JSON.parse(message.toString());
                await db.insertWebsiteVisitors(data.connected);
            } catch (e) {
                console.log(e);
            }
        },
    },
];

function publishTodayPower() {
    let topic = '/christmas/todayPower';
    let wattSeconds = 115 * today_power.ampSeconds;
    let hours = today_power.seconds / 3600;
    let kwh = wattSeconds / 3600000;
    let dollars = kwh * config.pricePerKWH;
    let cnt = today_power.cnt;
    let avgWatt = (kwh / hours) * 1000;
    let rc = { hours, avgWatt, kwh, dollars, cnt };
    client.publish(topic, JSON.stringify(rc), {}, function (err) {
        if (err) {
            console.log('Error publishing topic: ', topic);
            console.log(err);
        }
    });
}

async function getYearPower() {
    let now = new Date().getTime();
    let diff = now - cache_yearPower.when;

    // only refresh every 20 min
    if (diff > 1000 * 60 * 20) {
        console.log("Refreshing yearly power: ", diff);
        (cache_yearPower.data = await db.getTotalPower(minutesSinceSeasonStart())),
            (cache_yearPower.when = now);
    }
    return cache_yearPower.data;
}

function addDollars(powerResult, pricePerKWH) {
    if (!powerResult) return powerResult;
    return { ...powerResult, dollars: Math.round(powerResult.kwh * pricePerKWH * 100) / 100 };
}

function addSongDollars(songs, pricePerKWH) {
    return songs.map(s => ({ ...s, dollars: Math.round(s.kwh * pricePerKWH * 100) / 100 }));
}

async function publishResults() {
    let topic = "/christmas/vote/stats";
    let startTime = Date.now();

    try {
        const season = minutesSinceSeasonStart();
        rc = {
            songPower_1hr:        addSongDollars(await db.getSongPower(60), config.pricePerKWH),
            songPower_24hr:       addSongDollars(await db.getSongPower(1440), config.pricePerKWH),
            totalPower_1hr:       addDollars(await db.getTotalPower(60), config.pricePerKWH),
            totalPower_24hr:      addDollars(await db.getTotalPower(1440), config.pricePerKWH),
            totalPower_year:      addDollars(await getYearPower(), config.pricePerKWH),
            topNames_1hr:         await db.getTopNames(60),
            topNames_24hr:        await db.getTopNames(1440),
            topNames_year:        await db.getTopNames(season),
            topButton_1hr:        await db.getTopButtons(60),
            topButton_12hr:       await db.getTopButtons(720),
            topButton_24hr:       await db.getTopButtons(1440),
            topButton_year:       await db.getTopButtons(season),
            topSongs_15min:       await db.getTopVotes(15),
            topSongs_1hr:         await db.getTopVotes(60),
            topSongs_24hr:        await db.getTopVotes(1440),
            topSongs_year:        await db.getTopVotes(season),
            topSnowmen_1hr:       await db.getTopSnowmenVotes(60),
            topSnowmen_24hr:      await db.getTopSnowmenVotes(1440),
            topSnowmen_year:      await db.getTopSnowmenVotes(season),
            topPlayedSongs_1hr:   await db.getTopPlayedSongs(60),
            topPlayedSongs_24hr:  await db.getTopPlayedSongs(1440),
            topPlayedSongs_year:  await db.getTopPlayedSongs(season),
            maxCars_1hr:          await db.getMaxCars(60),
            maxCars_8hr:          await db.getMaxCars(480),
            maxCars_24hr:         await db.getMaxCars(1440),
            maxCars_year:         await db.getMaxCars(season),
            topVoters:            await db.getUniqueVoters(season),
            topPhones:            await db.getUniquePhones(season),
            seasonTotals:         { ...(await db.getSeasonTotals(season)), seasonStart: seasonStart() },
            uptime:               process.uptime(),
        };
        console.log(`Publishing ${topic} (${Date.now() - startTime}ms)`);
        client.publish(topic, JSON.stringify(rc), {}, function (err) {
            if (err) {
                console.log("Error publishing topic: ", topic);
                console.log(err);
            }
        });
    } catch (e) {
        console.log(e);
    }
}

async function insertName(name, source, type) {
    name = name.toUpperCase();
    console.log("inserting ", name, " ", type);
    try {
        await db.insertName(name, source, type);
    } catch (e) {
        console.log(e);
    }
}

var power_day = null;

async function refreshDailyPower() {
    let startTime = Date.now();
    try {
        power_day = showDayKey();
        today_power = await db.getPowerToday();
        console.log(`refreshDailyPower took ${Date.now() - startTime}ms`);
    } catch (e) {
        console.log(e);
    }
}

function init(cfg) {
    config = cfg;
    //let CA = [fs.readFileSync(config["ca_file"])];

    // Publish results on Startup and every 1 minute
    timers.push(setTimeout(publishResults, 5000));
    timers.push(setInterval(publishResults, 60000)); // every 1 minutes
    //setInterval(publishResults, 10000); // debug

    // Reload daily power on startup and every 240 minutes, and reset it
    // as soon as the show day rolls over at 1:00 AM Eastern.
    timers.push(setTimeout(refreshDailyPower, 5000));
    timers.push(setInterval(refreshDailyPower, 60000 * 240));
    timers.push(setInterval(function () {
        if (power_day !== null && showDayKey() !== power_day) {
            refreshDailyPower();
        }
    }, 60000));

    // Publish Daily power every 2 seconds
    timers.push(setInterval(publishTodayPower, 2000));

    let options = {
        host: config["host"],
        port: config["port"],
        username: config["username"],
        password: config["password"],
        //protocol: "mqtts",
        protocol: "mqtt",
        //ca: CA,
        clientId: process.env.MQTT_CLIENT_ID || "vote_" + Math.random().toString(16).substr(2, 8),
        //secureProtocol: "TLSv1_2_method",
        protocolId: "MQIsdp",
        protocolVersion: 3,
        // clean:false requires a stable clientId (set MQTT_CLIENT_ID) so the broker
        // can persist our subscriptions and queue QoS>0 messages across restarts.
        clean: false,
    };

    client = mqtt.connect(options);
    client.on("connect", function () {
        console.log("MQTT Connect");
        handlers.forEach(function (h) {
            client.subscribe(h.topic, { qos: 1 }, function (err) {
                if (err) {
                    console.log("Failed to subscribe to ", h.topic);
                }
            });
        });
    });

    client.on("message", function (topic, message) {
        let handled = false;
        handlers.forEach(function (h) {
            if (mqttPattern.matches(h.topic, topic)) {
                h.callback(topic, message);
                handled = true;
            }
        });
        if (!handled) {
            console.log("Warning: Unabled MQTT topic: ", topic);
        }
    });
}

// Disconnects without ending the broker session (clean: false), so QoS>0
// messages are queued for the next instance.
async function stop() {
    timers.forEach(t => clearTimeout(t)); // also clears intervals
    timers = [];
    if (client) {
        await new Promise(resolve => client.end(false, {}, resolve));
    }
}

module.exports.init = init;
module.exports.stop = stop;
