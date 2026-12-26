const { Pool } = require('pg');

const pool = new Pool(); // reads PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE from env

async function connect() {
    await pool.query('SELECT 1');
    console.log('Connected to PostgreSQL');
}

// pool.end() drops queries still waiting for a connection, so let them finish first.
async function close() {
    while (pool.waitingCount > 0 || pool.idleCount < pool.totalCount) {
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    await pool.end();
}

async function insertPower(song, sensor, total, data) {
    await pool.query(
        'INSERT INTO power (song, sensor, total, s1, s2, s3, s4, s5, s6, s7, s8, s9) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
        [song, sensor, total, ...data]
    );
}

async function insertSensor(device, sensor, value, label) {
    await pool.query(
        'INSERT INTO sensor (device, sensor, value, label) VALUES ($1, $2, $3, $4)',
        [device, sensor, value, label]
    );
}

async function insertName(name, source, type) {
    await pool.query(
        'INSERT INTO name (name, source, name_type) VALUES ($1, $2, $3)',
        [name, source, type]
    );
}

async function insertButton(button) {
    await pool.query(
        'INSERT INTO button (button) VALUES ($1)',
        [button]
    );
}

async function insertEvent(name, argument) {
    await pool.query(
        'INSERT INTO event (name, argument) VALUES ($1, $2)',
        [name, argument]
    );
}

async function insertSnowmanVote(name, source) {
    await pool.query(
        'INSERT INTO snowman_vote (snowman, source) VALUES ($1, $2)',
        [name, source]
    );
}

async function insertCarCount(camera, count, processing_seconds, status) {
    await pool.query(
        'INSERT INTO car_counting (camera, count, processing_seconds, status) VALUES ($1, $2, $3, $4)',
        [camera, count, processing_seconds, status]
    );
}

async function insertVote(playlist, source) {
    await pool.query(
        'INSERT INTO song_vote (playlist, source) VALUES ($1, $2)',
        [playlist, source]
    );
}

async function insertNameQueue(normal, low, ready, status) {
    await pool.query(
        'INSERT INTO name_queue (normal_cnt, low_cnt, ready_cnt, status) VALUES ($1, $2, $3, $4)',
        [normal, low, ready, status]
    );
}

async function insertNameEstimate(estimated_seconds, message) {
    await pool.query(
        'INSERT INTO name_estimate (estimated_seconds, message) VALUES ($1, $2)',
        [estimated_seconds, message]
    );
}

async function insertSmsReceived(sms) {
    await pool.query(
        'INSERT INTO sms_received (ts, phone, body, name, result, quoted_seconds, city, state, zip, country) VALUES (to_timestamp($1), $2, $3, $4, $5, $6, $7, $8, $9, $10)',
        [
            sms.ts, sms.from, sms.text, sms.name ?? null, sms.result,
            sms.quoted_seconds ?? null, sms.city ?? null, sms.state ?? null, sms.zip ?? null, sms.country ?? null,
        ]
    );
}

async function insertNameBatch(ts, names) {
    if (names.length === 0) return;
    await pool.query(
        'INSERT INTO name_batch (ts, name, source, submitted_ts) SELECT to_timestamp($1), n, s, to_timestamp(t) FROM unnest($2::text[], $3::text[], $4::float8[]) AS u(n, s, t)',
        [ts, names.map(n => n.name), names.map(n => n.from), names.map(n => n.ts)]
    );
}

async function insertWebsiteVisitors(connected) {
    await pool.query(
        'INSERT INTO website_visitors (connected) VALUES ($1)',
        [connected]
    );
}

async function getUniquePhones(seasonMinutes) {
    const periods = [
        { minutes: 15,     label: '15 min' },
        { minutes: 30,     label: '30 min' },
        { minutes: 60,     label: '1 hour' },
        { minutes: 120,    label: '2 hours' },
        { minutes: 240,    label: '4 hours' },
        { minutes: 1440,   label: '1 day' },
        { minutes: seasonMinutes, label: 'This season' },
    ];
    return Promise.all(periods.map(async (p) => {
        const { rows } = await pool.query(
            `SELECT COUNT(DISTINCT source)::int cnt FROM name WHERE ts > NOW() - ($1 * INTERVAL '1 minute')`,
            [p.minutes]
        );
        return { ...p, cnt: rows[0].cnt };
    }));
}

async function getTopNames(minutes) {
    const { rows } = await pool.query(
        `SELECT name, COUNT(1)::int cnt FROM name WHERE ts > NOW() - ($1 * INTERVAL '1 minute') GROUP BY name ORDER BY 2 DESC LIMIT 20`,
        [minutes]
    );
    return rows.map(r => ({ name: r.name, cnt: r.cnt }));
}

async function getTopButtons(minutes) {
    const { rows } = await pool.query(
        `SELECT button, COUNT(1)::int cnt FROM button WHERE ts > NOW() - ($1 * INTERVAL '1 minute') GROUP BY button ORDER BY 2 DESC LIMIT 20`,
        [minutes]
    );
    return rows.map(r => ({ button: r.button, cnt: r.cnt }));
}

// A show day runs from 1:00 AM Eastern to 1:00 AM the next day, so a show
// that runs past midnight stays in one day. The database is in UTC, so the
// boundary is computed in America/New_York explicitly (handles DST).
async function getPowerToday() {
    const { rows } = await pool.query(
        `SELECT COALESCE(SUM(cnt), 0)::int cnt,
                COALESCE(SUM(amps * seconds), 0)::float8 amp_seconds,
                COALESCE(SUM(seconds), 0)::float8 seconds
         FROM (
             SELECT AVG(total) amps, COUNT(1) cnt,
                    LEAST(60, EXTRACT(EPOCH FROM NOW() - time_bucket('1 minute', ts))) seconds
             FROM power
             WHERE ts > (date_trunc('day', (NOW() AT TIME ZONE 'America/New_York') - INTERVAL '1 hour')
                         + INTERVAL '1 hour') AT TIME ZONE 'America/New_York'
             GROUP BY time_bucket('1 minute', ts)
         ) per_minute`
    );
    const r = rows[0];
    return { ampSeconds: r.amp_seconds, seconds: r.seconds, cnt: r.cnt };
}

// Playlists that are real songs, not interstitials or test sequences.
const SONG_ONLY = `argument NOT IN ('TuneTo','off','Intro','Good_Night','TheHormanns')
         AND argument NOT LIKE 'Test%' AND argument NOT LIKE 'Internal%' AND argument NOT LIKE 'Midnight%'`;

async function getTopPlayedSongs(minutes) {
    const { rows } = await pool.query(
        `SELECT argument, COUNT(1)::int cnt FROM event WHERE name = 'planSong'
         AND ${SONG_ONLY}
         AND ts > NOW() - ($1 * INTERVAL '1 minute')
         GROUP BY argument ORDER BY 2 DESC LIMIT 20`,
        [minutes]
    );
    return rows.map(r => ({ name: r.argument, cnt: r.cnt }));
}

async function getUniqueVoters(seasonMinutes) {
    const periods = [
        { minutes: 15,     label: '15 min' },
        { minutes: 30,     label: '30 min' },
        { minutes: 60,     label: '1 hour' },
        { minutes: 120,    label: '2 hours' },
        { minutes: 240,    label: '4 hours' },
        { minutes: 1440,   label: '1 day' },
        { minutes: seasonMinutes, label: 'This season' },
    ];
    return Promise.all(periods.map(async (p) => {
        const { rows } = await pool.query(
            `SELECT COUNT(DISTINCT source)::int cnt FROM song_vote WHERE ts > NOW() - ($1 * INTERVAL '1 minute')`,
            [p.minutes]
        );
        return { ...p, cnt: rows[0].cnt };
    }));
}

// Readings arrive a little slower than once a second, so counting each one as
// a second under-reports usage. Instead, average each minute and count it as
// 60 seconds. Minutes with no readings (outages) count as nothing.
// Only whole minutes are included, so a partial one is never counted as 60s.
const WHOLE_MINUTES = `ts >= date_trunc('minute', NOW()) - ($1 * INTERVAL '1 minute')
               AND ts < date_trunc('minute', NOW())`;

function powerUsage(ampSeconds, seconds) {
    const wattSeconds = Math.round(115 * ampSeconds * 100) / 100;
    return {
        wattSeconds,
        minutes: Math.round((seconds / 60) * 100) / 100,
        kwh:     Math.round((wattSeconds / 3600000) * 100) / 100,
        avgWatt: Math.round((ampSeconds / seconds) * 115 * 100) / 100,
    };
}

async function getTotalPower(minutes) {
    const { rows } = await pool.query(
        `SELECT SUM(amps * 60)::float8 amp_seconds, (COUNT(1) * 60)::int seconds
         FROM (
             SELECT AVG(total) amps FROM power
             WHERE ${WHOLE_MINUTES}
             GROUP BY time_bucket('1 minute', ts)
         ) per_minute`,
        [minutes]
    );
    const r = rows[0];
    if (!r.amp_seconds) return null;
    return powerUsage(r.amp_seconds, r.seconds);
}

// A minute can span two songs, so each song gets its share of the 60 seconds
// based on its share of that minute's readings.
async function getSongPower(minutes) {
    const { rows } = await pool.query(
        `SELECT song, SUM(amps * 60 / minute_cnt)::float8 amp_seconds, SUM(cnt * 60 / minute_cnt)::float8 seconds
         FROM (
             SELECT song, SUM(total) amps, COUNT(1) cnt,
                    SUM(COUNT(1)) OVER (PARTITION BY time_bucket('1 minute', ts)) minute_cnt
             FROM power
             WHERE ${WHOLE_MINUTES}
             GROUP BY time_bucket('1 minute', ts), song
         ) per_minute
         WHERE song NOT LIKE 'Test%' AND song NOT LIKE 'Internal%' AND song NOT LIKE 'Midnight%'
         GROUP BY song ORDER BY 2 DESC`,
        [minutes]
    );
    return rows.map(r => ({ song: r.song, ...powerUsage(r.amp_seconds, r.seconds) }));
}

async function getTopVotes(minutes) {
    const { rows } = await pool.query(
        `SELECT playlist, COUNT(1)::int cnt FROM song_vote WHERE ts > NOW() - ($1 * INTERVAL '1 minute') GROUP BY playlist ORDER BY 2 DESC LIMIT 20`,
        [minutes]
    );
    return rows.map(r => ({ playlist: r.playlist, cnt: r.cnt }));
}

async function getMaxCars(minutes) {
    // Max per camera per minute avoids summing two cameras' peaks that
    // happened at different times; summing those per-minute maxes across
    // cameras, then taking the max over the window, gives the real peak
    // concurrent car count.
    const { rows } = await pool.query(
        `WITH camera_minute AS (
             SELECT camera, time_bucket('1 minute', ts) AS minute, MAX(count) AS max_count
             FROM car_counting
             WHERE ts > NOW() - ($1 * INTERVAL '1 minute')
             GROUP BY camera, minute
         ),
         minute_totals AS (
             SELECT minute, SUM(max_count)::int AS total_count
             FROM camera_minute
             GROUP BY minute
         )
         SELECT total_count, minute FROM minute_totals ORDER BY total_count DESC LIMIT 1`,
        [minutes]
    );
    if (rows.length === 0) return { maxCars: 0, at: null };
    return { maxCars: rows[0].total_count, at: rows[0].minute };
}

async function getTopSnowmenVotes(minutes) {
    const { rows } = await pool.query(
        `SELECT snowman, COUNT(1)::int cnt FROM snowman_vote WHERE ts > NOW() - ($1 * INTERVAL '1 minute') GROUP BY snowman ORDER BY 2 DESC LIMIT 20`,
        [minutes]
    );
    return rows.map(r => ({ snowman: r.snowman, cnt: r.cnt }));
}

async function getSeasonTotals(minutes) {
    // A segment runs until the next planSong; capping each at 20 minutes keeps
    // a gap in the events (FPP down, broker restart) from counting as show time.
    const { rows } = await pool.query(
        `WITH e AS (
             SELECT ts, argument, LEAD(ts) OVER (ORDER BY ts) AS next_ts
             FROM event
             WHERE name = 'planSong' AND ts > NOW() - ($1 * INTERVAL '1 minute')
         )
         SELECT
             (SELECT COALESCE(SUM(EXTRACT(EPOCH FROM LEAST(COALESCE(next_ts, NOW()) - ts, INTERVAL '20 minutes'))), 0)
                FROM e WHERE argument NOT IN ('Internal_off', 'off'))::float8 / 3600 AS show_hours,
             (SELECT COUNT(1) FROM e WHERE ${SONG_ONLY})::int AS songs_played,
             (SELECT COUNT(1) FROM name WHERE ts > NOW() - ($1 * INTERVAL '1 minute'))::int AS names_shown,
             (SELECT COUNT(1) FROM song_vote WHERE ts > NOW() - ($1 * INTERVAL '1 minute'))::int AS song_votes,
             (SELECT COUNT(1) FROM snowman_vote WHERE ts > NOW() - ($1 * INTERVAL '1 minute'))::int AS snowman_votes`,
        [minutes]
    );
    const r = rows[0];
    return {
        showHours: r.show_hours,
        songsPlayed: r.songs_played,
        namesShown: r.names_shown,
        songVotes: r.song_votes,
        snowmanVotes: r.snowman_votes,
    };
}

module.exports = {
    connect,
    close,
    insertName,
    insertSnowmanVote,
    getTopNames,
    getTopVotes,
    getUniqueVoters,
    getTopPlayedSongs,
    insertVote,
    insertEvent,
    insertPower,
    insertButton,
    getSongPower,
    getSeasonTotals,
    getTotalPower,
    getPowerToday,
    getTopSnowmenVotes,
    getTopButtons,
    getUniquePhones,
    insertSensor,
    insertCarCount,
    getMaxCars,
    insertNameQueue,
    insertNameEstimate,
    insertSmsReceived,
    insertNameBatch,
    insertWebsiteVisitors,
};
