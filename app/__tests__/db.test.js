let db;
let mockQuery;

beforeEach(() => {
    jest.resetModules();
    mockQuery = jest.fn();
    jest.doMock('pg', () => ({
        Pool: jest.fn(() => ({ query: mockQuery })),
    }));
    db = require('../lib/db');
});

describe('connect', () => {
    it('runs SELECT 1 to verify connectivity', async () => {
        mockQuery.mockResolvedValue({ rows: [] });
        await db.connect();
        expect(mockQuery).toHaveBeenCalledWith('SELECT 1');
    });
});

describe('insertButton', () => {
    it('inserts with correct SQL and params', async () => {
        mockQuery.mockResolvedValue({ rows: [] });
        await db.insertButton('red');
        expect(mockQuery).toHaveBeenCalledWith(
            'INSERT INTO button (button) VALUES ($1)',
            ['red']
        );
    });
});

describe('insertEvent', () => {
    it('inserts with correct SQL and params', async () => {
        mockQuery.mockResolvedValue({ rows: [] });
        await db.insertEvent('planSong', 'Jingle_Bells');
        expect(mockQuery).toHaveBeenCalledWith(
            'INSERT INTO event (name, argument) VALUES ($1, $2)',
            ['planSong', 'Jingle_Bells']
        );
    });
});

describe('insertSensor', () => {
    it('inserts with correct SQL and params', async () => {
        mockQuery.mockResolvedValue({ rows: [] });
        await db.insertSensor('fpp2', 'tF', 72.5, 'temperature');
        expect(mockQuery).toHaveBeenCalledWith(
            'INSERT INTO sensor (device, sensor, value, label) VALUES ($1, $2, $3, $4)',
            ['fpp2', 'tF', 72.5, 'temperature']
        );
    });
});

describe('insertName', () => {
    it('inserts with correct SQL and params', async () => {
        mockQuery.mockResolvedValue({ rows: [] });
        await db.insertName('GREG', 'phone', 'Normal');
        expect(mockQuery).toHaveBeenCalledWith(
            'INSERT INTO name (name, source, name_type) VALUES ($1, $2, $3)',
            ['GREG', 'phone', 'Normal']
        );
    });
});

describe('insertVote', () => {
    it('inserts with correct SQL and params', async () => {
        mockQuery.mockResolvedValue({ rows: [] });
        await db.insertVote('Jingle_Bells', 'phone123');
        expect(mockQuery).toHaveBeenCalledWith(
            'INSERT INTO song_vote (playlist, source) VALUES ($1, $2)',
            ['Jingle_Bells', 'phone123']
        );
    });
});

describe('insertSnowmanVote', () => {
    it('inserts with correct SQL and params', async () => {
        mockQuery.mockResolvedValue({ rows: [] });
        await db.insertSnowmanVote('Frosty', 'phone123');
        expect(mockQuery).toHaveBeenCalledWith(
            'INSERT INTO snowman_vote (snowman, source) VALUES ($1, $2)',
            ['Frosty', 'phone123']
        );
    });
});

describe('insertPower', () => {
    it('inserts with correct SQL and spread params', async () => {
        mockQuery.mockResolvedValue({ rows: [] });
        const data = [1.1, 2.2, 3.3, 4.4, 5.5, 6.6, 7.7, 8.8, 9.9];
        await db.insertPower('Jingle_Bells', 1, 42.0, data);
        expect(mockQuery).toHaveBeenCalledWith(
            'INSERT INTO power (song, sensor, total, s1, s2, s3, s4, s5, s6, s7, s8, s9) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
            ['Jingle_Bells', 1, 42.0, ...data]
        );
    });
});

describe('getTopButtons', () => {
    it('returns mapped results', async () => {
        mockQuery.mockResolvedValue({ rows: [{ button: 'red', cnt: '5' }] });
        const result = await db.getTopButtons(60);
        expect(result).toEqual([{ button: 'red', cnt: '5' }]);
        expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining('button'), [60]);
    });
});

describe('getTopNames', () => {
    it('returns mapped results', async () => {
        mockQuery.mockResolvedValue({ rows: [{ name: 'GREG', cnt: '10' }] });
        const result = await db.getTopNames(60);
        expect(result).toEqual([{ name: 'GREG', cnt: '10' }]);
        expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining('name'), [60]);
    });
});

describe('getTopVotes', () => {
    it('returns mapped results', async () => {
        mockQuery.mockResolvedValue({ rows: [{ playlist: 'Jingle_Bells', cnt: '3' }] });
        const result = await db.getTopVotes(60);
        expect(result).toEqual([{ playlist: 'Jingle_Bells', cnt: '3' }]);
    });
});

describe('getTopSnowmenVotes', () => {
    it('returns mapped results', async () => {
        mockQuery.mockResolvedValue({ rows: [{ snowman: 'Frosty', cnt: '7' }] });
        const result = await db.getTopSnowmenVotes(60);
        expect(result).toEqual([{ snowman: 'Frosty', cnt: '7' }]);
    });
});

describe('getTotalPower', () => {
    it('returns computed power fields without dollars', async () => {
        mockQuery.mockResolvedValue({
            rows: [{ amp_seconds: 72000, seconds: 3600 }],
        });
        const result = await db.getTotalPower(60);
        // 20 amps for an hour at 115 volts
        expect(result).toEqual({ wattSeconds: 8280000, minutes: 60, kwh: 2.3, avgWatt: 2300 });
    });

    it('only covers whole minutes, so a partial one is not counted as 60 seconds', async () => {
        mockQuery.mockResolvedValue({ rows: [{ amp_seconds: null, seconds: 0 }] });
        await db.getTotalPower(60);
        const [sql, params] = mockQuery.mock.calls[0];
        expect(sql).toContain("ts >= date_trunc('minute', NOW()) - ($1 * INTERVAL '1 minute')");
        expect(sql).toContain("ts < date_trunc('minute', NOW())");
        expect(params).toEqual([60]);
    });

    it('returns null when no rows', async () => {
        mockQuery.mockResolvedValue({ rows: [{ amp_seconds: null, seconds: 0 }] });
        const result = await db.getTotalPower(60);
        expect(result).toBeNull();
    });
});

describe('getSongPower', () => {
    it('returns array with computed fields without dollars', async () => {
        mockQuery.mockResolvedValue({
            rows: [{ song: 'Jingle_Bells', amp_seconds: 5400, seconds: 180 }],
        });
        const result = await db.getSongPower(60);
        // 30 amps for 3 minutes at 115 volts
        expect(result).toEqual([
            { song: 'Jingle_Bells', wattSeconds: 621000, minutes: 3, kwh: 0.17, avgWatt: 3450 },
        ]);
    });
});

describe('getUniqueVoters', () => {
    it('returns array of time period voter counts', async () => {
        mockQuery.mockResolvedValue({ rows: [{ cnt: '5' }] });
        const result = await db.getUniqueVoters();
        expect(Array.isArray(result)).toBe(true);
        expect(result.length).toBeGreaterThan(0);
        expect(result[0]).toHaveProperty('label');
        expect(result[0]).toHaveProperty('cnt');
    });
});

describe('getUniquePhones', () => {
    it('returns array of time period phone counts', async () => {
        mockQuery.mockResolvedValue({ rows: [{ cnt: '3' }] });
        const result = await db.getUniquePhones();
        expect(Array.isArray(result)).toBe(true);
        expect(result[0]).toHaveProperty('label');
        expect(result[0]).toHaveProperty('cnt');
    });
});

describe('getUniqueVoters with season', () => {
    it('ends with a This season period covering the given minutes', async () => {
        mockQuery.mockResolvedValue({ rows: [{ cnt: 9 }] });
        const result = await db.getUniqueVoters(5000);
        expect(result[result.length - 1]).toEqual({ minutes: 5000, label: 'This season', cnt: 9 });
        expect(mockQuery).toHaveBeenLastCalledWith(expect.stringContaining('song_vote'), [5000]);
    });
});

describe('getUniquePhones with season', () => {
    it('ends with a This season period covering the given minutes', async () => {
        mockQuery.mockResolvedValue({ rows: [{ cnt: 4 }] });
        const result = await db.getUniquePhones(5000);
        expect(result[result.length - 1]).toEqual({ minutes: 5000, label: 'This season', cnt: 4 });
    });
});

describe('getSeasonTotals', () => {
    it('maps the totals row', async () => {
        mockQuery.mockResolvedValue({
            rows: [{ show_hours: 12.5, songs_played: 240, names_shown: 31, song_votes: 80, snowman_votes: 20 }],
        });
        const result = await db.getSeasonTotals(5000);
        expect(result).toEqual({ showHours: 12.5, songsPlayed: 240, namesShown: 31, songVotes: 80, snowmanVotes: 20 });
        expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining('planSong'), [5000]);
    });
});

describe('getPowerToday', () => {
    it('returns today power summary', async () => {
        mockQuery.mockResolvedValue({
            rows: [{ cnt: 100, amp_seconds: 2090, seconds: 104.5 }],
        });
        const result = await db.getPowerToday();
        expect(result).toEqual({ ampSeconds: 2090, seconds: 104.5, cnt: 100 });
    });

    it('starts the day at 1:00 AM Eastern', async () => {
        mockQuery.mockResolvedValue({ rows: [{ cnt: 0, amp_seconds: 0, seconds: 0 }] });
        await db.getPowerToday();
        const sql = mockQuery.mock.calls[0][0];
        expect(sql).toContain("America/New_York");
        expect(sql).toContain("INTERVAL '1 hour'");
        expect(sql).not.toContain('CURRENT_DATE');
    });
});

describe('insertNameQueue', () => {
    it('inserts with correct SQL and params', async () => {
        mockQuery.mockResolvedValue({ rows: [] });
        await db.insertNameQueue(4, 1, 13, 'READY');
        expect(mockQuery).toHaveBeenCalledWith(
            'INSERT INTO name_queue (normal_cnt, low_cnt, ready_cnt, status) VALUES ($1, $2, $3, $4)',
            [4, 1, 13, 'READY']
        );
    });
});

describe('insertNameEstimate', () => {
    it('inserts with correct SQL and params', async () => {
        mockQuery.mockResolvedValue({ rows: [] });
        await db.insertNameEstimate(180, 'in about 3 minutes');
        expect(mockQuery).toHaveBeenCalledWith(
            'INSERT INTO name_estimate (estimated_seconds, message) VALUES ($1, $2)',
            [180, 'in about 3 minutes']
        );
    });
});

describe('insertSmsReceived', () => {
    it('inserts with correct SQL and params', async () => {
        mockQuery.mockResolvedValue({ rows: [] });
        await db.insertSmsReceived({
            ts: 1734300000.5,
            from: '+15131234567',
            text: 'Doug and Zxqv',
            name: 'DOUG',
            result: 'approved',
            quoted_seconds: 240,
            city: 'CINCINNATI',
            state: 'OH',
            zip: '45202',
            country: 'US',
        });
        expect(mockQuery).toHaveBeenCalledWith(
            'INSERT INTO sms_received (ts, phone, body, name, result, quoted_seconds, city, state, zip, country) VALUES (to_timestamp($1), $2, $3, $4, $5, $6, $7, $8, $9, $10)',
            [1734300000.5, '+15131234567', 'Doug and Zxqv', 'DOUG', 'approved', 240, 'CINCINNATI', 'OH', '45202', 'US']
        );
    });

    it('stores null for missing optional fields', async () => {
        mockQuery.mockResolvedValue({ rows: [] });
        await db.insertSmsReceived({ ts: 1, from: '+1', text: 'x', result: 'rejected' });
        expect(mockQuery.mock.calls[0][1]).toEqual([1, '+1', 'x', null, 'rejected', null, null, null, null, null]);
    });
});

describe('insertNameBatch', () => {
    it('inserts one row per name in a single query', async () => {
        mockQuery.mockResolvedValue({ rows: [] });
        await db.insertNameBatch(1734300600, [
            { name: 'DOUG', from: '+15131234567', ts: 1734300000.5 },
            { name: 'MARY', from: 'System', ts: 1734300599 },
        ]);
        expect(mockQuery).toHaveBeenCalledWith(
            'INSERT INTO name_batch (ts, name, source, submitted_ts) SELECT to_timestamp($1), n, s, to_timestamp(t) FROM unnest($2::text[], $3::text[], $4::float8[]) AS u(n, s, t)',
            [1734300600, ['DOUG', 'MARY'], ['+15131234567', 'System'], [1734300000.5, 1734300599]]
        );
    });

    it('does nothing for an empty batch', async () => {
        await db.insertNameBatch(1734300600, []);
        expect(mockQuery).not.toHaveBeenCalled();
    });
});

describe('insertWebsiteVisitors', () => {
    it('inserts with correct SQL and params', async () => {
        mockQuery.mockResolvedValue({ rows: [] });
        await db.insertWebsiteVisitors(42);
        expect(mockQuery).toHaveBeenCalledWith(
            'INSERT INTO website_visitors (connected) VALUES ($1)',
            [42]
        );
    });
});
