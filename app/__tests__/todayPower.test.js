const { EventEmitter } = require('events');

let client;
let mymqtt;

beforeEach(() => {
    jest.resetModules();
    jest.useFakeTimers();
    jest.doMock('../lib/db.js', () => ({ insertPower: jest.fn() }));
    client = new EventEmitter();
    client.publish = jest.fn();
    client.end = jest.fn((force, opts, cb) => cb());
    jest.doMock('mqtt', () => ({ connect: () => client }));
    mymqtt = require('../lib/mymqtt');
    mymqtt.init({ host: 'h', port: 1, pricePerKWH: 0.18 });
});

afterEach(async () => {
    await mymqtt.stop();
    jest.useRealTimers();
});

function reading(amps) {
    client.emit('message', '/christmas/power/Power1', Buffer.from(JSON.stringify([amps])));
}

function published() {
    jest.advanceTimersByTime(2000);
    const call = client.publish.mock.calls.filter(c => c[0] === '/christmas/todayPower').pop();
    return JSON.parse(call[1]);
}

describe('/christmas/todayPower', () => {
    it('weights each reading by the time since the previous one', () => {
        reading(20);
        for (let i = 0; i < 10; i++) {
            jest.setSystemTime(Date.now() + 1500);
            reading(20);
        }
        const p = published();
        // 20 amps for 15 seconds at 115 volts
        expect(p.hours * 3600).toBeCloseTo(15);
        expect(p.kwh * 3600000).toBeCloseTo(20 * 15 * 115);
        expect(p.dollars).toBeCloseTo(p.kwh * 0.18);
        expect(p.avgWatt).toBeCloseTo(2300);
        expect(p.cnt).toBe(11);
    });

    it('does not count an outage as usage', () => {
        reading(20);
        jest.setSystemTime(Date.now() + 3600 * 1000);
        reading(20);
        expect(published().hours * 3600).toBeCloseTo(5);
    });
});
