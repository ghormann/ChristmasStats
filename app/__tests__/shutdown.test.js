const { EventEmitter } = require('events');

beforeEach(() => jest.resetModules());
afterEach(() => jest.restoreAllMocks());

describe('db.close', () => {
    it('waits for queued and running queries before ending the pool', async () => {
        // pg's pool.end() drops queries still waiting for a connection
        const pool = { waitingCount: 3, totalCount: 2, idleCount: 0, end: jest.fn().mockResolvedValue() };
        jest.doMock('pg', () => ({ Pool: jest.fn(() => pool) }));
        const closing = require('../lib/db').close();

        await new Promise(r => setTimeout(r, 80));
        expect(pool.end).not.toHaveBeenCalled();
        pool.waitingCount = 0; // nothing queued, but two still running
        await new Promise(r => setTimeout(r, 80));
        expect(pool.end).not.toHaveBeenCalled();
        pool.idleCount = 2;
        await closing;
        expect(pool.end).toHaveBeenCalledTimes(1);
    });
});

describe('mymqtt.stop', () => {
    it('resolves when MQTT was never started', async () => {
        jest.doMock('../lib/db.js', () => ({}));
        await require('../lib/mymqtt').stop();
    });

    it('stops the timers and disconnects cleanly', async () => {
        jest.doMock('../lib/db.js', () => ({}));
        const client = new EventEmitter();
        client.end = jest.fn((force, opts, cb) => cb());
        jest.doMock('mqtt', () => ({ connect: () => client }));
        const setI = jest.spyOn(global, 'setInterval');
        const setT = jest.spyOn(global, 'setTimeout');
        const clear = jest.spyOn(global, 'clearTimeout');
        const mymqtt = require('../lib/mymqtt');
        mymqtt.init({ host: 'h', port: 1 });
        const started = [...setI.mock.results, ...setT.mock.results].map(r => r.value);

        await mymqtt.stop();

        expect(started.length).toBe(6);
        started.forEach(t => expect(clear).toHaveBeenCalledWith(t));
        expect(client.end).toHaveBeenCalledWith(false, {}, expect.any(Function));
    });
});
