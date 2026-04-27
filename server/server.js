import express from 'express';
import { createServer } from 'node:http';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import fs from 'fs';
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { MapManager } from './map_manager.js';
import { PhysicsEngine } from './physics_engine.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootPath = join(__dirname, '..'); 

const app = express();
const server = createServer(app);
const io = new Server(server);

app.use((req, res, next) => {
    if (req.url.endsWith('.js') || req.url.endsWith('.mjs')) {
        res.setHeader('Content-Type', 'application/javascript');
    }
    next();
});
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb' }));

app.use(express.static(rootPath));
app.use('/node_modules', express.static(join(rootPath, 'node_modules')));

app.get('/', (req, res) => {
    res.sendFile(join(rootPath, 'index.html'));
});

app.get('/cache/:filename', (req, res) => {
    const filePath = join(__dirname, 'cache', req.params.filename);
    if (fs.existsSync(filePath)) {
        res.sendFile(filePath);
    } else {
        res.status(404).send('Not found');
    }
});

app.post('/save-cache', (req, res) => {
    const { key, data } = req.body;
    const dir = join(__dirname, 'cache');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir);
    const filePath = join(dir, `${key}.json`);
    fs.writeFileSync(filePath, JSON.stringify(data));
    res.send('ok');
});

let physicsEngine = null;
let world = null;
let mapManager = null;
const players = {}; 
const shards = {}; 

async function initPhysics() {
    await RAPIER.init();
    physicsEngine = new PhysicsEngine();
    world = physicsEngine.world;
    
    mapManager = new MapManager(physicsEngine); 
    try {
        await mapManager.initWorld();
        physicsEngine.processCreationQueue();
        physicsEngine.world.step();
        mapManager.shards.forEach((shard, id) => {
            const tracked = physicsEngine.dynamicObjects.get(id);
            let rawGeometry = null;
            if (shard.geometry && shard.geometry.attributes && shard.geometry.attributes.position) {
                rawGeometry = Array.from(shard.geometry.attributes.position.array);
            }
            shards[id] = {
                id: shard.id,
                x: shard.x,
                y: shard.y,
                z: shard.z,
                rotationX: shard.rotationX || 0,
                rotationY: shard.rotationY || 0,
                rotationZ: shard.rotationZ || 0,
                rotationW: shard.rotationW || 1,
                geometry: rawGeometry,
                isShard: true,
                isHeld: false
            };
        });
        
        console.log('[Server] Physics and Map initialized');
    } catch (e) {
        console.error('[Server] Map init failed:', e);
    }

    setInterval(() => {
        if (!physicsEngine) return;

        const physicsUpdates = physicsEngine.step(players);
        const movedShards = [];

        for (let id in physicsUpdates) {
            if (shards[id] && !shards[id].isHeld) {
                const update = physicsUpdates[id];
                
                shards[id].x = update.x;
                shards[id].y = update.y;
                shards[id].z = update.z;
                shards[id].rotationX = update.rx;
                shards[id].rotationY = update.ry;
                shards[id].rotationZ = update.rz;
                shards[id].rotationW = update.rw;

                movedShards.push({ id, ...shards[id] });
            }
        }
        for (let id in shards) {
            if (!shards[id].isHeld && !physicsEngine.dynamicObjects.has(id) && !id.startsWith('floor_')) {
                delete shards[id];
                io.emit('shardDestroyed', id);
            }
        }
        if (movedShards.length > 0) {
            io.volatile.emit('shardsMovedBatch', movedShards);
        }
    }, 1000 / 60);
}

initPhysics();

io.on('connection', (socket) => {
    console.log(`[Server] Player connected: ${socket.id}`);
    players[socket.id] = {
        id: socket.id,
        isPlayer: true,
        x: 0,
        y: 20,
        z: 0,
        yaw: 0,
        pitch: 0
    };

    physicsEngine.addPlayerBody(players[socket.id]);

    for (let id in shards) {
        const tracked = physicsEngine.dynamicObjects.get(id);
        if (tracked && tracked.body) {
            const pos = tracked.body.translation();
            const rot = tracked.body.rotation();
            shards[id].x = pos.x;
            shards[id].y = pos.y;
            shards[id].z = pos.z;
            shards[id].rotationX = rot.x;
            shards[id].rotationY = rot.y;
            shards[id].rotationZ = rot.z;
            shards[id].rotationW = rot.w;
        }
    }

    const networkShards = {};
    for (let id in shards) {
        const s = shards[id];
        networkShards[id] = {
            id: s.id,
            x: Number(s.x) || 0,
            y: Number(s.y) || 0,
            z: Number(s.z) || 0,
            rx: Number(s.rotationX) || 0,
            ry: Number(s.rotationY) || 0,
            rz: Number(s.rotationZ) || 0,
            rw: Number(s.rotationW) || 1,
            geometry: s.geometry,
            isShard: true
        };
    }

    const networkPlayers = {};
    for (let id in players) {
        const p = players[id];
        networkPlayers[id] = {
            id: p.id,
            x: Number(p.x) || 0,
            y: Number(p.y) || 20,
            z: Number(p.z) || 0,
            yaw: Number(p.yaw) || 0,
            pitch: Number(p.pitch) || 0,
            isPlayer: true
        };
    }
    
    socket.broadcast.emit('newPlayer', networkPlayers[socket.id]);

    socket.on('playerUpdate', (data) => {
        if (players[socket.id]) {
            players[socket.id].x = data.x;
            players[socket.id].y = data.y;
            players[socket.id].z = data.z;
            players[socket.id].yaw = data.yaw;
            players[socket.id].pitch = data.pitch;
            
            socket.broadcast.emit('playerMoved', {
                id: socket.id,
                x: data.x,
                y: data.y,
                z: data.z,
                yaw: data.yaw,
                pitch: data.pitch
            });
        }
    });

    socket.on('shardPickup', (shardId) => {
        const shard = shards[shardId];
        if (shard && !shard.isHeld) {
            console.log(`[Server] Player ${socket.id} picked up shard: ${shardId}`);
            physicsEngine.handlePickup(shardId);
            shard.isHeld = true;
            shard.owner = socket.id;
            socket.broadcast.emit('shardPickedUp', { shardId, owner: socket.id });
        } else {
            console.warn(`[Server] Player ${socket.id} failed to pick up shard: ${shardId}. It may already be held.`);
        }
    });

    socket.on('heldShardUpdate', (data) => {
        const { shardId, x, y, z, rotationX, rotationY, rotationZ, rotationW } = data;
        if (shards[shardId] && shards[shardId].owner === socket.id) {
            shards[shardId].x = x;
            shards[shardId].y = y;
            shards[shardId].z = z;
            shards[shardId].rotationX = rotationX;
            shards[shardId].rotationY = rotationY;
            shards[shardId].rotationZ = rotationZ;
            shards[shardId].rotationW = rotationW;
            socket.broadcast.emit('shardMoved', { 
                id: shardId, 
                x: Number(x), 
                y: Number(y), 
                z: Number(z), 
                rx: Number(rotationX), 
                ry: Number(rotationY), 
                rz: Number(rotationZ), 
                rw: Number(rotationW) 
            });
        }
    });

    socket.on('throwShard', (data) => {
        physicsEngine.transitionToDynamic(data);

        if (shards[data.id]) {
            shards[data.id].isHeld = false;
            shards[data.id].owner = null;
        }

        io.emit('shardReleased', data);
    });

    socket.on('command', (msg) => {
        if (typeof msg !== "string") return;

        const cmd = msg.trim().toLowerCase();

        if (cmd === "kickall") {
            for (const id of Object.keys(players)) {
                const s = io.sockets.sockets.get(id);
                if (s) s.disconnect(true);
            }
            console.log("[Server] kickall executed by", socket.id);
        }

        if (cmd === "reset") {
            console.log("[Server] reset executed by", socket.id);

            for (const key in players) delete players[key];
            for (const key in shards) delete shards[key];

            physicsEngine = new PhysicsEngine();
            world = physicsEngine.world;
            mapManager = new MapManager(physicsEngine);

            mapManager.initWorld().then(() => {
                physicsEngine.processCreationQueue();
                physicsEngine.world.step();

                mapManager.shards.forEach((shard) => {
                    let rawGeometry = shard.geometry?.attributes?.position ? 
                        Array.from(shard.geometry.attributes.position.array) : null;

                    shards[shard.id] = {
                        id: shard.id,
                        x: shard.x, y: shard.y, z: shard.z,
                        rotationX: shard.rotationX || 0,
                        rotationY: shard.rotationY || 0,
                        rotationZ: shard.rotationZ || 0,
                        rotationW: shard.rotationW || 1,
                        geometry: rawGeometry,
                        isShard: true,
                        isHeld: false
                    };
                });

                io.emit("currentState", { 
                    players: {}, 
                    shards: shards 
                });
            });
        }
    });

    socket.on('requestInitialState', () => {
        socket.emit('currentState', { players: networkPlayers, shards: networkShards });
        console.log("[Server] Sent current state to", socket.id);
    });

    socket.on('disconnect', () => {
        for (let shardId in shards) {
            if (shards[shardId].owner === socket.id) {
                physicsEngine.handlePickup(shardId);
                delete shards[shardId];
                io.emit('shardDestroyed', shardId);
            }
        }
        physicsEngine.removalQueue.add(socket.id);
        console.log(`[Server] Player disconnected: ${socket.id}`);
        delete players[socket.id];
        io.emit('playerDisconnected', socket.id);
    });
});

server.listen(3000, () => {
    console.log(`Server running at port 3000`);
});
