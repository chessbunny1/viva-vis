import * as THREE from '/depend/three.js';
import * as RAPIER from "rapier";
//import * as Factories from '../factories.js';

export let socket = null;
export let otherPlayers = {};
export let networkedShards = {};
window.networkedShards = networkedShards;
export let mapInitialized = false;

export const physicsQueue = {
    bodiesToRemove: new Set()
};

export function createCheckerboard({
    size = 512,
    divisions = 2,
    color1 = "#888888",
    color2 = "#222222",
    repeat = 10
    } = {}) {

    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d");
    const tileSize = size / divisions;

    for (let x = 0; x < divisions; x++) {
        for (let y = 0; y < divisions; y++) {
            ctx.fillStyle = (x + y) % 2 === 0 ? color1 : color2;
            ctx.fillRect(x * tileSize, y * tileSize, tileSize, tileSize);
        }
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeat, repeat);

    return new THREE.MeshStandardMaterial({
        map: texture,
        side: THREE.DoubleSide,
        flatShading: true
    });
}

export function initMultiplayer(scene, world, chunkManager, addOtherPlayer, updateOtherPlayer, addNetworkedShard, updateNetworkedShard) {
    if (typeof io === 'undefined') {
        setTimeout(() => initMultiplayer(scene, world, chunkManager, addOtherPlayer, updateOtherPlayer, addNetworkedShard, updateNetworkedShard), 100);
        return;
    }

    socket = io();
    window.socket = socket;
    window.sendCommand = sendCommand;

    socket.on('currentState', (state) => {
        Object.keys(state.players).forEach(id => {
            if (id !== socket.id) {
                addOtherPlayer(id, state.players[id], scene, otherPlayers);
            }
        });

        Object.entries(state.shards).forEach(([id, shardData]) => {
            shardData.id = id; 
            addNetworkedShard(shardData, scene, world, networkedShards);
        });
        mapInitialized = true;
    });

    socket.on('initMap', (data) => {
        // FIX START: Ensure ID is passed into the object
        Object.entries(data).forEach(([id, shardData]) => {
            shardData.id = id;
            addNetworkedShard(shardData, scene, world, networkedShards);
        });
        // FIX END
        mapInitialized = true;
    });

    socket.on('newPlayer', (playerData) => {
        addOtherPlayer(playerData.id, playerData, scene, otherPlayers);
    });

    socket.on('playerMoved', (playerData) => {
        updateOtherPlayer(playerData.id, playerData, otherPlayers);
    });

    socket.on('playerDisconnected', (id) => {
        if (otherPlayers[id]) {
            scene.remove(otherPlayers[id].mesh);
            delete otherPlayers[id];
        }
    });

    socket.on('shardPickedUp', ({ shardId, owner }) => {
        if (owner !== socket.id) {
            const shard = networkedShards[shardId];
            if (shard) {
                shard.isHeldByOther = true;
                shard.ownerId = owner;
                if (shard.body) {
                    //shard.body.setEnabled(false);
                }
            }
        }
    });

    socket.on('shardMoved', (shardData) => {
        if (networkedShards[shardData.id]) {
            updateNetworkedShard(shardData.id, shardData, networkedShards, world);
        } else {
            console.log("updateShardPosition");
            chunkManager.updateShardPosition(shardData.id, shardData);
        }
    });

    socket.on('shardsMovedBatch', (movedShards) => {
        movedShards.forEach(data => {
            const shard = networkedShards[data.id];
            if (shard) {
                shard.pendingUpdate = {
                    pos: { x: data.x, y: data.y, z: data.z },
                    rot: { x: data.rx, y: data.ry, z: data.rz, w: data.rw }
                };
            }
        });
    });

    socket.on('shardReleased', (shardData) => {
        const shard = networkedShards[shardData.id];
        if (!shard) return;

        shard.isHeldByOther = false;
        shard.pendingUpdate = null;

        shard.mesh.position.set(shardData.position.x, shardData.position.y, shardData.position.z);
        shard.mesh.quaternion.set(shardData.rotation.x, shardData.rotation.y, shardData.rotation.z, shardData.rotation.w);

        if (shard.body) {
            shard.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true)
            shard.body.setTranslation(shardData.position, true);
            shard.body.setRotation(shardData.rotation, true);
            shard.body.setLinvel(shardData.velocity, true);
            shard.body.wakeUp();
            console.table(shardData.velocity);
            console.table(shard.body.linvel());
        }

        console.log(`[Shard Released] Shard ID: ${shardData.id} synced with physics.`);
    });

    socket.on('shardDestroyed', (shardId) => {
        if (networkedShards[shardId]) {
            const shard = networkedShards[shardId];
            scene.remove(shard.mesh);
            if (shard.body) {
                physicsQueue.bodiesToRemove.add(shard.body);
                shard.body = null;
            }
            delete networkedShards[shardId];
        } else {
            chunkManager.removeShard(shardId);
        }
    });

    socket.emit('requestInitialState');
}

export function sendPlayerUpdate(socket, player) {
    if (!socket || !player.body) return;
    const pos = player.body.translation();
    socket.emit('playerUpdate', {
        x: pos.x,
        y: pos.y,
        z: pos.z,
        yaw: player.yaw,
        pitch: player.pitch
    });
}

export function addOtherPlayer(id, playerData, scene, otherPlayers) {
    const geometry = new THREE.CapsuleGeometry(0.5, 1, 4, 8);
    const material = new THREE.MeshStandardMaterial({ color: 0xff4444 });
    const mesh = new THREE.Mesh(geometry, material);
    
    mesh.position.set(playerData.x, playerData.y, playerData.z);
    scene.add(mesh);

    otherPlayers[id] = {
        mesh: mesh,
        targetPosition: new THREE.Vector3(playerData.x, playerData.y, playerData.z),
        currentPosition: new THREE.Vector3(playerData.x, playerData.y, playerData.z),
        lastUpdate: Date.now(),
        lastPosition: new THREE.Vector3(playerData.x, playerData.y, playerData.z),
        velocity: new THREE.Vector3(0, 0, 0)
    };
}

export function updateOtherPlayer(id, playerData, otherPlayers) {
    if (otherPlayers[id]) {
        const player = otherPlayers[id];
        const newPosition = new THREE.Vector3(playerData.x, playerData.y, playerData.z);
        const currentTime = Date.now();
        const deltaTime = (currentTime - player.lastUpdate) / 1000;

        player.lastPosition.copy(player.targetPosition);
        
        if (deltaTime > 0) {
            player.velocity.subVectors(newPosition, player.lastPosition).divideScalar(deltaTime);
            player.velocity.multiplyScalar(0.3);
        }

        player.targetPosition.copy(newPosition);
        player.lastUpdate = currentTime;
    }
}

export function buildShardGeometryFromData(shardData) {
    const posArray = Array.isArray(shardData.geometry) 
        ? shardData.geometry 
        : (shardData.geometry?.position || shardData.position);

    if (!posArray || posArray.length === 0) {
        console.warn(`[DEBUG] Geometry extraction failed for ${shardData.id}. Data received:`, shardData.geometry);
        return new THREE.BoxGeometry(0.8, 0.8, 0.8);
    }

    const geometry = new THREE.BufferGeometry();
    const vertices = posArray instanceof Float32Array ? posArray : new Float32Array(posArray);
    geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    
    geometry.computeVertexNormals();

    const uvs = new Float32Array((vertices.length / 3) * 2);
    for (let i = 0; i < vertices.length / 3; i++) {
        uvs[i * 2] = vertices[i * 3];
        uvs[i * 2 + 1] = vertices[i * 3 + 2];
    }
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));

    return geometry;
}

export function addNetworkedShard(shardData, scene, world, networkedShards) {
    if (networkedShards[shardData.id]) return;

    const geometry = buildShardGeometryFromData(shardData);
    const material = createCheckerboard({
        color1: shardData.color1 || "#888888",
        color2: shardData.color2 || "#222222",
        repeat: 2
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = shardData.id;
    mesh.position.set(shardData.x, shardData.y, shardData.z);
    
    const rx = shardData.rx ?? 0;
    const ry = shardData.ry ?? 0;
    const rz = shardData.rz ?? 0;
    const rw = shardData.rw ?? 1;
    mesh.quaternion.set(rx, ry, rz, rw);
    
    scene.add(mesh);

    const bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased()
        .setTranslation(shardData.x, shardData.y, shardData.z)
        .setRotation({ x: rx, y: ry, z: rz, w: rw });
        
    const body = world.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.convexHull(new Float32Array(geometry.attributes.position.array));
    
    if (colliderDesc) {
        colliderDesc.setCollisionGroups(0x00020001);
        world.createCollider(colliderDesc, body);
    }

    networkedShards[shardData.id] = {
        mesh: mesh,
        body: body,
        targetPosition: new THREE.Vector3(shardData.x, shardData.y, shardData.z),
        currentPosition: new THREE.Vector3(shardData.x, shardData.y, shardData.z),
        targetQuaternion: new THREE.Quaternion(rx, ry, rz, rw),
        currentQuaternion: new THREE.Quaternion(rx, ry, rz, rw),
        lastUpdate: Date.now(),
        isHeldByMe: false,
        isHeldByOther: false,
        pendingUpdate: null
    };
}

export function updateNetworkedShard(id, shardData, networkedShards, world) {
    const shard = networkedShards[id];
    if (!shard) return;
    if (shard.body.bodyType() !== RAPIER.RigidBodyType.Dynamic) {
        shard.body.setNextKinematicTranslation({ x: shardData.x, y: shardData.y, z: shardData.z });
    }
}

export function applyPendingShardUpdates(networkedShards, world) {
    Object.values(networkedShards).forEach(shard => {
        if (shard.pendingUpdate && shard.body) {
            if (world.bodies.contains(shard.body.handle)) {
                const { pos, rot } = shard.pendingUpdate;
                shard.body.setNextKinematicTranslation(pos);
                shard.body.setNextKinematicRotation(rot);
                shard.pendingUpdate = null;
            } else {
                shard.body = null;
                shard.pendingUpdate = null;
            }
        }
        
    });
}

export function sendHeldShardUpdate(socket, shard) {
    if (!socket || !shard) return;
    const pos = shard.mesh.position;
    const rot = shard.mesh.quaternion;
    
    socket.emit('heldShardUpdate', {
        shardId: shard.mesh.name,
        x: pos.x,
        y: pos.y,
        z: pos.z,
        rotationX: rot.x,
        rotationY: rot.y,
        rotationZ: rot.z,
        rotationW: rot.w
    });
}

export function sendCommand(cmd) {
    if (!socket) return;
    socket.emit("command", cmd);
}