// mqtt-packet 9.x permanently caches a tiny buffer per distinct packet length,
// each pinning a whole block of Node's shared Buffer pool (64 KB in Node 24).
// Smaller blocks shrink that leak about 8x. Remove once mqtt uses mqtt-packet 10.
Buffer.poolSize = 8192;

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { runner } = require('node-pg-migrate');
const db = require('./lib/db');
const mymqtt = require('./lib/mymqtt');

async function runMigrations() {
    const { PGUSER, PGPASSWORD, PGHOST, PGPORT, PGDATABASE } = process.env;
    const databaseUrl = `postgres://${PGUSER}:${encodeURIComponent(PGPASSWORD)}@${PGHOST}:${PGPORT || 5432}/${PGDATABASE}`;
    await runner({
        databaseUrl,
        migrationsTable: 'pgmigrations',
        dir: path.resolve(__dirname, 'migrations'),
        direction: 'up',
        count: Infinity,
    });
}

const REQUIRED_CONFIG_FIELDS = ['host', 'port', 'username', 'password', 'pricePerKWH'];

function validateConfig(config) {
    const missing = REQUIRED_CONFIG_FIELDS.filter(f => !(f in config));
    if (missing.length > 0) {
        console.error(`Missing required config fields in greglights_config.json: ${missing.join(', ')}`);
        process.exit(1);
    }
}

// If memory grows, this shows where: heapUsed is JS objects, arrayBuffers is Buffers.
function logMemory() {
    const mb = Object.entries(process.memoryUsage())
        .map(([name, bytes]) => `${name}=${(bytes / 1024 / 1024).toFixed(1)}MB`);
    console.log(`Memory: ${mb.join(' ')}`);
}

const start = async () => {
    const configPath = path.resolve('greglights_config.json');
    console.log("reading config from ", configPath);
    const config = JSON.parse(fs.readFileSync('greglights_config.json', 'utf8'));
    validateConfig(config);

    console.log('Connecting to PostgreSQL...');
    await db.connect();

    console.log('Running migrations...');
    await runMigrations();

    console.log('Starting MQTT');
    mymqtt.init(config);

    logMemory();
    setInterval(logMemory, 60 * 60 * 1000); // every hour
};

// Without this, Node ignores SIGTERM as a container's PID 1. Kubernetes then waits
// 30s to kill the old pod, which fights the new one for the MQTT client ID.
const SHUTDOWN_TIMEOUT_MS = 20000; // must stay under the 30s Kubernetes grace period
let shuttingDown = false;

async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received, shutting down`);
    setTimeout(() => {
        console.error('Shutdown timed out, exiting with work unfinished');
        process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    try {
        await mymqtt.stop();
        await db.close(); // after MQTT, so everything received gets saved
        console.log('Shutdown complete');
        process.exit(0);
    } catch (err) {
        console.error('Shutdown failed:', err);
        process.exit(1);
    }
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

start().catch((err) => {
    console.error('Startup failed:', err);
    process.exit(1);
});
